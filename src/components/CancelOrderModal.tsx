import { FormEvent, useState } from 'react';

interface CancelOrderModalProps {
  open: boolean;
  whatsappUrl: string;
  displayWhatsApp: string;
  onClose: () => void;
}

type PixKeyType = 'cpf' | 'email' | 'phone' | 'evp';

interface CancelResult {
  outcome: 'cancelled' | 'refund_pending' | 'already_cancelled' | 'already_refunded' | 'already_shipped';
  orderCode: string;
  message: string;
  whatsappUrl?: string;
}

const formatBRL = (value: number) =>
  Number(value || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });

function isValidCpfClient(digits: string): boolean {
  if (!/^\d{11}$/.test(digits) || /^(\d)\1{10}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(digits[i]) * (10 - i);
  let check = (sum * 10) % 11;
  if (check === 10) check = 0;
  if (check !== Number(digits[9])) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += Number(digits[i]) * (11 - i);
  check = (sum * 10) % 11;
  if (check === 10) check = 0;
  return check === Number(digits[10]);
}

function getPixPlaceholder(type: PixKeyType): string {
  if (type === 'cpf') return '000.000.000-00';
  if (type === 'email') return 'voce@email.com';
  if (type === 'phone') return '(11) 99999-9999';
  return '00000000-0000-0000-0000-000000000000';
}

export default function CancelOrderModal({
  open,
  whatsappUrl,
  displayWhatsApp,
  onClose,
}: CancelOrderModalProps) {
  const [step, setStep] = useState<'order' | 'pix'>('order');
  const [orderCode, setOrderCode] = useState('');
  const [contact, setContact] = useState('');
  const [reason, setReason] = useState('');
  const [expectedAmount, setExpectedAmount] = useState<number | null>(null);
  const [pixKeyType, setPixKeyType] = useState<PixKeyType>('cpf');
  const [pixKey, setPixKey] = useState('');
  const [pixHolderName, setPixHolderName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [errorIsShipped, setErrorIsShipped] = useState(false);
  const [result, setResult] = useState<CancelResult | null>(null);

  if (!open) return null;

  const resetPixStep = () => {
    setStep('order');
    setExpectedAmount(null);
    setPixKey('');
    setPixHolderName('');
    setPixKeyType('cpf');
  };

  const handleClose = () => {
    setErrorMsg('');
    setErrorIsShipped(false);
    setResult(null);
    resetPixStep();
    onClose();
  };

  const validatePixClient = (): string | null => {
    const cleanHolder = pixHolderName.replace(/\s+/g, ' ').trim();
    if (!cleanHolder || cleanHolder.length < 5 || cleanHolder.split(/\s+/).length < 2) {
      return 'Informe o nome completo do titular da chave Pix (nome e sobrenome).';
    }
    const rawKey = pixKey.trim();
    if (!rawKey) return 'Informe a chave Pix para receber o reembolso.';
    if (pixKeyType === 'cpf') {
      const digits = rawKey.replace(/\D/g, '');
      if (!isValidCpfClient(digits)) {
        return 'Informe um CPF válido com 11 dígitos para a chave Pix.';
      }
    } else if (pixKeyType === 'email') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(rawKey.toLowerCase())) {
        return 'Informe um e-mail válido para a chave Pix.';
      }
    } else if (pixKeyType === 'phone') {
      let digits = rawKey.replace(/\D/g, '');
      if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
        digits = digits.slice(2);
      }
      const ddd = Number(digits.slice(0, 2));
      if (!/^\d{10,11}$/.test(digits) || ddd < 11 || ddd > 99 || /^(\d)\1+$/.test(digits)) {
        return 'Informe um telefone válido com DDD (ex.: (11) 99999-9999).';
      }
    } else if (pixKeyType === 'evp') {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawKey)) {
        return 'Informe uma chave aleatória válida (formato 00000000-0000-0000-0000-000000000000).';
      }
    }
    return null;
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

    if (step === 'pix') {
      const validationError = validatePixClient();
      if (validationError) {
        setErrorMsg(validationError);
        return;
      }
    }

    setSubmitting(true);
    try {
      const bodyPayload: Record<string, string> = {
        orderCode: cleanCode,
        contact: cleanContact,
        reason: reason.trim(),
      };
      if (step === 'pix') {
        bodyPayload.pixKeyType = pixKeyType;
        bodyPayload.pixKey = pixKey.trim();
        bodyPayload.pixHolderName = pixHolderName.replace(/\s+/g, ' ').trim();
      }

      const res = await fetch('/api/orders/cancel-request', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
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

      if (data?.outcome === 'pix_key_required') {
        setStep('pix');
        setExpectedAmount(
          Number(data?.exactPaidAmount) > 0 ? Number(data.exactPaidAmount) : null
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
      resetPixStep();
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
                  aria-label={`Suporte pelo WhatsApp ${displayWhatsApp}`}
                >
                  Suporte
                </a>
              </div>
            </div>
          ) : (
            <form className="checkout-form" onSubmit={handleSubmit}>
              {step === 'order' ? (
                <>
                  <p className="settings-note">
                    O cancelamento por aqui é permitido enquanto o pedido ainda não
                    foi enviado. Se o Pix ainda não foi pago, a cobrança será
                    encerrada; se já foi pago, vamos pedir sua chave Pix na próxima
                    etapa para fazer o reembolso. Você pode acompanhar tudo em “Meus pedidos”.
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
                </>
              ) : (
                <>
                  <p className="settings-note">
                    Pedido <strong>#{orderCode.trim().replace(/^#/, '').toUpperCase()}</strong> confirmado como pago
                    {expectedAmount !== null ? (
                      <>
                        {' '}
                        (valor pago: <strong className="tabular">{formatBRL(expectedAmount)}</strong>)
                      </>
                    ) : null}
                    . O reembolso será feito por Pix para a chave informada abaixo —{' '}
                    <strong>confira com atenção se digitou tudo certo</strong> antes de enviar.
                  </p>

                  <div className="field-group">
                    <label className="field-label" htmlFor="cancel-pix-type">
                      Tipo da chave Pix
                    </label>
                    <select
                      id="cancel-pix-type"
                      className="field-input"
                      value={pixKeyType}
                      onChange={(e) => {
                        setPixKeyType(e.target.value as PixKeyType);
                        setErrorMsg('');
                      }}
                    >
                      <option value="cpf">CPF</option>
                      <option value="email">E-mail</option>
                      <option value="phone">Telefone (com DDD)</option>
                      <option value="evp">Chave aleatória</option>
                    </select>
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor="cancel-pix-key">
                      Chave Pix para reembolso
                    </label>
                    <input
                      id="cancel-pix-key"
                      type={pixKeyType === 'email' ? 'email' : 'text'}
                      inputMode={pixKeyType === 'cpf' || pixKeyType === 'phone' ? 'tel' : 'text'}
                      className="field-input tabular"
                      placeholder={getPixPlaceholder(pixKeyType)}
                      maxLength={160}
                      value={pixKey}
                      onChange={(e) => setPixKey(e.target.value)}
                      required
                    />
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor="cancel-pix-holder">
                      Nome completo do titular da chave
                    </label>
                    <input
                      id="cancel-pix-holder"
                      type="text"
                      className="field-input"
                      placeholder="Nome e sobrenome do titular"
                      maxLength={120}
                      value={pixHolderName}
                      onChange={(e) => setPixHolderName(e.target.value)}
                      required
                    />
                  </div>
                </>
              )}

              {errorMsg && (
                <div className="cancel-error-box" role="alert">
                  <p className="checkout-error">{errorMsg}</p>
                  {errorIsShipped && (
                    <a
                      href={whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-primary btn-whatsapp btn-full"
                      aria-label={`Suporte pelo WhatsApp ${displayWhatsApp}`}
                    >
                      Suporte
                    </a>
                  )}
                </div>
              )}

              <button
                type="submit"
                className="btn btn-primary btn-full"
                disabled={submitting}
              >
                {submitting
                  ? 'Processando...'
                  : step === 'pix'
                  ? 'Confirmar cancelamento e reembolso'
                  : 'Solicitar cancelamento'}
              </button>

              {step === 'pix' && (
                <button
                  type="button"
                  className="btn btn-ghost btn-full"
                  disabled={submitting}
                  onClick={() => {
                    setErrorMsg('');
                    resetPixStep();
                  }}
                >
                  Voltar
                </button>
              )}
            </form>
          )}
        </div>
      </div>
    </>
  );
}
