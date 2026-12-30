import { FormEvent, useState } from 'react';

interface CancelOrderModalProps {
  open: boolean;
  whatsappUrl: string;
  displayWhatsApp: string;
  onClose: () => void;
}

interface CancelResult {
  outcome: 'cancelled' | 'refund_pending' | 'already_cancelled' | 'already_refunded' | 'already_shipped';
  orderCode: string;
  message: string;
  whatsappUrl?: string;
}

export default function CancelOrderModal({
  open,
  whatsappUrl,
  displayWhatsApp,
  onClose,
}: CancelOrderModalProps) {
  const [orderCode, setOrderCode] = useState('');
  const [contact, setContact] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [errorIsShipped, setErrorIsShipped] = useState(false);
  const [result, setResult] = useState<CancelResult | null>(null);

  if (!open) return null;

  const handleClose = () => {
    setErrorMsg('');
    setErrorIsShipped(false);
    setResult(null);
    onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setErrorIsShipped(false);
    setResult(null);

    const cleanCode = orderCode.trim().replace(/^#/, '').toUpperCase();
    const cleanContact = contact.trim();

    if (!cleanCode) {
      setErrorMsg('Informe o número do pedido (ex.: CB123456).');
      return;
    }
    if (!cleanContact) {
      setErrorMsg('Informe o e-mail ou telefone usado na compra.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/orders/cancel-request', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderCode: cleanCode,
          contact: cleanContact,
          reason: reason.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorIsShipped(data?.code === 'ALREADY_SHIPPED');
        setErrorMsg(
          data?.error ||
            'Não foi possível processar o cancelamento agora. Confira os dados e tente novamente.'
        );
        return;
      }

      setResult({
        outcome: data.outcome || 'cancelled',
        orderCode: String(data.orderCode || cleanCode),
        message:
          data.message ||
          'Recebemos seu pedido de cancelamento e entraremos em contato.',
        whatsappUrl: data.whatsappUrl,
      });
      setOrderCode('');
      setContact('');
      setReason('');
    } catch {
      setErrorMsg('Erro de conexão com o servidor. Tente novamente em instantes.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div className="modal-backdrop" onClick={handleClose} />
      <div
        className="settings-modal cancel-order-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cancel-order-title"
      >
        <div className="drawer-header">
          <div>
            <h2 id="cancel-order-title" className="drawer-title">
              Cancelar pedido
            </h2>
            <p className="me-subtitle">
              Informe o número do pedido e o e-mail ou telefone usado na compra.
              Não é necessário fazer login.
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Fechar cancelamento de pedido"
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
          {result ? (
            <div className="cancel-result-box" role="status">
              <p className="cancel-result-title">
                {result.outcome === 'refund_pending'
                  ? `Cancelado — reembolso em andamento · #${result.orderCode}`
                  : result.outcome === 'already_refunded'
                  ? `Pedido #${result.orderCode} cancelado e reembolsado`
                  : `Pedido #${result.orderCode} cancelado`}
              </p>
              <p className="me-helper">{result.message}</p>
              <div className="admin-toolbar-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleClose}
                >
                  Fechar
                </button>
                <a
                  href={result.whatsappUrl || whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-ghost"
                >
                  Falar no WhatsApp
                </a>
              </div>
            </div>
          ) : (
            <form className="checkout-form" onSubmit={handleSubmit}>
              <p className="settings-note">
                O cancelamento por aqui é permitido enquanto o pedido ainda não
                foi enviado. Se o Pix ainda não foi pago, a cobrança será
                encerrada; se já foi pago, o status muda para reembolso em
                andamento e o valor será devolvido pela Cora para o mesmo Pix
                usado na compra, sem precisar informar chave. Você pode
                acompanhar tudo em “Meus pedidos”.
              </p>

              <div className="field-group">
                <label className="field-label" htmlFor="cancel-order-code">
                  Número do pedido
                </label>
                <input
                  id="cancel-order-code"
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
                <label className="field-label" htmlFor="cancel-order-contact">
                  E-mail ou telefone usado na compra
                </label>
                <input
                  id="cancel-order-contact"
                  type="text"
                  className="field-input"
                  placeholder="voce@email.com ou (11) 99999-9999"
                  maxLength={160}
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  required
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="cancel-order-reason">
                  Motivo (opcional)
                </label>
                <textarea
                  id="cancel-order-reason"
                  className="field-input review-textarea"
                  rows={2}
                  maxLength={300}
                  placeholder="Ex.: comprei o tamanho errado, desisti da compra..."
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </div>

              {errorMsg && (
                <div className="cancel-error-box" role="alert">
                  <p className="checkout-error">{errorMsg}</p>
                  {errorIsShipped && (
                    <a
                      href={whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-primary btn-whatsapp btn-full"
                    >
                      Falar pelo WhatsApp ({displayWhatsApp})
                    </a>
                  )}
                </div>
              )}

              <button
                type="submit"
                className="btn btn-primary btn-full"
                disabled={submitting}
              >
                {submitting ? 'Processando...' : 'Solicitar cancelamento'}
              </button>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
