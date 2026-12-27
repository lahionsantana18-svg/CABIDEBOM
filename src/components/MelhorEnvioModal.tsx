import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';

interface MelhorEnvioModalProps {
  open: boolean;
  onClose: () => void;
}

interface MeStatus {
  configured: boolean;
  connected: boolean;
  sandbox: boolean;
  redirectUri: string;
  expiresAt: string | null;
}

interface ShippingQuote {
  id: number;
  name: string;
  company: string;
  price: string | number | null;
  deliveryTime: number | null;
  error: string | null;
}

interface PartyForm {
  name: string;
  phone: string;
  email: string;
  document: string;
  address: string;
  number: string;
  complement: string;
  district: string;
  city: string;
  stateAbbr: string;
  postalCode: string;
}

const EMPTY_PARTY: PartyForm = {
  name: '',
  phone: '',
  email: '',
  document: '',
  address: '',
  number: '',
  complement: '',
  district: '',
  city: '',
  stateAbbr: '',
  postalCode: '',
};

const formatBRL = (value: string | number | null) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
};

export default function MelhorEnvioModal({
  open,
  onClose,
}: MelhorEnvioModalProps) {
  const [status, setStatus] = useState<MeStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [copiedUri, setCopiedUri] = useState(false);

  // Quote calculation state
  const [fromCep, setFromCep] = useState('01001000');
  const [toCep, setToCep] = useState('20040002');
  const [width, setWidth] = useState('28');
  const [height, setHeight] = useState('12');
  const [length, setLength] = useState('44');
  const [weight, setWeight] = useState('1.4');
  const [insuranceValue, setInsuranceValue] = useState('89.90');
  const [quantity, setQuantity] = useState('1');
  const [calculating, setCalculating] = useState(false);
  const [quotes, setQuotes] = useState<ShippingQuote[]>([]);
  const [selectedServiceId, setSelectedServiceId] = useState<number | null>(
    null
  );

  // Label creation state
  const [fromParty, setFromParty] = useState<PartyForm>({
    ...EMPTY_PARTY,
    postalCode: '01001000',
  });
  const [toParty, setToParty] = useState<PartyForm>({
    ...EMPTY_PARTY,
    postalCode: '20040002',
  });
  const [productName, setProductName] = useState(
    'Kit 20 Cabides de Veludo Preto'
  );
  const [workingLabelStep, setWorkingLabelStep] = useState<string | null>(null);
  const [cartOrderId, setCartOrderId] = useState<string | null>(null);
  const [cartProtocol, setCartProtocol] = useState<string | null>(null);
  const [checkedOut, setCheckedOut] = useState(false);
  const [labelGenerated, setLabelGenerated] = useState(false);
  const [printUrl, setPrintUrl] = useState<string | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const runtimeCallbackUri =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/melhorenvio/callback`
      : '';

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await fetch('/api/melhorenvio/status', {
        credentials: 'include',
      });
      if (!res.ok) return;
      const data = (await res.json()) as MeStatus;
      setStatus(data);
    } catch {
      // Ignore transient status fetch failure
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void refreshStatus();
  }, [open, refreshStatus]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.provider !== 'melhorenvio') return;

      stopPolling();
      popupRef.current = null;
      setConnecting(false);

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        setErrorMsg('');
        setSuccessMsg('Conta do Melhor Envio conectada com sucesso.');
        void refreshStatus();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        setSuccessMsg('');
        setErrorMsg(
          typeof event.data?.error === 'string'
            ? event.data.error
            : 'Não foi possível concluir a autorização.'
        );
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [refreshStatus, stopPolling]);

  const handleCopyUri = async (uri: string) => {
    try {
      await navigator.clipboard.writeText(uri);
      setCopiedUri(true);
      window.setTimeout(() => setCopiedUri(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleConnect = async () => {
    setErrorMsg('');
    setSuccessMsg('');
    setConnecting(true);
    try {
      const resp = await fetch('/api/melhorenvio/auth-url', {
        credentials: 'include',
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || typeof data?.url !== 'string') {
        setConnecting(false);
        setErrorMsg(
          data?.error || 'Configure MELHOR_ENVIO_CLIENT_ID e CLIENT_SECRET no servidor.'
        );
        return;
      }

      const popup = window.open(
        data.url,
        'melhorenvio_oauth',
        'width=620,height=720'
      );
      if (!popup) {
        setConnecting(false);
        setErrorMsg('Permita pop-ups para este site para conectar ao Melhor Envio.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        await refreshStatus();
      }, 500);
    } catch {
      setConnecting(false);
      setErrorMsg('Erro ao iniciar a conexão com o Melhor Envio.');
    }
  };

  const handleDisconnect = async () => {
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const resp = await fetch('/api/melhorenvio/disconnect', {
        method: 'POST',
        credentials: 'include',
      });
      if (resp.ok) {
        setQuotes([]);
        setSelectedServiceId(null);
        setCartOrderId(null);
        setCartProtocol(null);
        setCheckedOut(false);
        setLabelGenerated(false);
        setPrintUrl(null);
        setSuccessMsg('Sessão do Melhor Envio desconectada.');
        await refreshStatus();
      }
    } catch {
      setErrorMsg('Não foi possível desconectar agora.');
    }
  };

  const handleCalculate = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');
    setCalculating(true);
    setQuotes([]);
    setSelectedServiceId(null);

    try {
      const resp = await fetch('/api/melhorenvio/calculate', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromPostalCode: fromCep,
          toPostalCode: toCep,
          width: Number(width),
          height: Number(height),
          length: Number(length),
          weight: Number(weight),
          insuranceValue: Number(insuranceValue),
          quantity: Number(quantity),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !Array.isArray(data?.quotes)) {
        setErrorMsg(data?.error || 'Não foi possível calcular o frete.');
        return;
      }
      setQuotes(data.quotes as ShippingQuote[]);
      const firstValid = (data.quotes as ShippingQuote[]).find(
        (q) => !q.error && q.price !== null
      );
      if (firstValid) {
        setSelectedServiceId(firstValid.id);
        setFromParty((prev) => ({
          ...prev,
          postalCode: fromCep.replace(/\D/g, ''),
        }));
        setToParty((prev) => ({
          ...prev,
          postalCode: toCep.replace(/\D/g, ''),
        }));
      }
    } catch {
      setErrorMsg('Erro de conexão ao consultar o cálculo de frete.');
    } finally {
      setCalculating(false);
    }
  };

  const handleAddToCart = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedServiceId) {
      setErrorMsg('Selecione um serviço de frete na cotação primeiro.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setWorkingLabelStep('cart');
    setCartOrderId(null);
    setCartProtocol(null);
    setCheckedOut(false);
    setLabelGenerated(false);
    setPrintUrl(null);

    try {
      const resp = await fetch('/api/melhorenvio/cart', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          service: selectedServiceId,
          from: fromParty,
          to: toParty,
          product: {
            name: productName,
            quantity: Number(quantity) || 1,
            unitaryValue: Number(insuranceValue) || 89.9,
          },
          volume: {
            width: Number(width),
            height: Number(height),
            length: Number(length),
            weight: Number(weight),
          },
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.order?.id) {
        setErrorMsg(
          data?.error || 'Não foi possível adicionar o envio ao carrinho.'
        );
        return;
      }
      setCartOrderId(String(data.order.id));
      setCartProtocol(data.order.protocol || null);
      setSuccessMsg('Envio criado no carrinho do Melhor Envio.');
    } catch {
      setErrorMsg('Erro de conexão ao criar o envio no carrinho.');
    } finally {
      setWorkingLabelStep(null);
    }
  };

  const handleCheckout = async () => {
    if (!cartOrderId) return;
    setErrorMsg('');
    setSuccessMsg('');
    setWorkingLabelStep('checkout');
    try {
      const resp = await fetch('/api/melhorenvio/checkout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: cartOrderId }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setErrorMsg(data?.error || 'Falha no checkout do frete.');
        return;
      }
      setCheckedOut(true);
      setSuccessMsg(
        'Checkout concluído no Sandbox. Agora clique em Gerar etiqueta.'
      );
    } catch {
      setErrorMsg('Erro de conexão no checkout.');
    } finally {
      setWorkingLabelStep(null);
    }
  };

  const handleGenerateLabel = async () => {
    if (!cartOrderId) return;
    setErrorMsg('');
    setSuccessMsg('');
    setWorkingLabelStep('generate');
    try {
      const resp = await fetch('/api/melhorenvio/generate', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: cartOrderId }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setErrorMsg(data?.error || 'Falha ao gerar a etiqueta.');
        return;
      }
      setLabelGenerated(true);
      setSuccessMsg(data?.message || 'Etiqueta gerada com sucesso.');
    } catch {
      setErrorMsg('Erro de conexão ao gerar a etiqueta.');
    } finally {
      setWorkingLabelStep(null);
    }
  };

  const handleGetPrintLink = async () => {
    if (!cartOrderId) return;
    setErrorMsg('');
    setSuccessMsg('');
    setWorkingLabelStep('print');
    try {
      const resp = await fetch('/api/melhorenvio/print', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: cartOrderId }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || typeof data?.url !== 'string') {
        setErrorMsg(
          data?.error || 'Não foi possível obter o link de impressão.'
        );
        return;
      }
      setPrintUrl(data.url);
      setSuccessMsg('Link da etiqueta PDF pronto.');
    } catch {
      setErrorMsg('Erro de conexão ao solicitar o PDF da etiqueta.');
    } finally {
      setWorkingLabelStep(null);
    }
  };

  if (!open) return null;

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
              Melhor Envio {status?.sandbox !== false ? '(Sandbox)' : '(Produção)'}
            </h2>
            <p className="me-subtitle">
              Painel interno para testar cotação de frete e etiquetas com tokens
              exclusivamente no backend.
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Fechar painel Melhor Envio"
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
                  {loadingStatus
                    ? 'Verificando conexão…'
                    : status?.connected
                    ? 'Conta conectada'
                    : 'Conta não conectada'}
                </strong>
                <p className="me-helper">
                  Credenciais:{' '}
                  {status?.configured
                    ? 'configuradas no servidor'
                    : 'adicione MELHOR_ENVIO_CLIENT_ID e MELHOR_ENVIO_CLIENT_SECRET'}
                </p>
              </div>
              {status?.connected ? (
                <button
                  type="button"
                  className="btn btn-ghost me-compact-btn"
                  onClick={() => void handleDisconnect()}
                >
                  Desconectar
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary me-compact-btn"
                  disabled={connecting}
                  onClick={() => void handleConnect()}
                >
                  {connecting ? 'Aguardando…' : 'Conectar conta'}
                </button>
              )}
            </div>

            {runtimeCallbackUri && (
              <div className="me-callback-box">
                <span className="me-helper">
                  URL de callback para cadastrar no app Sandbox:
                </span>
                <div className="me-callback-row">
                  <code className="me-code">{runtimeCallbackUri}</code>
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => void handleCopyUri(runtimeCallbackUri)}
                  >
                    {copiedUri ? 'Copiado' : 'Copiar'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {errorMsg && (
            <p className="checkout-error" role="alert">
              {errorMsg}
            </p>
          )}
          {successMsg && (
            <div className="review-success-banner" role="status">
              {successMsg}
            </div>
          )}

          {/* Passo 1: Cálculo de frete */}
          <form className="me-section" onSubmit={handleCalculate}>
            <h3 className="me-section-title">1. Testar cálculo de frete</h3>
            <div className="field-row">
              <div className="field-group">
                <label htmlFor="me-from-cep" className="field-label">
                  CEP origem
                </label>
                <input
                  id="me-from-cep"
                  className="field-input tabular"
                  value={fromCep}
                  onChange={(e) => setFromCep(e.target.value)}
                  maxLength={9}
                  required
                />
              </div>
              <div className="field-group">
                <label htmlFor="me-to-cep" className="field-label">
                  CEP destino
                </label>
                <input
                  id="me-to-cep"
                  className="field-input tabular"
                  value={toCep}
                  onChange={(e) => setToCep(e.target.value)}
                  maxLength={9}
                  required
                />
              </div>
            </div>

            <div className="me-grid-4">
              <div className="field-group">
                <label htmlFor="me-width" className="field-label">
                  Larg. (cm)
                </label>
                <input
                  id="me-width"
                  type="number"
                  min="1"
                  step="0.1"
                  className="field-input tabular"
                  value={width}
                  onChange={(e) => setWidth(e.target.value)}
                  required
                />
              </div>
              <div className="field-group">
                <label htmlFor="me-height" className="field-label">
                  Alt. (cm)
                </label>
                <input
                  id="me-height"
                  type="number"
                  min="1"
                  step="0.1"
                  className="field-input tabular"
                  value={height}
                  onChange={(e) => setHeight(e.target.value)}
                  required
                />
              </div>
              <div className="field-group">
                <label htmlFor="me-length" className="field-label">
                  Comp. (cm)
                </label>
                <input
                  id="me-length"
                  type="number"
                  min="1"
                  step="0.1"
                  className="field-input tabular"
                  value={length}
                  onChange={(e) => setLength(e.target.value)}
                  required
                />
              </div>
              <div className="field-group">
                <label htmlFor="me-weight" className="field-label">
                  Peso (kg)
                </label>
                <input
                  id="me-weight"
                  type="number"
                  min="0.05"
                  step="0.05"
                  className="field-input tabular"
                  value={weight}
                  onChange={(e) => setWeight(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="field-row">
              <div className="field-group">
                <label htmlFor="me-value" className="field-label">
                  Valor segurado (R$)
                </label>
                <input
                  id="me-value"
                  type="number"
                  min="1"
                  step="0.01"
                  className="field-input tabular"
                  value={insuranceValue}
                  onChange={(e) => setInsuranceValue(e.target.value)}
                  required
                />
              </div>
              <div className="field-group">
                <label htmlFor="me-qty" className="field-label">
                  Quantidade
                </label>
                <input
                  id="me-qty"
                  type="number"
                  min="1"
                  max="50"
                  step="1"
                  className="field-input tabular"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  required
                />
              </div>
            </div>

            <button
              type="submit"
              className="btn btn-primary btn-full"
              disabled={!status?.connected || calculating}
            >
              {calculating ? 'Calculando…' : 'Calcular frete no Sandbox'}
            </button>

            {quotes.length > 0 && (
              <div className="me-quotes-list">
                {quotes.map((q) => {
                  const unavailable = Boolean(q.error) || q.price === null;
                  const isSelected = selectedServiceId === q.id;
                  return (
                    <button
                      key={`${q.id}-${q.name}`}
                      type="button"
                      disabled={unavailable}
                      className={`me-quote-item${isSelected ? ' is-selected' : ''}`}
                      onClick={() => setSelectedServiceId(q.id)}
                    >
                      <div className="me-quote-info">
                        <strong>
                          {q.company} · {q.name}
                        </strong>
                        <span className="me-helper">
                          {unavailable
                            ? q.error || 'Indisponível para este trecho'
                            : `Prazo estimado: ${q.deliveryTime ?? '—'} dia(s) úteis`}
                        </span>
                      </div>
                      <span className="me-quote-price tabular">
                        {unavailable ? 'Indisp.' : formatBRL(q.price)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </form>

          {/* Passo 2: Fluxo de geração de etiqueta no Sandbox */}
          <form className="me-section" onSubmit={handleAddToCart}>
            <h3 className="me-section-title">2. Testar geração de etiqueta</h3>
            <p className="me-helper">
              Selecione um serviço acima, preencha dados fictícios de teste do
              Sandbox (remetente e destinatário) e avance pelas etapas abaixo.
            </p>

            <div className="field-group">
              <label htmlFor="me-product-name" className="field-label">
                Descrição do produto
              </label>
              <input
                id="me-product-name"
                className="field-input"
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                required
              />
            </div>

            <fieldset className="me-fieldset">
              <legend className="me-legend">Remetente</legend>
              <div className="field-row">
                <input className="field-input" placeholder="Nome / Loja" value={fromParty.name} onChange={(e) => setFromParty({ ...fromParty, name: e.target.value })} required />
                <input className="field-input tabular" placeholder="CPF ou CNPJ" value={fromParty.document} onChange={(e) => setFromParty({ ...fromParty, document: e.target.value })} required />
              </div>
              <div className="field-row">
                <input className="field-input" type="email" placeholder="E-mail" value={fromParty.email} onChange={(e) => setFromParty({ ...fromParty, email: e.target.value })} required />
                <input className="field-input tabular" placeholder="Telefone (DDD+número)" value={fromParty.phone} onChange={(e) => setFromParty({ ...fromParty, phone: e.target.value })} required />
              </div>
              <div className="field-row">
                <input className="field-input" placeholder="Rua / Avenida" value={fromParty.address} onChange={(e) => setFromParty({ ...fromParty, address: e.target.value })} required />
                <input className="field-input" placeholder="Número" value={fromParty.number} onChange={(e) => setFromParty({ ...fromParty, number: e.target.value })} required />
              </div>
              <div className="field-row">
                <input className="field-input" placeholder="Bairro" value={fromParty.district} onChange={(e) => setFromParty({ ...fromParty, district: e.target.value })} required />
                <input className="field-input" placeholder="Cidade" value={fromParty.city} onChange={(e) => setFromParty({ ...fromParty, city: e.target.value })} required />
              </div>
              <div className="field-row">
                <input className="field-input" placeholder="UF (ex: SP)" maxLength={2} value={fromParty.stateAbbr} onChange={(e) => setFromParty({ ...fromParty, stateAbbr: e.target.value.toUpperCase() })} required />
                <input className="field-input tabular" placeholder="CEP" maxLength={9} value={fromParty.postalCode} onChange={(e) => setFromParty({ ...fromParty, postalCode: e.target.value })} required />
              </div>
            </fieldset>

            <fieldset className="me-fieldset">
              <legend className="me-legend">Destinatário</legend>
              <div className="field-row">
                <input className="field-input" placeholder="Nome completo" value={toParty.name} onChange={(e) => setToParty({ ...toParty, name: e.target.value })} required />
                <input className="field-input tabular" placeholder="CPF ou CNPJ" value={toParty.document} onChange={(e) => setToParty({ ...toParty, document: e.target.value })} required />
              </div>
              <div className="field-row">
                <input className="field-input" type="email" placeholder="E-mail" value={toParty.email} onChange={(e) => setToParty({ ...toParty, email: e.target.value })} required />
                <input className="field-input tabular" placeholder="Telefone (DDD+número)" value={toParty.phone} onChange={(e) => setToParty({ ...toParty, phone: e.target.value })} required />
              </div>
              <div className="field-row">
                <input className="field-input" placeholder="Rua / Avenida" value={toParty.address} onChange={(e) => setToParty({ ...toParty, address: e.target.value })} required />
                <input className="field-input" placeholder="Número" value={toParty.number} onChange={(e) => setToParty({ ...toParty, number: e.target.value })} required />
              </div>
              <div className="field-row">
                <input className="field-input" placeholder="Bairro" value={toParty.district} onChange={(e) => setToParty({ ...toParty, district: e.target.value })} required />
                <input className="field-input" placeholder="Cidade" value={toParty.city} onChange={(e) => setToParty({ ...toParty, city: e.target.value })} required />
              </div>
              <div className="field-row">
                <input className="field-input" placeholder="UF (ex: RJ)" maxLength={2} value={toParty.stateAbbr} onChange={(e) => setToParty({ ...toParty, stateAbbr: e.target.value.toUpperCase() })} required />
                <input className="field-input tabular" placeholder="CEP" maxLength={9} value={toParty.postalCode} onChange={(e) => setToParty({ ...toParty, postalCode: e.target.value })} required />
              </div>
            </fieldset>

            <button
              type="submit"
              className="btn btn-ghost btn-full"
              disabled={
                !status?.connected ||
                !selectedServiceId ||
                workingLabelStep !== null
              }
            >
              {workingLabelStep === 'cart'
                ? 'Enviando ao carrinho…'
                : 'A. Adicionar envio ao carrinho'}
            </button>

            {cartOrderId && (
              <div className="me-label-steps">
                <p className="me-helper tabular">
                  ID do envio: <code>{cartOrderId}</code>
                  {cartProtocol ? ` · Protocolo: ${cartProtocol}` : ''}
                </p>

                <button
                  type="button"
                  className="btn btn-ghost btn-full"
                  disabled={checkedOut || workingLabelStep !== null}
                  onClick={() => void handleCheckout()}
                >
                  {checkedOut
                    ? 'B. Frete comprado ✓'
                    : workingLabelStep === 'checkout'
                    ? 'Processando checkout…'
                    : 'B. Comprar frete (Checkout Sandbox)'}
                </button>

                <button
                  type="button"
                  className="btn btn-ghost btn-full"
                  disabled={!checkedOut || labelGenerated || workingLabelStep !== null}
                  onClick={() => void handleGenerateLabel()}
                >
                  {labelGenerated
                    ? 'C. Etiqueta gerada ✓'
                    : workingLabelStep === 'generate'
                    ? 'Gerando etiqueta…'
                    : 'C. Gerar etiqueta'}
                </button>

                <button
                  type="button"
                  className="btn btn-primary btn-full"
                  disabled={!labelGenerated || workingLabelStep !== null}
                  onClick={() => void handleGetPrintLink()}
                >
                  {workingLabelStep === 'print'
                    ? 'Obtendo link PDF…'
                    : 'D. Gerar link de impressão (PDF)'}
                </button>

                {printUrl && (
                  <a
                    href={printUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-primary btn-full"
                  >
                    Abrir etiqueta PDF
                  </a>
                )}
              </div>
            )}
          </form>
        </div>
      </div>
    </>
  );
}
