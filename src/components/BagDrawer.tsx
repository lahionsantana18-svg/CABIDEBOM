import { FormEvent, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  BRAZIL_UFS,
  type CustomerAddress,
  type CustomerUser,
} from '../types/auth';
import {
  isValidPaymentUrl,
  type StorePaymentConfig,
} from '../config/store';

export interface BagItem {
  productId: 'veludo' | 'madeira';
  productName: string;
  kitId: string;
  label: string;
  units: number;
  qty: number;
  image: string;
  unitPrice: number;
  normalPrice?: number;
}

interface ShippingQuote {
  id: number;
  name: string;
  company: string;
  price: string | number | null;
  deliveryTime: number | null;
  error: string | null;
}

interface BagDrawerProps {
  open: boolean;
  items: BagItem[];
  storeConfig: StorePaymentConfig;
  currentUser: CustomerUser | null;
  userAddresses: CustomerAddress[];
  authToken: string;
  onClose: () => void;
  onUpdateQty: (productId: 'veludo' | 'madeira', kitId: string, delta: number) => void;
  onRemoveItem: (productId: 'veludo' | 'madeira', kitId: string) => void;
  onClearBag: () => void;
  onOrderCreated?: (orderCode: string) => void;
}

type DrawerStep = 'bag' | 'checkout' | 'confirmed';

const formatBRL = (value: string | number | null | undefined) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
};

const formatCep = (raw: string) => {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  return digits.length > 5 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits;
};

const generateOrderCode = (): string => {
  const num = Math.floor(100000 + Math.random() * 900000);
  return `CB${num}`;
};

export default function BagDrawer({
  open,
  items,
  storeConfig,
  currentUser,
  userAddresses,
  authToken,
  onClose,
  onUpdateQty,
  onRemoveItem,
  onClearBag,
  onOrderCreated,
}: BagDrawerProps) {
  const [step, setStep] = useState<DrawerStep>('bag');

  // Recipient / delivery address
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [cpf, setCpf] = useState('');
  const [cep, setCep] = useState('');
  const [street, setStreet] = useState('');
  const [number, setNumber] = useState('');
  const [complement, setComplement] = useState('');
  const [district, setDistrict] = useState('');
  const [city, setCity] = useState('');
  const [stateAbbr, setStateAbbr] = useState('SP');

  // Real Melhor Envio shipping calculation
  const [calculatingShip, setCalculatingShip] = useState(false);
  const [quotes, setQuotes] = useState<ShippingQuote[]>([]);
  const [selectedQuoteId, setSelectedQuoteId] = useState<number | null>(null);
  const [shippingMsg, setShippingMsg] = useState('');
  const [shippingError, setShippingError] = useState('');

  // Order submission & Pix
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [confirmedOrder, setConfirmedOrder] = useState<{
    code: string;
    total: number;
    city: string;
    itemsSummary: Array<{ qty: number; productName: string; label: string; price: number }>;
    shippingLabel: string | null;
  } | null>(null);
  const [pixPayload, setPixPayload] = useState('');
  const [pixQrUrl, setPixQrUrl] = useState('');
  const [copiedPix, setCopiedPix] = useState(false);
  const [paymentInfo, setPaymentInfo] = useState<{
    configured: boolean;
    env?: string;
    status: string;
    invoiceId?: string | null;
    dueDate?: string | null;
    paidAt?: string | null;
    message?: string;
  } | null>(null);
  const [checkingPayment, setCheckingPayment] = useState(false);

  const subtotal = useMemo(
    () => items.reduce((sum, it) => sum + it.unitPrice * it.qty, 0),
    [items]
  );
  const totalCount = useMemo(
    () => items.reduce((sum, it) => sum + it.qty, 0),
    [items]
  );

  // Prefill from logged-in customer account when opening
  useEffect(() => {
    if (!open) return;
    if (currentUser) {
      setFullName((v) => v || currentUser.fullName || '');
      setPhone((v) => v || currentUser.phone || currentUser.phoneRaw || '');
      setEmail((v) => v || currentUser.email || '');
      setCpf((v) => v || currentUser.cpf || '');
    }
    const defAddr = userAddresses.find((a) => a.isDefault) || userAddresses[0];
    if (defAddr) {
      setCep((v) => v || formatCep(defAddr.cep || ''));
      setStreet((v) => v || defAddr.street || '');
      setNumber((v) => v || defAddr.number || '');
      setComplement((v) => v || defAddr.complement || '');
      setDistrict((v) => v || defAddr.district || '');
      setCity((v) => v || defAddr.city || '');
      setStateAbbr((v) => (defAddr.state ? defAddr.state : v));
    }
  }, [open, currentUser, userAddresses]);

  useEffect(() => {
    if (!open && step === 'confirmed') {
      setStep('bag');
      setConfirmedOrder(null);
      setPixPayload('');
      setPixQrUrl('');
      setPaymentInfo(null);
      setSubmitError('');
    }
  }, [open, step]);

  // Poll backend payment status while awaiting confirmation from Cora
  useEffect(() => {
    if (
      !open ||
      step !== 'confirmed' ||
      !confirmedOrder?.code ||
      !paymentInfo?.configured ||
      paymentInfo.status !== 'awaiting_payment'
    ) {
      return;
    }

    let cancelled = false;
    const checkStatus = async () => {
      try {
        const res = await fetch(
          `/api/orders/${encodeURIComponent(confirmedOrder.code)}/payment-status`,
          { cache: 'no-store' }
        );
        if (!res.ok || cancelled) return;
        const data = await res.json().catch(() => null);
        if (!data || cancelled) return;
        const nextStatus = String(data.status || 'awaiting_payment');
        setPaymentInfo((prev) =>
          prev
            ? {
                ...prev,
                status: nextStatus,
                paidAt: data.paidAt || prev.paidAt || null,
              }
            : prev
        );
      } catch {
        // Keep current status on transient network error
      }
    };

    const timer = window.setInterval(() => {
      void checkStatus();
    }, 5000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [open, step, confirmedOrder?.code, paymentInfo?.configured, paymentInfo?.status]);

  if (!open) return null;

  const handleCalculateShipping = async (rawCep?: string) => {
    const digits = (rawCep ?? cep).replace(/\D/g, '');
    if (digits.length !== 8) {
      setShippingError('Informe um CEP válido com 8 dígitos.');
      return;
    }
    setCalculatingShip(true);
    setShippingError('');
    setShippingMsg('');
    setQuotes([]);
    setSelectedQuoteId(null);
    try {
      const res = await fetch('/api/melhorenvio/calculate', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toPostalCode: digits,
          items: items.map((it) => ({
            productId: it.productId,
            kitId: it.kitId,
            qty: it.qty,
            units: it.units,
            price: it.unitPrice,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data?.quotes)) {
        setShippingError(
          data?.error ||
            'A cotação automática do Melhor Envio está indisponível no momento.'
        );
        return;
      }
      const list = (data.quotes as ShippingQuote[]).filter((q) => !q.error);
      if (list.length === 0) {
        setShippingMsg(
          'Nenhuma transportadora retornou opção para este CEP no momento.'
        );
        return;
      }
      setQuotes(list);
      setSelectedQuoteId(list[0].id);
    } catch {
      setShippingError('Erro de conexão ao calcular o frete.');
    } finally {
      setCalculatingShip(false);
    }
  };

  const handleSubmitOrder = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError('');

    if (items.length === 0) {
      setSubmitError('Seu carrinho está vazio.');
      return;
    }
    const cleanName = fullName.trim();
    const cleanCep = cep.replace(/\D/g, '');
    const cleanCity = city.trim();
    if (!cleanName) {
      setSubmitError('Informe seu nome completo.');
      return;
    }
    if (cleanCep.length !== 8) {
      setSubmitError('Informe um CEP válido com 8 dígitos.');
      return;
    }
    if (!street.trim() || !number.trim() || !district.trim() || !cleanCity) {
      setSubmitError('Preencha rua, número, bairro e cidade para entrega.');
      return;
    }

    const orderCode = generateOrderCode();
    const cityLabel = `${cleanCity} - ${stateAbbr}`;
    const selectedQuote = quotes.find((q) => q.id === selectedQuoteId) || null;

    setSubmitting(true);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (authToken) {
        headers.Authorization = `Bearer ${authToken}`;
      }

      const res = await fetch('/api/orders', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          code: orderCode,
          firstName: cleanName.split(/\s+/)[0] || cleanName,
          city: cityLabel,
          items: items.map((it) => ({
            productId: it.productId,
            kitId: it.kitId,
            qty: it.qty,
            price: Number(it.unitPrice.toFixed(2)),
          })),
          recipient: {
            name: cleanName,
            phone: phone.replace(/\D/g, ''),
            email: email.trim(),
            document: cpf.replace(/\D/g, ''),
            address: street.trim(),
            number: number.trim(),
            complement: complement.trim(),
            district: district.trim(),
            city: cleanCity,
            stateAbbr,
            postalCode: cleanCep,
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.order) {
        setSubmitError(
          data?.error || 'Não foi possível finalizar seu pedido. Tente novamente.'
        );
        return;
      }

      const createdTotal = Number(data.order.total || subtotal);
      const createdCode = String(data.order.code || orderCode);
      const serverPayment = data.payment || {};
      const dynamicEmv =
        typeof serverPayment.pixEmv === 'string' ? serverPayment.pixEmv.trim() : '';

      setPaymentInfo({
        configured: Boolean(serverPayment.configured),
        env: typeof serverPayment.env === 'string' ? serverPayment.env : undefined,
        status: String(serverPayment.status || data.order.status || 'awaiting_payment'),
        invoiceId: serverPayment.invoiceId || null,
        dueDate: serverPayment.dueDate || null,
        paidAt: null,
        message:
          typeof serverPayment.message === 'string' ? serverPayment.message : undefined,
      });

      setPixPayload(dynamicEmv);
      if (dynamicEmv) {
        try {
          const qr = await QRCode.toDataURL(dynamicEmv, {
            width: 240,
            margin: 1,
          });
          setPixQrUrl(qr);
        } catch {
          setPixQrUrl('');
        }
      } else {
        setPixQrUrl('');
      }

      setConfirmedOrder({
        code: createdCode,
        total: createdTotal,
        city: cityLabel,
        itemsSummary: items.map((it) => ({
          qty: it.qty,
          productName: it.productName,
          label: it.label,
          price: it.unitPrice,
        })),
        shippingLabel: selectedQuote
          ? `${selectedQuote.company} ${selectedQuote.name}${
              selectedQuote.deliveryTime ? ` (${selectedQuote.deliveryTime} dias úteis)` : ''
            } — ${formatBRL(selectedQuote.price)}`
          : null,
      });
      onClearBag();
      setStep('confirmed');
      onOrderCreated?.(createdCode);
    } catch {
      setSubmitError('Erro de conexão ao registrar seu pedido.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = (text: string) => {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedPix(true);
    window.setTimeout(() => setCopiedPix(false), 2000);
  };

  const handleManualCheckPayment = async () => {
    if (!confirmedOrder?.code) return;
    setCheckingPayment(true);
    try {
      const res = await fetch(
        `/api/orders/${encodeURIComponent(confirmedOrder.code)}/payment-status`,
        { cache: 'no-store' }
      );
      const data = await res.json().catch(() => null);
      if (res.ok && data) {
        setPaymentInfo((prev) =>
          prev
            ? {
                ...prev,
                status: String(data.status || prev.status),
                paidAt: data.paidAt || prev.paidAt || null,
              }
            : prev
        );
      }
    } finally {
      setCheckingPayment(false);
    }
  };

  const selectedQuote = quotes.find((q) => q.id === selectedQuoteId) || null;
  const hasCardUrl = isValidPaymentUrl(storeConfig.cardPaymentUrl);

  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <aside
        className="bag-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bag-drawer-title"
      >
        <div className="drawer-header">
          <h2 id="bag-drawer-title" className="drawer-title">
            {step === 'bag'
              ? `Carrinho (${totalCount})`
              : step === 'checkout'
              ? 'Finalizar pedido'
              : 'Pedido confirmado'}
          </h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="Fechar carrinho"
            onClick={onClose}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M18 6L6 18M6 6L18 18"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        {step !== 'confirmed' && (
          <div className="shipping-bar-wrap">
            <span>Frete grátis para todo o Brasil</span>
            <div className="shipping-track" aria-hidden="true">
              <div className="shipping-fill" style={{ width: '100%' }} />
            </div>
          </div>
        )}

        <div className="drawer-body">
          {step === 'confirmed' && confirmedOrder ? (
            <div className="order-confirmed">
              <span className="confirmed-code">Pedido #{confirmedOrder.code}</span>
              <h3 className="confirmed-title">
                {paymentInfo?.status === 'paid' || paymentInfo?.status === 'delivered'
                  ? 'Pagamento confirmado!'
                  : 'Pedido registrado — aguardando pagamento'}
              </h3>
              <p className="confirmed-text">
                {paymentInfo?.status === 'paid' || paymentInfo?.status === 'delivered'
                  ? 'Recebemos a confirmação bancária do seu Pix pela Cora. Seu pedido já foi liberado para preparação e emissão da etiqueta no Melhor Envio.'
                  : 'A etiqueta de envio e a preparação do pedido são liberadas automaticamente assim que a Cora confirmar o pagamento do Pix.'}
              </p>

              <div className="confirmed-summary">
                {confirmedOrder.itemsSummary.map((it, idx) => (
                  <div key={`${confirmedOrder.code}-${idx}`} className="drawer-summary-line">
                    <span>
                      {it.qty}x {it.productName} ({it.label})
                    </span>
                    <span className="tabular">{formatBRL(it.price * it.qty)}</span>
                  </div>
                ))}
                {confirmedOrder.shippingLabel && (
                  <div className="drawer-summary-line">
                    <span>Transportadora</span>
                    <span>{confirmedOrder.shippingLabel}</span>
                  </div>
                )}
                <div className="drawer-summary-line">
                  <span>Entrega</span>
                  <span>{confirmedOrder.city}</span>
                </div>
                <div className="drawer-summary-line">
                  <span>Status</span>
                  <span
                    className={`status-tag${
                      paymentInfo?.status === 'paid' || paymentInfo?.status === 'delivered'
                        ? ' is-ok'
                        : ''
                    }`}
                  >
                    {paymentInfo?.status === 'paid' || paymentInfo?.status === 'delivered'
                      ? 'Pago'
                      : 'Aguardando pagamento'}
                  </span>
                </div>
                <div className="drawer-total-row">
                  <span>Total do pedido</span>
                  <span className="drawer-total">
                    {formatBRL(confirmedOrder.total)}
                  </span>
                </div>
              </div>

              {paymentInfo?.status === 'paid' || paymentInfo?.status === 'delivered' ? (
                <div className="review-success-banner" role="status">
                  Pagamento Pix confirmado automaticamente pelo Banco Cora.
                </div>
              ) : pixPayload ? (
                <div className="pix-panel">
                  <div className="pix-status-row">
                    <span>Pix dinâmico · Banco Cora</span>
                    <span>
                      {paymentInfo?.env === 'stage'
                        ? 'Ambiente Sandbox'
                        : 'Cobrança individual'}
                    </span>
                  </div>
                  <div className="pix-qr-card">
                    {pixQrUrl && (
                      <img
                        src={pixQrUrl}
                        alt="QR Code Pix dinâmico gerado pela Cora para este pedido"
                        className="pix-qr-img"
                      />
                    )}
                    <div className="pix-amount">
                      {formatBRL(confirmedOrder.total)}
                    </div>
                    <div className="pix-merchant">
                      Pedido #{confirmedOrder.code}
                      {paymentInfo?.dueDate ? ` · Venc. ${paymentInfo.dueDate}` : ''}
                    </div>
                  </div>
                  <div className="pix-code-box">
                    <textarea
                      readOnly
                      className="pix-code-input"
                      rows={3}
                      value={pixPayload}
                      aria-label="Código Pix Copia e Cola gerado pela Cora"
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-full"
                      onClick={() => handleCopy(pixPayload)}
                    >
                      {copiedPix ? 'Código Pix copiado!' : 'Copiar Pix Copia e Cola'}
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-full"
                    disabled={checkingPayment}
                    onClick={() => void handleManualCheckPayment()}
                  >
                    {checkingPayment
                      ? 'Verificando pagamento…'
                      : 'Já paguei — verificar status'}
                  </button>
                </div>
              ) : (
                <div className="pix-notice" role="status">
                  <strong>Cobrança Pix dinâmica em preparação</strong>
                  <span>
                    {paymentInfo?.message ||
                      'A cobrança Pix individual pela API do Banco Cora ainda aguarda configuração das credenciais e certificados no servidor.'}
                  </span>
                </div>
              )}

              {hasCardUrl && (
                <a
                  href={storeConfig.cardPaymentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-ghost btn-full"
                >
                  Pagar com cartão
                </a>
              )}

              <button
                type="button"
                className="btn btn-ghost btn-full"
                onClick={onClose}
              >
                Voltar para a loja
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="drawer-empty">
              <p>Seu carrinho está vazio.</p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={onClose}
              >
                Ver cabides
              </button>
            </div>
          ) : step === 'bag' ? (
            <>
              {items.map((item) => (
                <div
                  key={`${item.productId}-${item.kitId}`}
                  className="bag-item"
                >
                  <img
                    src={item.image}
                    alt={item.productName}
                    className="bag-item-thumb"
                  />
                  <div className="bag-item-info">
                    <div className="bag-item-name">{item.productName}</div>
                    <div className="bag-item-meta">
                      {item.label}
                      {item.normalPrice && item.normalPrice > item.unitPrice && (
                        <span>
                          {' '}
                          · <s>{formatBRL(item.normalPrice)}</s>
                        </span>
                      )}
                    </div>
                    <div className="bag-item-row">
                      <div className="bag-qty-row">
                        <button
                          type="button"
                          className="qty-btn"
                          aria-label={`Diminuir quantidade de ${item.productName}`}
                          onClick={() =>
                            onUpdateQty(item.productId, item.kitId, -1)
                          }
                        >
                          −
                        </button>
                        <span className="bag-qty">{item.qty}</span>
                        <button
                          type="button"
                          className="qty-btn"
                          aria-label={`Aumentar quantidade de ${item.productName}`}
                          onClick={() =>
                            onUpdateQty(item.productId, item.kitId, 1)
                          }
                        >
                          +
                        </button>
                        <button
                          type="button"
                          className="link-btn"
                          onClick={() => onRemoveItem(item.productId, item.kitId)}
                        >
                          Remover
                        </button>
                      </div>
                      <span className="bag-item-subtotal">
                        {formatBRL(item.unitPrice * item.qty)}
                      </span>
                    </div>
                  </div>
                </div>
              ))}

              <div className="bag-shipping-calc">
                <span className="field-label">Calcular frete (Melhor Envio)</span>
                <div className="bag-cep-row">
                  <input
                    type="text"
                    inputMode="numeric"
                    className="field-input tabular"
                    value={cep}
                    onChange={(e) => setCep(formatCep(e.target.value))}
                    placeholder="00000-000"
                    aria-label="CEP de destino"
                    maxLength={9}
                  />
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={calculatingShip}
                    onClick={() => void handleCalculateShipping()}
                  >
                    {calculatingShip ? 'Calculando...' : 'Calcular'}
                  </button>
                </div>

                {shippingError && (
                  <p className="checkout-error" role="alert">
                    {shippingError}
                  </p>
                )}
                {shippingMsg && <p className="me-helper">{shippingMsg}</p>}
                {quotes.length > 0 && (
                  <div className="bag-quotes-list" role="radiogroup" aria-label="Opções de frete">
                    {quotes.map((q) => {
                      const active = selectedQuoteId === q.id;
                      return (
                        <button
                          key={q.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          className={`bag-quote-option${active ? ' is-selected' : ''}`}
                          onClick={() => setSelectedQuoteId(q.id)}
                        >
                          <span className="bag-quote-info">
                            <strong>
                              {q.company} · {q.name}
                            </strong>
                            <span className="me-helper">
                              {q.deliveryTime
                                ? `${q.deliveryTime} dias úteis`
                                : 'Prazo informado na etiqueta'}
                            </span>
                          </span>
                          <span className="bag-quote-price tabular">
                            {formatBRL(q.price)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : (
            <form
              id="site-checkout-form"
              className="checkout-form"
              onSubmit={handleSubmitOrder}
            >
              <button
                type="button"
                className="link-btn bag-back-link"
                onClick={() => {
                  setSubmitError('');
                  setStep('bag');
                }}
              >
                ← Voltar ao carrinho
              </button>

              <div className="field-group">
                <label className="field-label" htmlFor="chk-name">
                  Nome completo
                </label>
                <input
                  id="chk-name"
                  type="text"
                  className="field-input"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Seu nome completo"
                  required
                />
              </div>

              <div className="field-row">
                <div className="field-group">
                  <label className="field-label" htmlFor="chk-phone">
                    WhatsApp / Telefone
                  </label>
                  <input
                    id="chk-phone"
                    type="tel"
                    className="field-input"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="(11) 99999-9999"
                    required
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="chk-cpf">
                    CPF / CNPJ (para Pix e etiqueta)
                  </label>
                  <input
                    id="chk-cpf"
                    type="text"
                    inputMode="numeric"
                    className="field-input tabular"
                    value={cpf}
                    onChange={(e) => setCpf(e.target.value)}
                    placeholder="000.000.000-00"
                  />
                </div>
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="chk-email">
                  E-mail
                </label>
                <input
                  id="chk-email"
                  type="email"
                  className="field-input"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="voce@email.com"
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="chk-cep">
                  CEP de entrega
                </label>
                <div className="bag-cep-row">
                  <input
                    id="chk-cep"
                    type="text"
                    inputMode="numeric"
                    className="field-input tabular"
                    value={cep}
                    onChange={(e) => setCep(formatCep(e.target.value))}
                    placeholder="00000-000"
                    maxLength={9}
                    required
                  />
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={calculatingShip}
                    onClick={() => void handleCalculateShipping()}
                  >
                    {calculatingShip ? 'Calculando...' : 'Calcular frete'}
                  </button>
                </div>
                {shippingError && (
                  <p className="checkout-error" role="alert">
                    {shippingError}
                  </p>
                )}
                {shippingMsg && <p className="me-helper">{shippingMsg}</p>}
                {quotes.length > 0 && (
                  <div className="bag-quotes-list" role="radiogroup" aria-label="Opções de frete">
                    {quotes.map((q) => {
                      const active = selectedQuoteId === q.id;
                      return (
                        <button
                          key={q.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          className={`bag-quote-option${active ? ' is-selected' : ''}`}
                          onClick={() => setSelectedQuoteId(q.id)}
                        >
                          <span className="bag-quote-info">
                            <strong>
                              {q.company} · {q.name}
                            </strong>
                            <span className="me-helper">
                              {q.deliveryTime
                                ? `${q.deliveryTime} dias úteis`
                                : 'Prazo informado na etiqueta'}
                            </span>
                          </span>
                          <span className="bag-quote-price tabular">
                            {formatBRL(q.price)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="field-row">
                <div className="field-group">
                  <label className="field-label" htmlFor="chk-street">
                    Rua / Avenida
                  </label>
                  <input
                    id="chk-street"
                    type="text"
                    className="field-input"
                    value={street}
                    onChange={(e) => setStreet(e.target.value)}
                    placeholder="Nome da rua"
                    required
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="chk-number">
                    Número
                  </label>
                  <input
                    id="chk-number"
                    type="text"
                    className="field-input"
                    value={number}
                    onChange={(e) => setNumber(e.target.value)}
                    placeholder="123"
                    required
                  />
                </div>
              </div>

              <div className="field-row">
                <div className="field-group">
                  <label className="field-label" htmlFor="chk-comp">
                    Complemento
                  </label>
                  <input
                    id="chk-comp"
                    type="text"
                    className="field-input"
                    value={complement}
                    onChange={(e) => setComplement(e.target.value)}
                    placeholder="Apto, bloco..."
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="chk-district">
                    Bairro
                  </label>
                  <input
                    id="chk-district"
                    type="text"
                    className="field-input"
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                    placeholder="Centro"
                    required
                  />
                </div>
              </div>

              <div className="field-row">
                <div className="field-group">
                  <label className="field-label" htmlFor="chk-city">
                    Cidade
                  </label>
                  <input
                    id="chk-city"
                    type="text"
                    className="field-input"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="São Paulo"
                    required
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="chk-uf">
                    Estado
                  </label>
                  <select
                    id="chk-uf"
                    className="field-input"
                    value={stateAbbr}
                    onChange={(e) => setStateAbbr(e.target.value)}
                  >
                    {BRAZIL_UFS.map((uf) => (
                      <option key={uf} value={uf}>
                        {uf}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {submitError && (
                <p className="checkout-error" role="alert">
                  {submitError}
                </p>
              )}
            </form>
          )}
        </div>

        {step !== 'confirmed' && items.length > 0 && (
          <div className="drawer-footer">
            <div className="drawer-summary-line">
              <span>Frete</span>
              <span>
                {selectedQuote
                  ? `${selectedQuote.company} · Grátis`
                  : 'Grátis'}
              </span>
            </div>
            <div className="drawer-total-row">
              <span>Total</span>
              <span className="drawer-total">{formatBRL(subtotal)}</span>
            </div>
            {step === 'bag' ? (
              <button
                type="button"
                className="btn btn-primary btn-full"
                onClick={() => {
                  setSubmitError('');
                  setStep('checkout');
                }}
              >
                Finalizar pedido
              </button>
            ) : (
              <button
                type="submit"
                form="site-checkout-form"
                className="btn btn-primary btn-full"
                disabled={submitting}
              >
                {submitting ? 'Confirmando pedido...' : 'Confirmar pedido'}
              </button>
            )}
          </div>
        )}
      </aside>
    </>
  );
}
