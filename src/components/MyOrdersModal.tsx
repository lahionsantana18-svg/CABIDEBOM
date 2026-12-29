import { FormEvent, useEffect, useState } from 'react';
import QRCode from 'qrcode';

type UnifiedOrderStatus =
  | 'awaiting_payment'
  | 'paid'
  | 'preparing'
  | 'shipped'
  | 'delivered'
  | 'cancelled';

interface OrderLookupItem {
  productName: string;
  label: string;
  units: number | null;
  qty: number;
  unitPrice: number;
  lineTotal: number;
}

interface OrderLookupResult {
  orderCode: string;
  createdAt: string | null;
  firstName: string;
  city: string;
  status: UnifiedOrderStatus;
  statusLabel: string;
  items: OrderLookupItem[];
  itemsSubtotal: number;
  shippingAmount: number | null;
  total: number;
  canCancel: boolean;
  cancellationStatus: 'cancelled' | 'refund_pending' | 'resolved' | null;
  tracking: {
    code: string | null;
    url: string | null;
  } | null;
  pix: {
    paymentMethod: 'PIX' | 'BANK_SLIP' | string;
    emv: string | null;
    bankSlip: {
      url?: string | null;
      digitable?: string | null;
      barcode?: string | null;
    } | null;
    dueDate: string | null;
  } | null;
  shippedAt: string | null;
  whatsappUrl: string;
}

interface MyOrdersModalProps {
  open: boolean;
  whatsappUrl: string;
  displayWhatsApp: string;
  onClose: () => void;
  onRequestCancel: () => void;
}

const PROGRESS_STEPS: { key: UnifiedOrderStatus; label: string }[] = [
  { key: 'awaiting_payment', label: 'Aguardando' },
  { key: 'paid', label: 'Pago' },
  { key: 'preparing', label: 'Separação' },
  { key: 'shipped', label: 'Enviado' },
  { key: 'delivered', label: 'Entregue' },
];

const formatBRL = (value: number) =>
  Number(value || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });

const formatDateTimeBR = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const formatDueDateBR = (raw?: string | null) => {
  if (!raw) return null;
  const s = String(raw).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('pt-BR');
};

const getStatusBadgeClass = (status: UnifiedOrderStatus) => {
  if (status === 'paid' || status === 'shipped' || status === 'delivered') {
    return 'status-tag is-ok';
  }
  if (status === 'preparing' || status === 'awaiting_payment') {
    return 'status-tag is-warn';
  }
  return 'status-tag';
};

export default function MyOrdersModal({
  open,
  whatsappUrl,
  displayWhatsApp,
  onClose,
  onRequestCancel,
}: MyOrdersModalProps) {
  const [orderCode, setOrderCode] = useState('');
  const [contact, setContact] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [order, setOrder] = useState<OrderLookupResult | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<'pix' | 'tracking' | 'slip' | null>(null);

  useEffect(() => {
    let active = true;
    const emv = order?.status === 'awaiting_payment' ? order.pix?.emv : null;
    if (!emv) {
      setQrDataUrl(null);
      return;
    }
    QRCode.toDataURL(emv, {
      width: 240,
      margin: 1,
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [order?.status, order?.pix?.emv]);

  if (!open) return null;

  const handleClose = () => {
    setErrorMsg('');
    setCopiedField(null);
    onClose();
  };

  const runLookup = async (codeInput: string, contactInput: string) => {
    setErrorMsg('');
    setCopiedField(null);

    const cleanCode = codeInput.trim().replace(/^#/, '').toUpperCase();
    const cleanContact = contactInput.trim();

    if (!cleanCode) {
      setErrorMsg('Informe o número do pedido (ex.: CB123456).');
      return;
    }
    if (!cleanContact) {
      setErrorMsg('Informe o e-mail ou telefone usado na compra.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/orders/lookup', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderCode: cleanCode,
          contact: cleanContact,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setOrder(null);
        setErrorMsg(
          data?.error ||
            'Não encontramos um pedido com esse número e esse e-mail ou telefone. Confira os dados da compra e tente novamente.'
        );
        return;
      }
      if (data?.order) {
        setOrder(data.order as OrderLookupResult);
      } else {
        setOrder(null);
        setErrorMsg('Não foi possível carregar os dados do pedido.');
      }
    } catch {
      setErrorMsg('Erro de conexão com o servidor. Tente novamente em instantes.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runLookup(orderCode, contact);
  };

  const handleCopy = async (text: string, field: 'pix' | 'tracking' | 'slip') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 2500);
    } catch {
      // Fallback if clipboard API is unavailable
    }
  };

  const currentStepIndex = order
    ? PROGRESS_STEPS.findIndex((step) => step.key === order.status)
    : -1;
  const dueDateFormatted = formatDueDateBR(order?.pix?.dueDate);

  return (
    <>
      <div className="modal-backdrop" onClick={handleClose} />
      <div
        className="settings-modal my-orders-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="my-orders-title"
      >
        <div className="drawer-header">
          <div>
            <h2 id="my-orders-title" className="drawer-title">
              Meus pedidos
            </h2>
            <p className="me-subtitle">
              Acompanhe o status da sua encomenda sem precisar criar conta.
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Fechar Meus pedidos"
            onClick={handleClose}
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

        <div className="settings-body">
          {!order ? (
            <form className="checkout-form" onSubmit={handleSubmit}>
              <p className="settings-note">
                Informe o número do pedido e o e-mail ou telefone usados na compra
                para ver os detalhes e o status atualizado.
              </p>

              <div className="field-group">
                <label className="field-label" htmlFor="lookup-order-code">
                  Número do pedido
                </label>
                <input
                  id="lookup-order-code"
                  type="text"
                  className="field-input tabular"
                  placeholder="Ex.: CB123456"
                  maxLength={12}
                  value={orderCode}
                  onChange={(e) => setOrderCode(e.target.value)}
                  required
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="lookup-order-contact">
                  E-mail ou telefone usado na compra
                </label>
                <input
                  id="lookup-order-contact"
                  type="text"
                  className="field-input"
                  placeholder="voce@email.com ou (11) 99999-9999"
                  maxLength={160}
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  required
                />
              </div>

              {errorMsg && (
                <div className="cancel-error-box" role="alert">
                  <p className="checkout-error">{errorMsg}</p>
                </div>
              )}

              <button
                type="submit"
                className="btn btn-primary btn-full"
                disabled={loading}
              >
                {loading ? 'Buscando pedido...' : 'Ver meu pedido'}
              </button>
            </form>
          ) : (
            <div className="my-order-result">
              <div className="my-order-head">
                <div>
                  <div className="order-card-code tabular">
                    Pedido #{order.orderCode}
                  </div>
                  <div className="order-card-date tabular">
                    {formatDateTimeBR(order.createdAt)}
                    {order.city ? ` · ${order.city}` : ''}
                  </div>
                </div>
                <span className={getStatusBadgeClass(order.status)}>
                  {order.statusLabel}
                </span>
              </div>

              {order.status !== 'cancelled' ? (
                <div className="order-progress-track" aria-label="Progresso do pedido">
                  {PROGRESS_STEPS.map((step, idx) => {
                    const isDone = currentStepIndex >= idx;
                    const isCurrent = currentStepIndex === idx;
                    return (
                      <div
                        key={step.key}
                        className={`order-progress-step${isDone ? ' is-done' : ''}${
                          isCurrent ? ' is-current' : ''
                        }`}
                      >
                        <span className="order-progress-dot" aria-hidden="true" />
                        <span className="order-progress-label">{step.label}</span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="cancel-result-box" role="status">
                  <p className="cancel-result-title">Pedido cancelado</p>
                  <p className="me-helper">
                    Este pedido foi cancelado. Se tiver qualquer dúvida, fale com a
                    gente pelo WhatsApp.
                  </p>
                </div>
              )}

              {order.cancellationStatus === 'refund_pending' && (
                <div className="cancel-admin-alert" role="status">
                  <strong>Cancelamento solicitado:</strong> recebemos seu pedido de
                  cancelamento e entraremos em contato para combinar o reembolso
                  manualmente.
                </div>
              )}

              {order.status === 'awaiting_payment' && order.pix && (
                <div className="order-pix-box">
                  <div className="order-pix-title">
                    {order.pix.paymentMethod === 'BANK_SLIP'
                      ? 'Boleto aguardando pagamento'
                      : 'Pix aguardando pagamento'}
                  </div>
                  <p className="me-helper">
                    Use a cobrança já gerada abaixo para concluir o pagamento.
                    {dueDateFormatted ? ` Vencimento: ${dueDateFormatted}.` : ''}
                  </p>

                  {order.pix.emv && (
                    <>
                      {qrDataUrl && (
                        <div className="order-pix-qr-wrap">
                          <img
                            src={qrDataUrl}
                            alt={`QR Code Pix do pedido ${order.orderCode}`}
                            width={180}
                            height={180}
                            className="order-pix-qr"
                          />
                        </div>
                      )}
                      <div className="order-pix-copy-row">
                        <input
                          type="text"
                          className="field-input tabular"
                          readOnly
                          value={order.pix.emv}
                          aria-label="Código Pix Copia e Cola"
                        />
                        <button
                          type="button"
                          className="btn btn-primary me-compact-btn"
                          onClick={() => void handleCopy(order.pix!.emv!, 'pix')}
                        >
                          {copiedField === 'pix' ? 'Copiado!' : 'Copiar Pix'}
                        </button>
                      </div>
                    </>
                  )}

                  {order.pix.bankSlip?.digitable && (
                    <div className="order-pix-copy-row">
                      <input
                        type="text"
                        className="field-input tabular"
                        readOnly
                        value={order.pix.bankSlip.digitable}
                        aria-label="Linha digitável do boleto"
                      />
                      <button
                        type="button"
                        className="btn btn-primary me-compact-btn"
                        onClick={() =>
                          void handleCopy(order.pix!.bankSlip!.digitable!, 'slip')
                        }
                      >
                        {copiedField === 'slip' ? 'Copiado!' : 'Copiar boleto'}
                      </button>
                    </div>
                  )}

                  {order.pix.bankSlip?.url && (
                    <a
                      href={order.pix.bankSlip.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-ghost btn-full"
                    >
                      Abrir boleto bancário
                    </a>
                  )}
                </div>
              )}

              {(order.status === 'shipped' || order.status === 'delivered') &&
                order.tracking && (
                  <div className="order-tracking-box">
                    <div className="order-pix-title">Rastreio da entrega</div>
                    {order.tracking.code && (
                      <div className="order-pix-copy-row">
                        <input
                          type="text"
                          className="field-input tabular"
                          readOnly
                          value={order.tracking.code}
                          aria-label="Código de rastreio"
                        />
                        <button
                          type="button"
                          className="btn btn-ghost me-compact-btn"
                          onClick={() =>
                            void handleCopy(order.tracking!.code!, 'tracking')
                          }
                        >
                          {copiedField === 'tracking' ? 'Copiado!' : 'Copiar'}
                        </button>
                      </div>
                    )}
                    {order.tracking.url && (
                      <a
                        href={order.tracking.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-primary btn-full"
                      >
                        Acompanhar entrega
                      </a>
                    )}
                  </div>
                )}

              <div className="order-items-summary">
                <h3 className="me-section-title">Itens do pedido</h3>
                <ul className="order-items-list">
                  {order.items.map((item, idx) => (
                    <li key={`${item.productName}-${idx}`} className="order-item-row">
                      <div>
                        <strong>{item.productName}</strong>
                        <div className="me-helper">
                          {item.label ? `${item.label} · ` : ''}
                          Qtd: {item.qty}
                        </div>
                      </div>
                      <span className="tabular">{formatBRL(item.lineTotal)}</span>
                    </li>
                  ))}
                </ul>

                <div className="order-totals-block">
                  {order.shippingAmount !== null && (
                    <>
                      <div className="order-total-row">
                        <span>Subtotal</span>
                        <span className="tabular">
                          {formatBRL(order.itemsSubtotal)}
                        </span>
                      </div>
                      <div className="order-total-row">
                        <span>Frete</span>
                        <span className="tabular">
                          {formatBRL(order.shippingAmount)}
                        </span>
                      </div>
                    </>
                  )}
                  <div className="order-total-row is-final">
                    <span>Total do pedido</span>
                    <span className="tabular">{formatBRL(order.total)}</span>
                  </div>
                </div>
              </div>

              {errorMsg && (
                <p className="checkout-error" role="alert">
                  {errorMsg}
                </p>
              )}

              <div className="my-order-actions">
                <button
                  type="button"
                  className="btn btn-ghost btn-full"
                  disabled={loading}
                  onClick={() => void runLookup(orderCode, contact)}
                >
                  {loading ? 'Atualizando...' : 'Atualizar status'}
                </button>
                {order.canCancel && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-full order-cancel-trigger"
                    onClick={onRequestCancel}
                  >
                    Cancelar pedido
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary btn-full"
                  onClick={() => {
                    setOrder(null);
                    setErrorMsg('');
                    setCopiedField(null);
                  }}
                >
                  Consultar outro pedido
                </button>
              </div>
            </div>
          )}

          <div className="my-order-whatsapp-note">
            <span>Dúvidas sobre o seu pedido?</span>{' '}
            <a
              href={order?.whatsappUrl || whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="my-order-whatsapp-link"
            >
              Fale no WhatsApp ({displayWhatsApp})
            </a>
          </div>
        </div>
      </div>
    </>
  );
}
