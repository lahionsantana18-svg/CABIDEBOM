import { FormEvent, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  BRAZIL_UFS,
  type CustomerAddress,
  type CustomerUser,
} from '../types/auth';
import { type StorePaymentConfig } from '../config/store';
import type { ShippingPackageSpec } from '../types/admin';
import {
  trackMetaPixelEvent,
  trackMetaPurchaseOnce,
} from '../utils/metaPixel';

export interface BagItem {
  productId: 'veludo' | 'madeira' | 'plastico' | 'infantil';
  productName: string;
  kitId: string;
  label: string;
  color?: 'rosa' | 'branco';
  units: number;
  qty: number;
  maxQty?: number;
  image: string;
  unitPrice: number;
  normalPrice?: number;
}

interface ShippingQuote {
  id: number;
  name: string;
  company: string;
  price: string | number | null;
  realPrice?: number | null;
  chargedPrice?: number | null;
  absorbedPrice?: number | null;
  hasDiscount?: boolean;
  discountPct?: number;
  ruleCode?: string | null;
  ruleLabel?: string | null;
  plasticoRealShare?: number | null;
  plasticoShareRatio?: number | null;
  maxPlasticoUnits?: number;
  isMixed?: boolean;
  isSp?: boolean;
  deliveryTime: number | null;
  error: string | null;
}

const isCepSaoPaulo = (raw: string): boolean => {
  const digits = raw.replace(/\D/g, '');
  return digits.length === 8 && (digits[0] === '0' || digits[0] === '1');
};

interface BagDrawerProps {
  open: boolean;
  items: BagItem[];
  shippingPackages?: Record<string, ShippingPackageSpec>;
  storeConfig: StorePaymentConfig;
  currentUser: CustomerUser | null;
  userAddresses: CustomerAddress[];
  authToken: string;
  onClose: () => void;
  onUpdateQty: (
    productId: 'veludo' | 'madeira' | 'plastico' | 'infantil',
    kitId: string,
    delta: number,
    color?: 'rosa' | 'branco'
  ) => void;
  onRemoveItem: (
    productId: 'veludo' | 'madeira' | 'plastico' | 'infantil',
    kitId: string,
    color?: 'rosa' | 'branco'
  ) => void;
  onClearBag: () => void;
  onOrderCreated?: (orderCode: string) => void;
}

type DrawerStep = 'bag' | 'checkout' | 'confirmed';
type CoraPaymentMethod = 'PIX' | 'BANK_SLIP';

interface CoraBankSlip {
  barcode: string | null;
  digitable: string | null;
  url: string | null;
  ourNumber?: string | null;
  registered?: boolean;
}

const formatBRL = (value: string | number | null | undefined) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
};

const formatDateBR = (iso?: string | null) => {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return iso;
};

const isSafeHttpsUrl = (raw?: string | null): boolean => {
  if (!raw) return false;
  try {
    return new URL(raw).protocol === 'https:';
  } catch {
    return false;
  }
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
  shippingPackages,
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
  const [quotedPackage, setQuotedPackage] = useState<{
    width: number;
    height: number;
    length: number;
    weight: number;
    insuranceValue: number;
  } | null>(null);
  const [quotedCep, setQuotedCep] = useState('');
  const [quotedIsSp, setQuotedIsSp] = useState<boolean | null>(null);
  const [shippingMsg, setShippingMsg] = useState('');
  const [shippingError, setShippingError] = useState('');

  // Order submission & Cora payment (Pix / Boleto bancário)
  const [paymentMethod, setPaymentMethod] = useState<CoraPaymentMethod>('PIX');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [confirmedOrder, setConfirmedOrder] = useState<{
    code: string;
    total: number;
    city: string;
    itemsSummary: Array<{ qty: number; productName: string; label: string; price: number }>;
    shippingFee: number;
    realShipping: number | null;
    shippingCarrier: string | null;
    shippingRuleLabel: string | null;
    contentIds: string[];
    totalQty: number;
  } | null>(null);
  const [pixPayload, setPixPayload] = useState('');
  const [pixQrUrl, setPixQrUrl] = useState('');
  const [copiedField, setCopiedField] = useState<
    'pix' | 'digitable' | 'barcode' | 'invoiceId' | null
  >(null);
  const [paymentInfo, setPaymentInfo] = useState<{
    configured: boolean;
    env?: string;
    paymentMethod: CoraPaymentMethod;
    status: string;
    invoiceId?: string | null;
    bankSlip?: CoraBankSlip | null;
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
  const usesPlasticoRule = (id: BagItem['productId']) =>
    id === 'plastico' || id === 'infantil';
  const hasPlastico = useMemo(
    () => items.some((it) => usesPlasticoRule(it.productId)),
    [items]
  );
  const hasOtherProducts = useMemo(
    () => items.some((it) => it.productId === 'veludo' || it.productId === 'madeira'),
    [items]
  );
  const isMixedCart = hasPlastico && hasOtherProducts;
  const selectedQuote = useMemo(
    () => quotes.find((q) => q.id === selectedQuoteId) || null,
    [quotes, selectedQuoteId]
  );
  const selectedRealPrice = useMemo(() => {
    if (!selectedQuote) return null;
    const num = Number(selectedQuote.realPrice ?? selectedQuote.price);
    return Number.isFinite(num) && num > 0 ? Number(num.toFixed(2)) : null;
  }, [selectedQuote]);
  const shippingFee = useMemo(() => {
    if (!hasPlastico) return 0;
    if (!selectedQuote) return null;
    if (
      selectedQuote.chargedPrice !== null &&
      selectedQuote.chargedPrice !== undefined &&
      Number.isFinite(Number(selectedQuote.chargedPrice))
    ) {
      return Number(Number(selectedQuote.chargedPrice).toFixed(2));
    }
    const priceNum = Number(selectedQuote.price);
    return Number.isFinite(priceNum) && priceNum > 0
      ? Number(priceNum.toFixed(2))
      : null;
  }, [hasPlastico, selectedQuote]);
  const orderTotal = useMemo(
    () => Number((subtotal + (shippingFee ?? 0)).toFixed(2)),
    [subtotal, shippingFee]
  );
  const hasShippingDiscount = Boolean(
    selectedQuote &&
      selectedRealPrice !== null &&
      shippingFee !== null &&
      shippingFee < selectedRealPrice - 0.004
  );
  const selectedRuleLabel = !hasPlastico
    ? selectedQuote?.ruleLabel || 'Frete grátis para todo o Brasil'
    : selectedQuote?.ruleLabel || '';

  const itemsSignature = useMemo(
    () => items.map((it) => `${it.productId}:${it.kitId}:${it.qty}`).join('|'),
    [items]
  );

  const missingShippingVariation = useMemo(() => {
    if (!shippingPackages || Object.keys(shippingPackages).length === 0) return null;
    for (const it of items) {
      const spec = shippingPackages[it.kitId];
      if (!spec || !spec.configured) {
        return `${it.productName} — ${it.label}`;
      }
    }
    return null;
  }, [items, shippingPackages]);

  // Clear outdated quotes whenever items or quantities change
  useEffect(() => {
    setQuotes([]);
    setSelectedQuoteId(null);
    setQuotedPackage(null);
    setQuotedCep('');
    setQuotedIsSp(null);
    setShippingMsg('');
  }, [itemsSignature]);

  // If checkout delivery CEP or state changes between SP and another state, invalidate old quote
  const currentCepDigits = cep.replace(/\D/g, '');
  const currentDestIsSp =
    currentCepDigits.length === 8
      ? isCepSaoPaulo(currentCepDigits) && (step !== 'checkout' || stateAbbr === 'SP')
      : null;
  const quoteStateMismatch = Boolean(
    hasPlastico &&
      selectedQuote &&
      quotedIsSp !== null &&
      currentDestIsSp !== null &&
      quotedIsSp !== currentDestIsSp
  );
  useEffect(() => {
    if (!quoteStateMismatch) return;
    setQuotes([]);
    setSelectedQuoteId(null);
    setQuotedPackage(null);
    setQuotedCep('');
    setQuotedIsSp(null);
    setShippingMsg(
      'O estado do endereço de entrega mudou. Clique em "Calcular frete" para atualizar o valor antes de finalizar.'
    );
  }, [quoteStateMismatch]);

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
      setCopiedField(null);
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

  // Fire Meta Pixel Purchase only when payment is genuinely confirmed (deduplicated per order)
  useEffect(() => {
    if (
      step !== 'confirmed' ||
      !confirmedOrder?.code ||
      (paymentInfo?.status !== 'paid' && paymentInfo?.status !== 'delivered')
    ) {
      return;
    }
    trackMetaPurchaseOnce(confirmedOrder.code, {
      value: Number(confirmedOrder.total.toFixed(2)),
      currency: 'BRL',
      content_ids: confirmedOrder.contentIds,
      content_type: 'product',
      num_items: confirmedOrder.totalQty,
    });
  }, [step, confirmedOrder, paymentInfo?.status]);

  if (!open) return null;

  const handleCalculateShipping = async (rawCep?: string, rawUf?: string) => {
    const digits = (rawCep ?? cep).replace(/\D/g, '');
    if (digits.length !== 8) {
      setShippingError('Informe um CEP válido com 8 dígitos.');
      return;
    }
    const ufToSend =
      rawUf !== undefined ? rawUf : step === 'checkout' ? stateAbbr : '';
    setCalculatingShip(true);
    setShippingError('');
    setShippingMsg('');
    setQuotes([]);
    setSelectedQuoteId(null);
    setQuotedPackage(null);
    setQuotedCep('');
    setQuotedIsSp(null);
    try {
      const res = await fetch('/api/melhorenvio/calculate', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toPostalCode: digits,
          ...(ufToSend ? { stateAbbr: ufToSend } : {}),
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
            'A cotação automática do Melhor Envio está indisponível no momento. Tente novamente em instantes.'
        );
        return;
      }
      if (data?.package && typeof data.package === 'object') {
        setQuotedPackage({
          width: Number(data.package.width),
          height: Number(data.package.height),
          length: Number(data.package.length),
          weight: Number(data.package.weight),
          insuranceValue: Number(data.package.insuranceValue),
        });
      }
      const list = (data.quotes as ShippingQuote[]).filter(
        (q) => !q.error && Number(q.realPrice ?? q.price) > 0
      );
      if (list.length === 0) {
        setShippingMsg(
          'Nenhuma transportadora retornou opções de frete para este CEP no momento. Confira o CEP ou tente novamente.'
        );
        return;
      }
      setQuotes(list);
      setSelectedQuoteId(list[0].id);
      setQuotedCep(digits);
      setQuotedIsSp(
        typeof data?.destination?.isSp === 'boolean'
          ? data.destination.isSp
          : isCepSaoPaulo(digits) && (!ufToSend || ufToSend === 'SP')
      );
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
    if (hasPlastico && (!selectedQuote || !quotedCep)) {
      setSubmitError(
        'Calcule e selecione o frete pelo Melhor Envio para o CEP de entrega antes de finalizar seu pedido.'
      );
      return;
    }
    if (
      hasPlastico &&
      quotedIsSp !== null &&
      (isCepSaoPaulo(cleanCep) && stateAbbr === 'SP') !== quotedIsSp
    ) {
      setSubmitError(
        'O estado do endereço de entrega mudou. Clique em "Calcular frete" para atualizar o valor antes de confirmar.'
      );
      return;
    }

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
          paymentMethod,
          firstName: cleanName.split(/\s+/)[0] || cleanName,
          city: cityLabel,
          items: items.map((it) => ({
            productId: it.productId,
            kitId: it.kitId,
            ...(it.color ? { color: it.color } : {}),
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
          shippingService: selectedQuote
            ? {
                id: selectedQuote.id,
                company: selectedQuote.company,
                name: selectedQuote.name,
                price: selectedQuote.price,
                deliveryTime: selectedQuote.deliveryTime,
              }
            : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.order || !data?.payment?.configured) {
        setSubmitError(
          data?.error ||
            'Não foi possível emitir a cobrança no Banco Cora agora. Tente novamente em instantes.'
        );
        return;
      }

      const createdTotal = Number(data.order.total || orderTotal);
      const createdCode = String(data.order.code || orderCode);
      const serverPayment = data.payment || {};
      const resolvedMethod: CoraPaymentMethod =
        serverPayment.paymentMethod === 'BANK_SLIP' ? 'BANK_SLIP' : 'PIX';
      const dynamicEmv =
        typeof serverPayment.pixEmv === 'string' ? serverPayment.pixEmv.trim() : '';
      const bankSlip: CoraBankSlip | null =
        serverPayment.bankSlip && typeof serverPayment.bankSlip === 'object'
          ? {
              barcode:
                typeof serverPayment.bankSlip.barcode === 'string'
                  ? serverPayment.bankSlip.barcode
                  : null,
              digitable:
                typeof serverPayment.bankSlip.digitable === 'string'
                  ? serverPayment.bankSlip.digitable
                  : null,
              url:
                typeof serverPayment.bankSlip.url === 'string' &&
                isSafeHttpsUrl(serverPayment.bankSlip.url)
                  ? serverPayment.bankSlip.url
                  : null,
              ourNumber:
                typeof serverPayment.bankSlip.ourNumber === 'string'
                  ? serverPayment.bankSlip.ourNumber
                  : null,
              registered: Boolean(serverPayment.bankSlip.registered),
            }
          : null;

      setPaymentInfo({
        configured: true,
        env: typeof serverPayment.env === 'string' ? serverPayment.env : undefined,
        paymentMethod: resolvedMethod,
        status: String(serverPayment.status || data.order.status || 'awaiting_payment'),
        invoiceId: serverPayment.invoiceId || null,
        bankSlip,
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

      const serverShippingFee =
        typeof data.order.shippingFee === 'number'
          ? data.order.shippingFee
          : shippingFee ?? 0;
      const serverRealShipping =
        typeof data.order.realShipping === 'number'
          ? data.order.realShipping
          : selectedRealPrice;
      const serverRuleLabel =
        typeof data.order.shippingRuleLabel === 'string' &&
        data.order.shippingRuleLabel.trim()
          ? data.order.shippingRuleLabel.trim()
          : selectedRuleLabel;
      const confirmedCarrierText = selectedQuote
        ? `${selectedQuote.company} · ${selectedQuote.name}${
            selectedQuote.deliveryTime
              ? ` (${selectedQuote.deliveryTime} dias úteis)`
              : ''
          }`
        : typeof data.order.shippingCarrier === 'string' &&
          data.order.shippingCarrier.trim()
        ? data.order.shippingCarrier.trim()
        : null;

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
        shippingFee: serverShippingFee,
        realShipping:
          typeof serverRealShipping === 'number' && serverRealShipping > 0
            ? serverRealShipping
            : null,
        shippingCarrier: confirmedCarrierText,
        shippingRuleLabel: serverRuleLabel || null,
        contentIds: items.map((it) => it.kitId),
        totalQty: totalCount,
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

  const handleCopy = (
    text: string,
    field: 'pix' | 'digitable' | 'barcode' | 'invoiceId'
  ) => {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedField(field);
    window.setTimeout(() => setCopiedField(null), 2000);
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

  void storeConfig;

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
            <span>
              {!hasPlastico
                ? 'Frete grátis para todo o Brasil'
                : isMixedCart
                ? 'Carrinho misto: grátis em SP e 40% off fora de SP'
                : 'Kit 20 unidades: frete grátis em SP e 40% off fora de SP'}
            </span>
            {(!hasPlastico || (hasPlastico && shippingFee === 0 && selectedQuote)) && (
              <div className="shipping-track" aria-hidden="true">
                <div className="shipping-fill" style={{ width: '100%' }} />
              </div>
            )}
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
                  ? 'Recebemos a confirmação bancária do seu pagamento pela Cora. Seu pedido já foi liberado para preparação e emissão da etiqueta no Melhor Envio.'
                  : 'A etiqueta de envio e a preparação do pedido são liberadas automaticamente assim que a Cora confirmar o pagamento.'}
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
                <div className="drawer-summary-line">
                  <span>Frete</span>
                  <span className="tabular bag-footer-ship-val">
                    {confirmedOrder.shippingFee === 0 ? (
                      <strong className="bag-quote-free">Frete grátis</strong>
                    ) : (
                      <span>{formatBRL(confirmedOrder.shippingFee)}</span>
                    )}
                    {confirmedOrder.realShipping !== null &&
                      confirmedOrder.realShipping > confirmedOrder.shippingFee + 0.004 && (
                        <span className="bag-quote-old-price">
                          (era {formatBRL(confirmedOrder.realShipping)})
                        </span>
                      )}
                  </span>
                </div>
                {confirmedOrder.shippingCarrier && (
                  <p className="bag-footer-carrier-note">{confirmedOrder.shippingCarrier}</p>
                )}
                {confirmedOrder.shippingRuleLabel && (
                  <p className="bag-shipping-rule-note">{confirmedOrder.shippingRuleLabel}</p>
                )}
                <div className="drawer-summary-line">
                  <span>Entrega</span>
                  <span>{confirmedOrder.city}</span>
                </div>
                <div className="drawer-summary-line">
                  <span>Forma de pagamento</span>
                  <span>
                    {paymentInfo?.paymentMethod === 'BANK_SLIP'
                      ? 'Boleto bancário (Banco Cora)'
                      : 'Pix dinâmico (Banco Cora)'}
                  </span>
                </div>
                {paymentInfo?.invoiceId && (
                  <div className="drawer-summary-line cora-id-row">
                    <span>ID da cobrança Cora</span>
                    <span className="cora-id-value">
                      <code className="tabular">{paymentInfo.invoiceId}</code>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => handleCopy(paymentInfo.invoiceId!, 'invoiceId')}
                      >
                        {copiedField === 'invoiceId' ? 'Copiado' : 'Copiar ID'}
                      </button>
                    </span>
                  </div>
                )}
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
                  Pagamento confirmado automaticamente pelo Banco Cora.
                </div>
              ) : paymentInfo?.paymentMethod === 'BANK_SLIP' ? (
                <div className="pix-panel">
                  <div className="pix-status-row">
                    <span>Boleto bancário · Banco Cora</span>
                    <span>
                      {paymentInfo.env === 'stage'
                        ? 'Ambiente Sandbox'
                        : paymentInfo.dueDate
                        ? `Venc. ${formatDateBR(paymentInfo.dueDate)}`
                        : 'Boleto registrado'}
                    </span>
                  </div>

                  <div className="pix-qr-card">
                    <div className="pix-amount">
                      {formatBRL(confirmedOrder.total)}
                    </div>
                    <div className="pix-merchant">
                      Pedido #{confirmedOrder.code}
                      {paymentInfo.dueDate
                        ? ` · Vencimento ${formatDateBR(paymentInfo.dueDate)}`
                        : ''}
                    </div>
                  </div>

                  {paymentInfo.bankSlip?.digitable && (
                    <div className="pix-code-box">
                      <span className="field-label">Linha digitável</span>
                      <textarea
                        readOnly
                        className="pix-code-input tabular"
                        rows={2}
                        value={paymentInfo.bankSlip.digitable}
                        aria-label="Linha digitável do boleto Cora"
                      />
                      <button
                        type="button"
                        className="btn btn-primary btn-full"
                        onClick={() =>
                          handleCopy(paymentInfo.bankSlip!.digitable!, 'digitable')
                        }
                      >
                        {copiedField === 'digitable'
                          ? 'Linha digitável copiada!'
                          : 'Copiar linha digitável'}
                      </button>
                    </div>
                  )}

                  {paymentInfo.bankSlip?.barcode && (
                    <div className="pix-code-box">
                      <span className="field-label">Código de barras</span>
                      <textarea
                        readOnly
                        className="pix-code-input tabular"
                        rows={2}
                        value={paymentInfo.bankSlip.barcode}
                        aria-label="Código de barras do boleto Cora"
                      />
                      <button
                        type="button"
                        className="btn btn-ghost btn-full"
                        onClick={() =>
                          handleCopy(paymentInfo.bankSlip!.barcode!, 'barcode')
                        }
                      >
                        {copiedField === 'barcode'
                          ? 'Código de barras copiado!'
                          : 'Copiar código de barras'}
                      </button>
                    </div>
                  )}

                  {paymentInfo.bankSlip?.url && (
                    <a
                      href={paymentInfo.bankSlip.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-primary btn-full"
                    >
                      Abrir / baixar PDF do boleto
                    </a>
                  )}

                  {pixPayload && (
                    <div className="pix-code-box">
                      <span className="field-label">
                        Pague também com o QR Code Pix do boleto
                      </span>
                      {pixQrUrl && (
                        <div className="pix-qr-card">
                          <img
                            src={pixQrUrl}
                            alt="QR Code Pix vinculado ao boleto Cora"
                            className="pix-qr-img"
                          />
                        </div>
                      )}
                      <textarea
                        readOnly
                        className="pix-code-input"
                        rows={3}
                        value={pixPayload}
                        aria-label="Código Pix Copia e Cola do boleto Cora"
                      />
                      <button
                        type="button"
                        className="btn btn-ghost btn-full"
                        onClick={() => handleCopy(pixPayload, 'pix')}
                      >
                        {copiedField === 'pix'
                          ? 'Código Pix copiado!'
                          : 'Copiar Pix do boleto'}
                      </button>
                    </div>
                  )}

                  <p className="me-helper">
                    A compensação do boleto bancário pode levar até 2 dias úteis
                    após o pagamento (ou poucos segundos se pago via Pix).
                  </p>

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
                      {paymentInfo?.dueDate
                        ? ` · Venc. ${formatDateBR(paymentInfo.dueDate)}`
                        : ''}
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
                      onClick={() => handleCopy(pixPayload, 'pix')}
                    >
                      {copiedField === 'pix'
                        ? 'Código Pix copiado!'
                        : 'Copiar Pix Copia e Cola'}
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
                <div className="pix-notice" role="alert">
                  <strong>Cobrança não disponível</strong>
                  <span>
                    Não foi possível exibir os dados da cobrança no Banco Cora.
                    Tente fazer o pedido novamente em instantes.
                  </span>
                </div>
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
                  key={`${item.productId}-${item.kitId}-${item.color || ''}`}
                  className="bag-item"
                >
                  <img
                    src={item.image}
                    alt={item.productName}
                    className={`bag-item-thumb${item.productId === 'infantil' ? ' is-white-bg' : ''}${
                      item.productId === 'infantil' && item.color === 'branco'
                        ? ' is-color-branco'
                        : ''
                    }`}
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
                            onUpdateQty(item.productId, item.kitId, -1, item.color)
                          }
                        >
                          −
                        </button>
                        <span className="bag-qty">{item.qty}</span>
                        <button
                          type="button"
                          className="qty-btn"
                          disabled={item.qty >= (item.maxQty ?? 50)}
                          aria-label={`Aumentar quantidade de ${item.productName}`}
                          onClick={() =>
                            onUpdateQty(item.productId, item.kitId, 1, item.color)
                          }
                        >
                          +
                        </button>
                        <button
                          type="button"
                          className="link-btn"
                          onClick={() =>
                            onRemoveItem(item.productId, item.kitId, item.color)
                          }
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

                {missingShippingVariation && !shippingError && (
                  <p className="checkout-error" role="alert">
                    A variação &ldquo;{missingShippingVariation}&rdquo; está sem peso ou medidas cadastrados. Cadastre no Painel Admin antes de calcular o frete.
                  </p>
                )}
                {shippingError && (
                  <p className="checkout-error" role="alert">
                    {shippingError}
                  </p>
                )}
                {shippingMsg && <p className="me-helper">{shippingMsg}</p>}
                {quotedPackage && (
                  <p className="me-helper bag-package-note tabular">
                    Pacote enviado: {quotedPackage.weight.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg ·{' '}
                    {quotedPackage.length} × {quotedPackage.width} × {quotedPackage.height} cm · Valor segurado:{' '}
                    {formatBRL(quotedPackage.insuranceValue)}
                  </p>
                )}
                {quotes.length > 0 && (
                  <div className="bag-quotes-list" role="radiogroup" aria-label="Opções de frete">
                    {quotes.map((q) => {
                      const active = selectedQuoteId === q.id;
                      const real = Number(q.realPrice ?? q.price);
                      const hasReal = Number.isFinite(real) && real > 0;
                      const charged = hasPlastico
                        ? q.chargedPrice !== null && q.chargedPrice !== undefined
                          ? Number(q.chargedPrice)
                          : real
                        : 0;
                      const discounted = hasReal && charged < real - 0.004;
                      const qRuleLabel =
                        q.ruleLabel ||
                        (!hasPlastico ? 'Frete grátis para todo o Brasil' : '');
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
                              {qRuleLabel ? ` · ${qRuleLabel}` : ''}
                            </span>
                          </span>
                          <span className="bag-quote-price-col tabular">
                            {charged === 0 ? (
                              <span className="bag-quote-price bag-quote-free">
                                Frete grátis
                              </span>
                            ) : (
                              <span className="bag-quote-price">
                                {formatBRL(charged)}
                              </span>
                            )}
                            {discounted && (
                              <span className="bag-quote-old-price">
                                era {formatBRL(real)}
                              </span>
                            )}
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
                {missingShippingVariation && !shippingError && (
                  <p className="checkout-error" role="alert">
                    A variação &ldquo;{missingShippingVariation}&rdquo; está sem peso ou medidas cadastrados. Cadastre no Painel Admin antes de calcular o frete.
                  </p>
                )}
                {shippingError && (
                  <p className="checkout-error" role="alert">
                    {shippingError}
                  </p>
                )}
                {shippingMsg && <p className="me-helper">{shippingMsg}</p>}
                {quotedPackage && (
                  <p className="me-helper bag-package-note tabular">
                    Pacote enviado: {quotedPackage.weight.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg ·{' '}
                    {quotedPackage.length} × {quotedPackage.width} × {quotedPackage.height} cm · Valor segurado:{' '}
                    {formatBRL(quotedPackage.insuranceValue)}
                  </p>
                )}
                {quotes.length > 0 && (
                  <div className="bag-quotes-list" role="radiogroup" aria-label="Opções de frete">
                    {quotes.map((q) => {
                      const active = selectedQuoteId === q.id;
                      const real = Number(q.realPrice ?? q.price);
                      const hasReal = Number.isFinite(real) && real > 0;
                      const charged = hasPlastico
                        ? q.chargedPrice !== null && q.chargedPrice !== undefined
                          ? Number(q.chargedPrice)
                          : real
                        : 0;
                      const discounted = hasReal && charged < real - 0.004;
                      const qRuleLabel =
                        q.ruleLabel ||
                        (!hasPlastico ? 'Frete grátis para todo o Brasil' : '');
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
                              {qRuleLabel ? ` · ${qRuleLabel}` : ''}
                            </span>
                          </span>
                          <span className="bag-quote-price-col tabular">
                            {charged === 0 ? (
                              <span className="bag-quote-price bag-quote-free">
                                Frete grátis
                              </span>
                            ) : (
                              <span className="bag-quote-price">
                                {formatBRL(charged)}
                              </span>
                            )}
                            {discounted && (
                              <span className="bag-quote-old-price">
                                era {formatBRL(real)}
                              </span>
                            )}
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

              <div className="field-group">
                <span className="field-label">Forma de pagamento (Banco Cora)</span>
                <div
                  className="bag-quotes-list"
                  role="radiogroup"
                  aria-label="Escolha a forma de pagamento"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={paymentMethod === 'PIX'}
                    className={`bag-quote-option${paymentMethod === 'PIX' ? ' is-selected' : ''}`}
                    onClick={() => setPaymentMethod('PIX')}
                  >
                    <span className="bag-quote-info">
                      <strong>Pix</strong>
                      <span className="me-helper">
                        QR Code e Copia e Cola com confirmação automática
                      </span>
                    </span>
                    <span className="bag-quote-price">Imediato</span>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={paymentMethod === 'BANK_SLIP'}
                    className={`bag-quote-option${paymentMethod === 'BANK_SLIP' ? ' is-selected' : ''}`}
                    onClick={() => setPaymentMethod('BANK_SLIP')}
                  >
                    <span className="bag-quote-info">
                      <strong>Boleto bancário</strong>
                      <span className="me-helper">
                        Linha digitável, PDF e QR Code Pix (quando disponível)
                      </span>
                    </span>
                    <span className="bag-quote-price">Até 3 dias úteis</span>
                  </button>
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
              <span className="tabular bag-footer-ship-val">
                {!hasPlastico ? (
                  <>
                    <strong className="bag-quote-free">Frete grátis</strong>
                    {hasShippingDiscount && selectedRealPrice !== null && (
                      <span className="bag-quote-old-price">
                        (era {formatBRL(selectedRealPrice)})
                      </span>
                    )}
                  </>
                ) : !selectedQuote || shippingFee === null ? (
                  'Calcule pelo CEP'
                ) : shippingFee === 0 ? (
                  <>
                    <strong className="bag-quote-free">Frete grátis</strong>
                    {hasShippingDiscount && selectedRealPrice !== null && (
                      <span className="bag-quote-old-price">
                        (era {formatBRL(selectedRealPrice)})
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <span>{formatBRL(shippingFee)}</span>
                    {hasShippingDiscount && selectedRealPrice !== null && (
                      <span className="bag-quote-old-price">
                        (era {formatBRL(selectedRealPrice)})
                      </span>
                    )}
                  </>
                )}
              </span>
            </div>
            {selectedQuote && (
              <p className="bag-footer-carrier-note">
                {selectedQuote.company}
                {selectedQuote.name ? ` · ${selectedQuote.name}` : ''}
              </p>
            )}
            {selectedRuleLabel && (
              <p className="bag-shipping-rule-note">{selectedRuleLabel}</p>
            )}
            <div className="drawer-total-row">
              <span>Total</span>
              <span className="drawer-total">
                {hasPlastico && shippingFee === null
                  ? `${formatBRL(subtotal)} + frete`
                  : formatBRL(orderTotal)}
              </span>
            </div>
            {step === 'bag' ? (
              <button
                type="button"
                className="btn btn-primary btn-full"
                onClick={() => {
                  setSubmitError('');
                  if (hasPlastico && !selectedQuote) {
                    setShippingError(
                      'Informe seu CEP e clique em "Calcular" para escolher o frete antes de finalizar.'
                    );
                    return;
                  }
                  trackMetaPixelEvent('InitiateCheckout', {
                    content_ids: items.map((it) => it.kitId),
                    content_type: 'product',
                    num_items: totalCount,
                    value: Number(orderTotal.toFixed(2)),
                    currency: 'BRL',
                  });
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
                {submitting
                  ? paymentMethod === 'BANK_SLIP'
                    ? 'Emitindo boleto...'
                    : 'Gerando Pix...'
                  : paymentMethod === 'BANK_SLIP'
                  ? 'Confirmar e gerar boleto'
                  : 'Confirmar e gerar Pix'}
              </button>
            )}
          </div>
        )}
      </aside>
    </>
  );
}
