import { FormEvent, useCallback, useEffect, useState } from 'react';

interface QuoteItemInput {
  productId: 'veludo' | 'madeira' | 'plastico' | 'infantil';
  kitId: string;
  qty: number;
  units: number;
  price: number;
}

interface MelhorEnvioModalProps {
  open: boolean;
  onClose: () => void;
  bagItems?: QuoteItemInput[];
  defaultPostalCode?: string;
}

interface PublicMeStatus {
  available: boolean;
}

interface ShippingQuote {
  id: number;
  name: string;
  company: string;
  price: string | number | null;
  realPrice?: number | null;
  chargedPrice?: number | null;
  ruleLabel?: string | null;
  deliveryTime: number | null;
  error: string | null;
}

const formatBRL = (value: string | number | null) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
};

const formatCep = (raw: string) => {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  if (digits.length > 5) return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  return digits;
};

export default function MelhorEnvioModal({
  open,
  onClose,
  bagItems = [],
  defaultPostalCode = '',
}: MelhorEnvioModalProps) {
  const [status, setStatus] = useState<PublicMeStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [toCep, setToCep] = useState(formatCep(defaultPostalCode));
  const [calculating, setCalculating] = useState(false);
  const [quotes, setQuotes] = useState<ShippingQuote[]>([]);
  const [errorMsg, setErrorMsg] = useState('');

  const refreshStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await fetch('/api/melhorenvio/status', {
        credentials: 'include',
      });
      if (!res.ok) return;
      const data = (await res.json()) as PublicMeStatus;
      setStatus(data);
    } catch {
      // Ignore transient status fetch failure
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setErrorMsg('');
    setQuotes([]);
    setToCep((current) => (current ? current : formatCep(defaultPostalCode)));
    void refreshStatus();
    // Only run when the modal opens; defaultPostalCode prefills once when empty
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, refreshStatus]);

  const handleCalculate = async (e: FormEvent) => {
    e.preventDefault();
    const digits = toCep.replace(/\D/g, '');
    if (digits.length !== 8) {
      setErrorMsg('Informe um CEP de destino válido com 8 dígitos.');
      return;
    }

    setErrorMsg('');
    setCalculating(true);
    setQuotes([]);

    try {
      const resp = await fetch('/api/melhorenvio/calculate', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toPostalCode: digits,
          items: bagItems.length > 0 ? bagItems : undefined,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !Array.isArray(data?.quotes)) {
        setErrorMsg(
          data?.error ||
            (hasPlastico
              ? 'Não foi possível calcular o frete agora. Tente novamente em instantes.'
              : 'Não foi possível consultar o prazo agora. O frete grátis continua garantido para seu pedido.')
        );
        return;
      }
      if (data.quotes.length === 0) {
        setErrorMsg(
          hasPlastico
            ? 'Nenhuma transportadora retornou opções disponíveis para este CEP no momento.'
            : 'Nenhuma transportadora retornou opções disponíveis para este CEP no momento. O frete grátis continua garantido.'
        );
        return;
      }
      setQuotes(data.quotes as ShippingQuote[]);
    } catch {
      setErrorMsg(
        'Erro de conexão ao consultar o prazo de entrega. Tente novamente em instantes.'
      );
    } finally {
      setCalculating(false);
    }
  };

  if (!open) return null;

  const hasPlastico = bagItems.some(
    (i) => i.productId === 'plastico' || i.productId === 'infantil'
  );
  const hasOther = bagItems.some(
    (i) => i.productId === 'veludo' || i.productId === 'madeira'
  );
  const isMixedCart = hasPlastico && hasOther;
  const readyForQuote = Boolean(status?.available);

  return (
    <>
      <div className="modal-backdrop" onClick={onClose} />
      <div
        className="settings-modal me-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="me-modal-title"
      >
        <div className="drawer-header">
          <div>
            <h2 id="me-modal-title" className="drawer-title">
              Consultar prazo e frete
            </h2>
            <p className="me-subtitle">
              {isMixedCart
                ? 'Informe o seu CEP de destino. O frete é calculado pelo Melhor Envio com o peso total e o desconto vale na parte do Cabide de Plástico Preto (veludo e madeira seguem grátis).'
                : hasPlastico
                ? 'Informe o seu CEP de destino. Kit 20 unidades: frete grátis em SP e 40% de desconto fora de SP.'
                : 'Informe apenas o seu CEP de destino. O frete grátis já está aplicado automaticamente para o Kit 10 unidades de Cabide de Veludo Preto.'}
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Fechar consulta de frete"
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

        <div className="settings-body me-body">
          <div className="me-status-card">
            <div className="me-status-row">
              <div>
                <strong>
                  {hasPlastico
                    ? 'Frete calculado pelo Melhor Envio'
                    : 'Frete grátis para todo o Brasil'}
                </strong>
                <p className="me-helper">
                  {bagItems.length > 0
                    ? `Cálculo baseado nos ${bagItems.reduce((sum, i) => sum + i.qty, 0)} item(ns) da sua sacola.`
                    : 'Cálculo de referência para 1 Kit 10 Cabides de Veludo Preto.'}
                </p>
              </div>
              <span className="status-tag is-ok">
                {hasPlastico ? 'Por CEP' : 'R$ 0,00'}
              </span>
            </div>
          </div>

          {!loadingStatus && status && !readyForQuote && (
            <div className="me-status-card" role="status">
              <p className="me-helper">
                {hasPlastico
                  ? 'A cotação automática do Melhor Envio está temporariamente indisponível. Não exibimos valores simulados.'
                  : 'A consulta automática de prazos por transportadora está temporariamente indisponível. Não exibimos valores simulados — seu pedido segue normalmente com frete grátis (R$ 0,00).'}
              </p>
            </div>
          )}

          {errorMsg && (
            <p className="checkout-error" role="alert">
              {errorMsg}
            </p>
          )}

          <form className="me-section" onSubmit={handleCalculate}>
            <div className="field-group">
              <label htmlFor="me-to-cep" className="field-label">
                CEP de destino
              </label>
              <input
                id="me-to-cep"
                className="field-input tabular"
                value={toCep}
                onChange={(e) => setToCep(formatCep(e.target.value))}
                placeholder="00000-000"
                maxLength={9}
                inputMode="numeric"
                required
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary btn-full"
              disabled={calculating}
            >
              {calculating ? 'Consultando…' : 'Consultar prazo de entrega'}
            </button>

            {quotes.length > 0 && (
              <div className="me-quotes-list">
                {quotes.map((q) => {
                  const unavailable = Boolean(q.error) || q.price === null;
                  const real = Number(q.realPrice ?? q.price);
                  const hasReal = Number.isFinite(real) && real > 0;
                  const charged = hasPlastico
                    ? q.chargedPrice !== null && q.chargedPrice !== undefined
                      ? Number(q.chargedPrice)
                      : real
                    : 0;
                  const discounted = !unavailable && hasReal && charged < real - 0.004;
                  const qRuleLabel =
                    q.ruleLabel ||
                    (!hasPlastico ? 'Frete grátis para todo o Brasil' : '');
                  return (
                    <div key={`${q.id}-${q.name}`} className="me-quote-item">
                      <div className="me-quote-info">
                        <strong>
                          {q.company} · {q.name}
                        </strong>
                        <span className="me-helper">
                          {unavailable
                            ? q.error || 'Indisponível para este CEP'
                            : `Prazo estimado: ${q.deliveryTime ?? '—'} dia(s) úteis${
                                qRuleLabel ? ` · ${qRuleLabel}` : ''
                              }`}
                        </span>
                      </div>
                      <span className="bag-quote-price-col tabular">
                        {unavailable ? (
                          <span className="me-quote-price">Indisp.</span>
                        ) : charged === 0 ? (
                          <span className="me-quote-price bag-quote-free">Frete grátis</span>
                        ) : (
                          <span className="me-quote-price">
                            {formatBRL(charged)}
                          </span>
                        )}
                        {discounted && (
                          <span className="bag-quote-old-price">
                            era {formatBRL(real)}
                          </span>
                        )}
                      </span>
                    </div>
                  );
                })}
                <p className="me-helper">
                  {hasPlastico
                    ? 'Escolha a transportadora desejada diretamente no carrinho ao finalizar seu pedido.'
                    : 'Frete grátis para todo o Brasil. Os valores riscados são a cotação real da transportadora para seu CEP.'}
                </p>
              </div>
            )}
          </form>
        </div>
      </div>
    </>
  );
}
