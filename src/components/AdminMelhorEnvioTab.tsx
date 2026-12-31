import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  BRAZIL_UFS,
  type AdminMelhorEnvioStatus,
  type AdminOrderRow,
  type AdminShipmentRecord,
  type MelhorEnvioSender,
} from '../types/auth';

import AdminShippingSpecsSection from './AdminShippingSpecsSection';
import type { ShippingPackagesPayload } from '../types/admin';

interface AdminMelhorEnvioTabProps {
  authHeaders: () => Record<string, string>;
  onShippingPackagesUpdated?: (payload: ShippingPackagesPayload) => void;
}

interface ShippingQuote {
  id: number;
  name: string;
  company: string;
  price: string | number | null;
  deliveryTime: number | null;
  error: string | null;
}

const EMPTY_PARTY: MelhorEnvioSender = {
  name: '',
  phone: '',
  email: '',
  document: '',
  address: '',
  number: '',
  complement: '',
  district: '',
  city: '',
  stateAbbr: 'SP',
  postalCode: '',
};

const formatBRL = (value: string | number | null) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
};

const formatDateBR = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('pt-BR');
};

export default function AdminMelhorEnvioTab({
  authHeaders,
  onShippingPackagesUpdated,
}: AdminMelhorEnvioTabProps) {
  const [status, setStatus] = useState<AdminMelhorEnvioStatus | null>(null);
  const [testQuoteProduct, setTestQuoteProduct] = useState('veludo:veludo-20');
  const [testQuoteQty, setTestQuoteQty] = useState('1');
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [savingSender, setSavingSender] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [copiedUri, setCopiedUri] = useState(false);

  // Admin-only sender configuration (saved server-side)
  const [sender, setSender] = useState<MelhorEnvioSender>({ ...EMPTY_PARTY });

  // Real orders for label generation
  const [orders, setOrders] = useState<AdminOrderRow[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [selectedOrderCode, setSelectedOrderCode] = useState('');
  const [recipient, setRecipient] = useState<MelhorEnvioSender>({ ...EMPTY_PARTY });

  // Volume & shipping quotes for the selected order
  const [width, setWidth] = useState('28');
  const [height, setHeight] = useState('12');
  const [length, setLength] = useState('44');
  const [weight, setWeight] = useState('1.4');
  const [calculating, setCalculating] = useState(false);
  const [quotes, setQuotes] = useState<ShippingQuote[]>([]);
  const [selectedServiceId, setSelectedServiceId] = useState<number | null>(null);

  // Label creation steps
  const [workingStep, setWorkingStep] = useState<string | null>(null);
  const [cartOrderId, setCartOrderId] = useState<string | null>(null);
  const [cartProtocol, setCartProtocol] = useState<string | null>(null);
  const [checkedOut, setCheckedOut] = useState(false);
  const [labelGenerated, setLabelGenerated] = useState(false);
  const [printUrl, setPrintUrl] = useState<string | null>(null);
  const [shipments, setShipments] = useState<AdminShipmentRecord[]>([]);
  const [loadingShipments, setLoadingShipments] = useState(false);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [coraStatus, setCoraStatus] = useState<{
    configured: boolean;
    env: string;
    missing: string[];
    webhookPath: string;
  } | null>(null);
  const [syncingCora, setSyncingCora] = useState(false);
  const [payingStageCora, setPayingStageCora] = useState(false);

  // Quick quote test (works even with 0 orders)
  const [testDestCep, setTestDestCep] = useState('01001-000');
  const [testingQuote, setTestingQuote] = useState(false);
  const [testQuotes, setTestQuotes] = useState<ShippingQuote[]>([]);
  const [testQuoteMsg, setTestQuoteMsg] = useState('');
  const [manualAuthUrl, setManualAuthUrl] = useState('');
  const [preparedAuthUrl, setPreparedAuthUrl] = useState('');
  const [preparingAuth, setPreparingAuth] = useState(false);
  const [diagnosing, setDiagnosing] = useState(false);
  const [diagResult, setDiagResult] = useState<{
    sandbox: boolean;
    baseUrl: string;
    redirectUri: string;
    redirectUriSource: string;
    credentials: {
      clientIdPresent: boolean;
      clientIdLength: number;
      clientIdIsNumeric: boolean;
      clientIdHadWhitespaceOrQuotes: boolean;
      clientSecretPresent: boolean;
      clientSecretLength: number;
      clientSecretHadWhitespaceOrQuotes: boolean;
    };
    probe: {
      tested: boolean;
      clientAuthStatus: string;
      httpStatus: number | null;
      oauthError: string | null;
      recommendation: string;
    };
  } | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const statusPollRef = useRef<number | null>(null);
  const triedPrepareRef = useRef(false);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (statusPollRef.current !== null) {
      window.clearInterval(statusPollRef.current);
      statusPollRef.current = null;
    }
  }, []);

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await fetch('/api/admin/melhorenvio/status', {
        credentials: 'include',
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(
          data?.error || 'Não foi possível verificar o status do Melhor Envio.'
        );
        return;
      }
      const typed = data as AdminMelhorEnvioStatus;
      setStatus(typed);
      if (typed.sender) {
        setSender({
          ...EMPTY_PARTY,
          ...typed.sender,
          stateAbbr: typed.sender.stateAbbr || 'SP',
        });
      }
    } catch {
      setErrorMsg('Erro de conexão ao verificar status do Melhor Envio.');
    } finally {
      setLoadingStatus(false);
    }
  }, [authHeaders]);

  const loadOrders = useCallback(async () => {
    setLoadingOrders(true);
    try {
      const res = await fetch('/api/admin/orders', {
        credentials: 'include',
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível carregar os pedidos.');
        return;
      }
      const list = Array.isArray(data?.orders) ? (data.orders as AdminOrderRow[]) : [];
      setOrders(list);
    } catch {
      setErrorMsg('Erro de conexão ao carregar os pedidos.');
    } finally {
      setLoadingOrders(false);
    }
  }, [authHeaders]);

  const prepareAuthTicket = useCallback(async () => {
    setPreparingAuth(true);
    try {
      const resp = await fetch('/api/melhorenvio/auth-url', {
        credentials: 'include',
        headers: authHeaders(),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || typeof data?.url !== 'string') {
        setPreparedAuthUrl('');
        return '';
      }
      const absUrl = new URL(data.url, window.location.origin).toString();
      setPreparedAuthUrl(absUrl);
      return absUrl;
    } catch {
      setPreparedAuthUrl('');
      return '';
    } finally {
      setPreparingAuth(false);
    }
  }, [authHeaders]);

  const loadShipments = useCallback(async () => {
    setLoadingShipments(true);
    try {
      const res = await fetch('/api/admin/melhorenvio/shipments', {
        credentials: 'include',
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return;
      }
      setShipments(
        Array.isArray(data?.shipments)
          ? (data.shipments as AdminShipmentRecord[])
          : []
      );
    } catch {
      // Keep previous list on transient failure
    } finally {
      setLoadingShipments(false);
    }
  }, [authHeaders]);

  const loadCoraStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/cora/status', {
        credentials: 'include',
        headers: authHeaders(),
      });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (data && typeof data.configured === 'boolean') {
        setCoraStatus({
          configured: data.configured,
          env: String(data.env || 'stage'),
          missing: Array.isArray(data.missing) ? data.missing : [],
          webhookPath: String(data.webhookPath || '/api/webhooks/cora'),
        });
      }
    } catch {
      // Ignore transient status fetch failure
    }
  }, [authHeaders]);

  const handleSyncCoraOrder = async () => {
    if (!selectedOrder) return;
    setSyncingCora(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch(
        `/api/admin/orders/${encodeURIComponent(selectedOrder.code)}/sync-cora`,
        {
          method: 'POST',
          credentials: 'include',
          headers: authHeaders(),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(
          data?.error || 'Não foi possível verificar o pagamento na Cora.'
        );
        return;
      }
      await loadOrders();
      if (data?.order?.status === 'paid' || data?.order?.status === 'delivered') {
        setSuccessMsg(
          `Pagamento confirmado na Cora para o pedido #${selectedOrder.code}. Etiqueta liberada!`
        );
      } else {
        setSuccessMsg(
          `Status consultado na Cora: ${data?.coraStatus || 'aguardando pagamento'}.`
        );
      }
    } catch {
      setErrorMsg('Erro de conexão ao consultar pagamento na Cora.');
    } finally {
      setSyncingCora(false);
    }
  };

  const handleStagePayCoraOrder = async () => {
    if (!selectedOrder) return;
    setPayingStageCora(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch(
        `/api/admin/orders/${encodeURIComponent(selectedOrder.code)}/cora-stage-pay`,
        {
          method: 'POST',
          credentials: 'include',
          headers: authHeaders(),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(
          data?.error || 'Não foi possível liquidar a cobrança na Cora Stage.'
        );
        return;
      }
      await loadOrders();
      if (data?.order?.status === 'paid' || data?.order?.status === 'delivered') {
        setSuccessMsg(
          `Cobrança liquidada na Cora Stage e confirmada como PAGO para #${selectedOrder.code}. Etiqueta liberada!`
        );
      } else {
        setSuccessMsg(
          `Pagamento enviado à Cora Stage (status atual: ${data?.coraStatus || 'aguardando'}).`
        );
      }
    } catch {
      setErrorMsg('Erro de conexão ao liquidar cobrança na Cora Stage.');
    } finally {
      setPayingStageCora(false);
    }
  };

  useEffect(() => {
    void loadStatus();
    void loadOrders();
    void loadShipments();
    void loadCoraStatus();
  }, [loadStatus, loadOrders, loadShipments, loadCoraStatus]);

  useEffect(() => {
    if (status?.connected) {
      triedPrepareRef.current = false;
      return;
    }
    if (
      status?.configured &&
      !preparedAuthUrl &&
      !preparingAuth &&
      !connecting &&
      !triedPrepareRef.current
    ) {
      triedPrepareRef.current = true;
      void prepareAuthTicket();
    }
  }, [status?.configured, status?.connected, preparedAuthUrl, preparingAuth, connecting, prepareAuthTicket]);

  useEffect(() => {
    const handleFocus = () => {
      if (connecting) {
        void loadStatus();
      }
    };
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [connecting, loadStatus]);

  useEffect(() => {
    if (status?.connected) {
      setConnecting(false);
      setManualAuthUrl('');
      setPreparedAuthUrl('');
      stopPolling();
    }
  }, [status?.connected, stopPolling]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source && event.source !== popupRef.current) return;
      if (event.data?.provider !== 'melhorenvio') return;

      stopPolling();
      popupRef.current = null;
      setConnecting(false);
      setManualAuthUrl('');
      setPreparedAuthUrl('');

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        setErrorMsg('');
        setSuccessMsg('Conta do Melhor Envio conectada com segurança no servidor.');
        void loadStatus();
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
  }, [loadStatus, stopPolling]);

  const selectedOrder = orders.find((o) => o.code === selectedOrderCode) || null;

  const handleSelectOrder = (code: string) => {
    setSelectedOrderCode(code);
    setQuotes([]);
    setSelectedServiceId(null);
    setCartOrderId(null);
    setCartProtocol(null);
    setCheckedOut(false);
    setLabelGenerated(false);
    setPrintUrl(null);
    setErrorMsg('');
    setSuccessMsg('');

    const found = orders.find((o) => o.code === code);
    if (!found) {
      setRecipient({ ...EMPTY_PARTY });
      return;
    }
    setRecipient({
      ...EMPTY_PARTY,
      ...found.recipient,
      stateAbbr: found.recipient.stateAbbr || 'SP',
    });
    if (found.packageEstimate.missingShippingSpec) {
      setWidth('');
      setHeight('');
      setLength('');
      setWeight('');
      setErrorMsg(
        found.packageEstimate.missingError ||
          'Uma ou mais variações deste pedido estão sem peso ou medidas cadastrados.'
      );
      return;
    }
    setWidth(String(found.packageEstimate.width));
    setHeight(String(found.packageEstimate.height));
    setLength(String(found.packageEstimate.length));
    setWeight(String(found.packageEstimate.weight));
  };

  const handleCopyUri = async (uri: string) => {
    try {
      await navigator.clipboard.writeText(uri);
      setCopiedUri(true);
      window.setTimeout(() => setCopiedUri(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const startBackgroundStatusWatch = useCallback(() => {
    if (statusPollRef.current !== null) {
      window.clearInterval(statusPollRef.current);
    }
    let checks = 0;
    statusPollRef.current = window.setInterval(() => {
      checks += 1;
      void loadStatus();
      if (checks >= 45) {
        if (statusPollRef.current !== null) {
          window.clearInterval(statusPollRef.current);
          statusPollRef.current = null;
        }
        setConnecting(false);
      }
    }, 2500);
  }, [loadStatus]);

  const handlePreparedAnchorClick = () => {
    setErrorMsg('');
    setSuccessMsg(
      'A página do Melhor Envio Sandbox foi aberta em uma nova aba. Conclua a autorização lá e volte aqui.'
    );
    setConnecting(true);
    setManualAuthUrl('');
    // Ticket will be consumed by the opened tab; prepare a fresh one after a moment
    setPreparedAuthUrl('');
    startBackgroundStatusWatch();
  };

  const handleConnect = async () => {
    setErrorMsg('');
    setSuccessMsg('');
    setManualAuthUrl('');
    setConnecting(true);

    // Open popup SYNCHRONOUSLY inside the user click gesture so browsers allow it
    const popup = window.open(
      'about:blank',
      'melhorenvio_oauth',
      'width=640,height=760'
    );
    if (popup) {
      try {
        popup.document.title = 'CABIDE BOM — Melhor Envio Sandbox';
        popup.document.body.textContent =
          'Redirecionando para a página de autorização do Melhor Envio Sandbox…';
      } catch {
        // Ignore cross-origin document write issues
      }
    }

    try {
      const resp = await fetch('/api/melhorenvio/auth-url', {
        credentials: 'include',
        headers: authHeaders(),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || typeof data?.url !== 'string') {
        if (popup && !popup.closed) popup.close();
        setConnecting(false);
        setErrorMsg(
          data?.error || 'Credenciais do Melhor Envio ainda não configuradas no servidor.'
        );
        return;
      }

      const authHref = new URL(String(data.url), window.location.origin).toString();
      if (!popup || popup.closed) {
        // Keep unconsumed ticket as direct anchor fallback
        setManualAuthUrl(authHref);
        setConnecting(false);
        setErrorMsg(
          'O navegador bloqueou a janela automática. Clique em "Abrir Melhor Envio Sandbox" abaixo.'
        );
        return;
      }

      popup.location.replace(authHref);
      setSuccessMsg(
        'Janela do Melhor Envio Sandbox aberta. Conclua o login e a autorização lá.'
      );
      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        await loadStatus();
      }, 600);
      startBackgroundStatusWatch();
    } catch {
      if (popup && !popup.closed) popup.close();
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
        headers: authHeaders(),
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
        await loadStatus();
      }
    } catch {
      setErrorMsg('Não foi possível desconectar agora.');
    }
  };

  const handleSaveSender = async (e: FormEvent) => {
    e.preventDefault();
    setSavingSender(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const resp = await fetch('/api/admin/melhorenvio/sender', {
        method: 'PUT',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify(sender),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setErrorMsg(data?.error || 'Não foi possível salvar os dados do remetente.');
        return;
      }
      if (data?.sender) {
        setSender(data.sender as MelhorEnvioSender);
      }
      setStatus((prev) =>
        prev
          ? { ...prev, originConfigured: true, sender: data.sender || sender }
          : prev
      );
      setSuccessMsg(
        'Dados do remetente salvos. O CEP de origem já será usado automaticamente nas cotações.'
      );
    } catch {
      setErrorMsg('Erro de conexão ao salvar os dados do remetente.');
    } finally {
      setSavingSender(false);
    }
  };

  const handleCalculateForOrder = async () => {
    if (!selectedOrder) {
      setErrorMsg('Selecione um pedido primeiro.');
      return;
    }
    const destCep = recipient.postalCode.replace(/\D/g, '');
    if (destCep.length !== 8) {
      setErrorMsg('Informe o CEP de destino (8 dígitos) do destinatário do pedido.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setCalculating(true);
    setQuotes([]);
    setSelectedServiceId(null);

    try {
      const resp = await fetch('/api/melhorenvio/calculate', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          toPostalCode: destCep,
          width: Number(width),
          height: Number(height),
          length: Number(length),
          weight: Number(weight),
          insuranceValue: Number(selectedOrder.total) || 89.9,
          quantity: 1,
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
      if (firstValid) setSelectedServiceId(firstValid.id);
    } catch {
      setErrorMsg('Erro de conexão ao calcular o frete.');
    } finally {
      setCalculating(false);
    }
  };

  const handleQuickQuoteTest = async (e: FormEvent) => {
    e.preventDefault();
    const digits = testDestCep.replace(/\D/g, '');
    if (digits.length !== 8) {
      setTestQuoteMsg('Informe um CEP de destino válido com 8 dígitos.');
      return;
    }
    setTestQuoteMsg('');
    setTestQuotes([]);
    setTestingQuote(true);
    const [tProdId, tKitId] = testQuoteProduct.split(':');
    const parsedQty = Math.max(1, Math.min(50, Number.parseInt(testQuoteQty, 10) || 1));
    try {
      const resp = await fetch('/api/melhorenvio/calculate', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          toPostalCode: digits,
          items: [{ productId: tProdId, kitId: tKitId, qty: parsedQty }],
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !Array.isArray(data?.quotes)) {
        setTestQuoteMsg(data?.error || 'Não foi possível consultar a cotação.');
        return;
      }
      if (data.quotes.length === 0) {
        setTestQuoteMsg(
          'Nenhuma transportadora retornou opções para este CEP.'
        );
        return;
      }
      setTestQuotes(data.quotes as ShippingQuote[]);
    } catch {
      setTestQuoteMsg('Erro de conexão ao testar cotação.');
    } finally {
      setTestingQuote(false);
    }
  };

  const handleAddToCart = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedOrder) {
      setErrorMsg('Selecione um pedido real primeiro.');
      return;
    }
    if (!selectedServiceId) {
      setErrorMsg('Calcule o frete e escolha uma transportadora primeiro.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setWorkingStep('cart');
    setCartOrderId(null);
    setCartProtocol(null);
    setCheckedOut(false);
    setLabelGenerated(false);
    setPrintUrl(null);

    try {
      const resp = await fetch('/api/melhorenvio/cart', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          service: selectedServiceId,
          orderCode: selectedOrder.code,
          to: recipient,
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
        setErrorMsg(data?.error || 'Não foi possível enviar o envio ao carrinho.');
        return;
      }
      setCartOrderId(String(data.order.id));
      setCartProtocol(data.order.protocol || null);
      setSuccessMsg(`Envio do pedido #${selectedOrder.code} adicionado ao carrinho.`);
      void loadShipments();
    } catch {
      setErrorMsg('Erro de conexão ao criar envio no carrinho.');
    } finally {
      setWorkingStep(null);
    }
  };

  const handleCheckout = async () => {
    if (!cartOrderId) return;
    setErrorMsg('');
    setSuccessMsg('');
    setWorkingStep('checkout');
    try {
      const resp = await fetch('/api/melhorenvio/checkout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ orderId: cartOrderId }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setErrorMsg(data?.error || 'Falha no checkout do frete.');
        return;
      }
      setCheckedOut(true);
      setSuccessMsg('Checkout concluído. Agora clique em Gerar etiqueta.');
      void loadShipments();
    } catch {
      setErrorMsg('Erro de conexão no checkout.');
    } finally {
      setWorkingStep(null);
    }
  };

  const handleGenerateLabel = async () => {
    if (!cartOrderId) return;
    setErrorMsg('');
    setSuccessMsg('');
    setWorkingStep('generate');
    try {
      const resp = await fetch('/api/melhorenvio/generate', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ orderId: cartOrderId }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setErrorMsg(data?.error || 'Falha ao gerar a etiqueta.');
        return;
      }
      setLabelGenerated(true);
      setSuccessMsg(data?.message || 'Etiqueta gerada com sucesso.');
      void loadShipments();
    } catch {
      setErrorMsg('Erro de conexão ao gerar a etiqueta.');
    } finally {
      setWorkingStep(null);
    }
  };

  const handleGetPrintLink = async (targetId?: string) => {
    const idToPrint = targetId || cartOrderId;
    if (!idToPrint) return;
    setErrorMsg('');
    setSuccessMsg('');
    setWorkingStep('print');
    try {
      const resp = await fetch('/api/melhorenvio/print', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ orderId: idToPrint }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || typeof data?.url !== 'string') {
        setErrorMsg(data?.error || 'Não foi possível obter o link PDF.');
        return;
      }
      if (!targetId || targetId === cartOrderId) {
        setPrintUrl(data.url);
      }
      setSuccessMsg('Link da etiqueta PDF pronto.');
      void loadShipments();
    } catch {
      setErrorMsg('Erro de conexão ao obter link PDF.');
    } finally {
      setWorkingStep(null);
    }
  };

  const handleCancelShipment = async (shipmentId: string) => {
    setErrorMsg('');
    setSuccessMsg('');
    setCancellingId(shipmentId);
    try {
      const resp = await fetch('/api/melhorenvio/cancel', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ orderId: shipmentId }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setErrorMsg(data?.error || 'Não foi possível cancelar esta etiqueta.');
        return;
      }
      setConfirmCancelId(null);
      if (shipmentId === cartOrderId) {
        setCartOrderId(null);
        setCartProtocol(null);
        setCheckedOut(false);
        setLabelGenerated(false);
        setPrintUrl(null);
      }
      setSuccessMsg('Etiqueta cancelada no Melhor Envio.');
      void loadShipments();
    } catch {
      setErrorMsg('Erro de conexão ao cancelar a etiqueta.');
    } finally {
      setCancellingId(null);
    }
  };

  const handleDiagnose = async () => {
    setDiagnosing(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/admin/melhorenvio/diagnose', {
        credentials: 'include',
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setErrorMsg(data?.error || 'Não foi possível executar o diagnóstico OAuth2.');
        return;
      }
      setDiagResult(data);
    } catch {
      setErrorMsg('Erro de conexão ao diagnosticar OAuth2.');
    } finally {
      setDiagnosing(false);
    }
  };

  const callbackUri =
    status?.redirectUri ||
    (typeof window !== 'undefined'
      ? `${window.location.origin}/api/melhorenvio/callback`
      : '');

  return (
    <div className="me-body">
      <div className="me-status-card">
        <div className="me-status-row">
          <div>
            <strong>
              {loadingStatus
                ? 'Verificando conexão…'
                : status?.connected
                ? `Conta conectada (${status.sandbox ? 'Sandbox' : 'Produção'})`
                : `Conta não conectada (${status?.sandbox !== false ? 'Sandbox' : 'Produção'})`}
            </strong>
            <p className="me-helper">
              Credenciais no servidor:{' '}
              {status?.configured ? 'configuradas' : 'pendentes nas variáveis de ambiente'}{' '}
              · CEP de origem:{' '}
              {status?.originConfigured ? 'salvo' : 'não cadastrado'}
            </p>
          </div>
          {status?.connected ? (
            <div className="admin-toolbar-actions">
              <button
                type="button"
                className="link-btn"
                disabled={loadingStatus}
                onClick={() => void loadStatus()}
              >
                Atualizar
              </button>
              <button
                type="button"
                className="btn btn-ghost me-compact-btn"
                onClick={() => void handleDisconnect()}
              >
                Desconectar
              </button>
            </div>
          ) : (
            <div className="admin-toolbar-actions">
              <button
                type="button"
                className="link-btn"
                disabled={loadingStatus}
                onClick={() => {
                  triedPrepareRef.current = false;
                  void loadStatus();
                  void prepareAuthTicket();
                }}
              >
                Atualizar
              </button>
              {preparedAuthUrl ? (
                <a
                  href={preparedAuthUrl}
                  target="_blank"
                  rel="noopener"
                  className="btn btn-primary me-compact-btn"
                  onClick={handlePreparedAnchorClick}
                >
                  {`Conectar conta${status?.sandbox !== false ? ' (Sandbox)' : ''}`}
                </a>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary me-compact-btn"
                  disabled={connecting}
                  onClick={() => void handleConnect()}
                >
                  {connecting
                    ? 'Aguardando autorização…'
                    : `Conectar conta${status?.sandbox !== false ? ' (Sandbox)' : ''}`}
                </button>
              )}
            </div>
          )}
        </div>

        {manualAuthUrl && !status?.connected && (
          <div className="me-callback-box">
            <span className="me-helper">
              Clique abaixo para abrir a página de autorização do Melhor Envio
              em uma nova aba e depois clique em &ldquo;Atualizar&rdquo;:
            </span>
            <a
              href={manualAuthUrl}
              target="_blank"
              rel="noopener"
              className="btn btn-primary me-compact-btn"
              onClick={handlePreparedAnchorClick}
            >
              Abrir Melhor Envio Sandbox
            </a>
          </div>
        )}

        {callbackUri && (
          <div className="me-callback-box">
            <span className="me-helper">
              URL de callback OAuth2 (use no app do Melhor Envio):
            </span>
            <div className="me-callback-row">
              <code className="me-code">{callbackUri}</code>
              <button
                type="button"
                className="link-btn"
                onClick={() => void handleCopyUri(callbackUri)}
              >
                {copiedUri ? 'Copiado' : 'Copiar'}
              </button>
            </div>
            {typeof window !== 'undefined' &&
              callbackUri !== `${window.location.origin}/api/melhorenvio/callback` && (
                <span className="me-helper">
                  Atenção: o callback configurado aponta para outro domínio
                  diferente deste endereço ({window.location.origin}). Para
                  autorizar diretamente nesta prévia, configure{' '}
                  <code>MELHOR_ENVIO_REDIRECT_URI</code> ou autorize após
                  publicar em produção.
                </span>
              )}
          </div>
        )}

        <div className="me-callback-box">
          <div className="admin-detail-head">
            <span className="me-helper">
              Diagnóstico seguro da autenticação OAuth2 (não exibe segredos)
            </span>
            <button
              type="button"
              className="link-btn"
              disabled={diagnosing}
              onClick={() => void handleDiagnose()}
            >
              {diagnosing ? 'Verificando…' : 'Diagnosticar OAuth2'}
            </button>
          </div>
          {diagResult && (
            <div className="me-helper">
              <p>
                Ambiente: <strong>{diagResult.sandbox ? 'Sandbox' : 'Produção'}</strong> ({diagResult.baseUrl})
                {' · '}Origem do callback: <code>{diagResult.redirectUriSource}</code>
              </p>
              <p>
                Client ID:{' '}
                {diagResult.credentials.clientIdPresent
                  ? `presente (${diagResult.credentials.clientIdLength} caracteres, ${diagResult.credentials.clientIdIsNumeric ? 'numérico' : 'não numérico'}${diagResult.credentials.clientIdHadWhitespaceOrQuotes ? ', tinha espaços/aspas — corrigido' : ''})`
                  : 'ausente'}
                {' · '}Client Secret:{' '}
                {diagResult.credentials.clientSecretPresent
                  ? `presente (${diagResult.credentials.clientSecretLength} caracteres${diagResult.credentials.clientSecretHadWhitespaceOrQuotes ? ', tinha espaços/aspas — corrigido' : ''})`
                  : 'ausente'}
              </p>
              <p>
                Teste de autenticação:{' '}
                <strong>
                  {diagResult.probe.clientAuthStatus === 'valid'
                    ? 'Credenciais aceitas pelo Melhor Envio'
                    : diagResult.probe.clientAuthStatus === 'invalid_client'
                    ? 'Recusadas (invalid_client)'
                    : diagResult.probe.clientAuthStatus === 'basic_auth_required'
                    ? 'Requer Basic Auth'
                    : diagResult.probe.clientAuthStatus === 'missing_credentials'
                    ? 'Credenciais ausentes'
                    : 'Erro de rede'}
                </strong>
                {diagResult.probe.httpStatus ? ` (HTTP ${diagResult.probe.httpStatus})` : ''}
              </p>
              <p>{diagResult.probe.recommendation}</p>
            </div>
          )}
        </div>
      </div>

      {status && (!status.configured || !status.connected || !status.originConfigured) && (
        <div className="me-status-card" role="status">
          <strong className="me-helper">
            Passos pendentes para ativar cotações e etiquetas:
          </strong>
          <ul className="order-card-items">
            <li>
              {status.configured ? '✓' : '1.'} Credenciais MELHOR_ENVIO_CLIENT_ID / SECRET no servidor{' '}
              {status.configured ? '(ok)' : '(pendente)'}
            </li>
            <li>
              {status.connected ? '✓' : '2.'} Clicar em &ldquo;Conectar conta&rdquo; acima e autorizar o app no Melhor Envio{' '}
              {status.connected ? '(ok)' : '(pendente)'}
            </li>
            <li>
              {status.originConfigured ? '✓' : '3.'} Preencher e salvar os dados do remetente (CEP de origem) abaixo{' '}
              {status.originConfigured ? '(ok)' : '(pendente)'}
            </li>
          </ul>
        </div>
      )}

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

      {/* 1. Dados exclusivos do Remetente */}
      <form className="me-section" onSubmit={handleSaveSender}>
        <h3 className="me-section-title">1. Dados do remetente (uso interno)</h3>
        <p className="me-helper">
          Estes dados ficam protegidos exclusivamente no painel administrativo.
          O CEP de origem cadastrado aqui é usado automaticamente nas cotações
          feitas pelos clientes.
        </p>

        <div className="field-row">
          <input
            className="field-input"
            placeholder="Nome / Razão social"
            value={sender.name}
            onChange={(e) => setSender({ ...sender, name: e.target.value })}
            required
          />
          <input
            className="field-input tabular"
            placeholder="CPF ou CNPJ"
            value={sender.document}
            onChange={(e) => setSender({ ...sender, document: e.target.value })}
            required
          />
        </div>
        <div className="field-row">
          <input
            className="field-input"
            type="email"
            placeholder="E-mail da loja"
            value={sender.email}
            onChange={(e) => setSender({ ...sender, email: e.target.value })}
            required
          />
          <input
            className="field-input tabular"
            placeholder="Telefone (DDD+número)"
            value={sender.phone}
            onChange={(e) => setSender({ ...sender, phone: e.target.value })}
            required
          />
        </div>
        <div className="field-row">
          <input
            className="field-input tabular"
            placeholder="CEP de origem (8 dígitos)"
            maxLength={9}
            value={sender.postalCode}
            onChange={(e) => setSender({ ...sender, postalCode: e.target.value })}
            required
          />
          <input
            className="field-input"
            placeholder="Rua / Avenida"
            value={sender.address}
            onChange={(e) => setSender({ ...sender, address: e.target.value })}
            required
          />
        </div>
        <div className="field-row">
          <input
            className="field-input"
            placeholder="Número"
            value={sender.number}
            onChange={(e) => setSender({ ...sender, number: e.target.value })}
            required
          />
          <input
            className="field-input"
            placeholder="Complemento (opcional)"
            value={sender.complement}
            onChange={(e) => setSender({ ...sender, complement: e.target.value })}
          />
        </div>
        <div className="field-row">
          <input
            className="field-input"
            placeholder="Bairro"
            value={sender.district}
            onChange={(e) => setSender({ ...sender, district: e.target.value })}
            required
          />
          <input
            className="field-input"
            placeholder="Cidade"
            value={sender.city}
            onChange={(e) => setSender({ ...sender, city: e.target.value })}
            required
          />
        </div>
        <div className="field-group">
          <label htmlFor="adm-sender-uf" className="field-label">
            UF do remetente
          </label>
          <select
            id="adm-sender-uf"
            className="field-input"
            value={sender.stateAbbr}
            onChange={(e) => setSender({ ...sender, stateAbbr: e.target.value })}
            required
          >
            {BRAZIL_UFS.map((uf) => (
              <option key={uf} value={uf}>
                {uf}
              </option>
            ))}
          </select>
        </div>

        <button
          type="submit"
          className="btn btn-primary btn-full"
          disabled={savingSender}
        >
          {savingSender ? 'Salvando…' : 'Salvar dados do remetente'}
        </button>
      </form>

      {/* 1.5. Peso e medidas exatos por variação */}
      <AdminShippingSpecsSection
        authHeaders={authHeaders}
        onUpdated={onShippingPackagesUpdated}
      />

      {/* 2. Teste rápido de cotação */}
      <form className="me-section" onSubmit={handleQuickQuoteTest}>
        <h3 className="me-section-title">2. Testar cotação rápida</h3>
        <p className="me-helper">
          Testa a consulta real no Melhor Envio usando o CEP de origem salvo
          acima e o peso/medidas exatos da variação selecionada.
        </p>
        <div className="field-row">
          <select
            className="field-input"
            aria-label="Variação para teste de cotação"
            value={testQuoteProduct}
            onChange={(e) => setTestQuoteProduct(e.target.value)}
          >
            <option value="veludo:veludo-10">Veludo Preto · Kit 10 un</option>
            <option value="veludo:veludo-20">Veludo Preto · Kit 20 un</option>
            <option value="veludo:veludo-50">Veludo Preto · Kit 50 un</option>
            <option value="veludo:veludo-100">Veludo Preto · Kit 100 un</option>
            <option value="madeira:madeira-6">Madeira Natural · Kit 6 un</option>
            <option value="madeira:madeira-12">Madeira Natural · Kit 12 un</option>
            <option value="madeira:madeira-24">Madeira Natural · Kit 24 un</option>
            <option value="madeira:madeira-50">Madeira Natural · Kit 50 un</option>
            <option value="plastico:plastico-10">Plástico Preto · Kit 10 un</option>
            <option value="plastico:plastico-20">Plástico Preto · Kit 20 un</option>
            <option value="plastico:plastico-30">Plástico Preto · Kit 30 un</option>
            <option value="plastico:plastico-50">Plástico Preto · Kit 50 un</option>
            <option value="plastico:plastico-100">Plástico Preto · Kit 100 un</option>
          </select>
          <input
            type="number"
            min={1}
            max={50}
            className="field-input tabular"
            aria-label="Quantidade para teste"
            value={testQuoteQty}
            onChange={(e) => setTestQuoteQty(e.target.value)}
            placeholder="Qtd"
          />
        </div>
        <div className="field-row">
          <input
            type="text"
            className="field-input tabular"
            placeholder="CEP destino (00000-000)"
            maxLength={9}
            inputMode="numeric"
            value={testDestCep}
            onChange={(e) => setTestDestCep(e.target.value)}
            aria-label="CEP de destino para teste de cotação"
            required
          />
          <button
            type="submit"
            className="btn btn-ghost me-compact-btn"
            disabled={testingQuote}
          >
            {testingQuote ? 'Testando…' : 'Testar cotação'}
          </button>
        </div>
        {testQuoteMsg && (
          <p className="checkout-error" role="alert">
            {testQuoteMsg}
          </p>
        )}
        {testQuotes.length > 0 && (
          <div className="me-quotes-list">
            {testQuotes.map((q) => {
              const unavailable = Boolean(q.error) || q.price === null;
              return (
                <div key={`test-${q.id}-${q.name}`} className="me-quote-item">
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
                </div>
              );
            })}
          </div>
        )}
      </form>

      {/* 3. Geração de etiquetas a partir de pedidos reais */}
      <form className="me-section" onSubmit={handleAddToCart}>
        <div className="admin-detail-head">
          <h3 className="me-section-title">3. Gerar etiqueta de pedido real</h3>
          <button
            type="button"
            className="link-btn"
            disabled={loadingOrders}
            onClick={() => void loadOrders()}
          >
            {loadingOrders ? 'Atualizando…' : 'Atualizar pedidos'}
          </button>
        </div>
        <p className="me-helper">
          O remetente salvo acima é anexado automaticamente no servidor — nunca
          enviado pelo navegador do cliente.
        </p>

        {coraStatus && (
          <div className="me-status-card" role="status">
            <div className="me-status-row">
              <div>
                <strong className="me-helper">
                  Banco Cora (Pix dinâmico):{' '}
                  {coraStatus.configured
                    ? `configurada (${coraStatus.env === 'production' ? 'Produção' : 'Sandbox'})`
                    : `pendente (${coraStatus.env === 'production' ? 'Produção' : 'Sandbox'})`}
                </strong>
                <p className="me-helper">
                  {coraStatus.configured
                    ? `Webhook ativo em ${coraStatus.webhookPath}`
                    : `Variáveis pendentes no servidor: ${coraStatus.missing.join(', ')}`}
                </p>
              </div>
              <button
                type="button"
                className="link-btn"
                onClick={() => void loadCoraStatus()}
              >
                Atualizar
              </button>
            </div>
          </div>
        )}

        <div className="field-group">
          <label htmlFor="adm-me-order" className="field-label">
            Selecione o pedido
          </label>
          <select
            id="adm-me-order"
            className="field-input"
            value={selectedOrderCode}
            onChange={(e) => handleSelectOrder(e.target.value)}
          >
            <option value="">
              {orders.length === 0
                ? 'Nenhum pedido registrado ainda'
                : 'Escolha um pedido…'}
            </option>
            {orders.map((ord) => {
              const paidLabel =
                ord.status === 'paid' || ord.status === 'delivered'
                  ? 'PAGO'
                  : 'Aguardando pagamento';
              return (
                <option key={ord.code} value={ord.code}>
                  #{ord.code} · [{paidLabel}] · {ord.firstName} · {ord.city} ·{' '}
                  {formatBRL(ord.total)} · {formatDateBR(ord.createdAt)}
                </option>
              );
            })}
          </select>
        </div>

        {selectedOrder && (
          <>
            <div className="me-status-card">
              <div className="admin-detail-head">
                <strong className="me-helper">
                  Itens do pedido #{selectedOrder.code}
                </strong>
                <div className="admin-toolbar-actions">
                  <span
                    className={`status-tag${
                      selectedOrder.status === 'paid' || selectedOrder.status === 'delivered'
                        ? ' is-ok'
                        : ''
                    }`}
                  >
                    {selectedOrder.status === 'paid' || selectedOrder.status === 'delivered'
                      ? 'Pagamento confirmado'
                      : 'Aguardando pagamento'}
                  </span>
                  {selectedOrder.status !== 'paid' && selectedOrder.status !== 'delivered' && (
                    <>
                      <button
                        type="button"
                        className="link-btn"
                        disabled={syncingCora || payingStageCora}
                        onClick={() => void handleSyncCoraOrder()}
                      >
                        {syncingCora ? 'Consultando…' : 'Verificar na Cora'}
                      </button>
                      {coraStatus?.env === 'stage' && coraStatus?.configured && (
                        <button
                          type="button"
                          className="link-btn"
                          disabled={syncingCora || payingStageCora}
                          onClick={() => void handleStagePayCoraOrder()}
                        >
                          {payingStageCora ? 'Pagando (Stage)…' : 'Pagar no Stage'}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
              {(selectedOrder.paymentMethod || selectedOrder.coraInvoiceId) && (
                <p className="me-helper tabular">
                  <strong>Cobrança Cora:</strong>{' '}
                  {selectedOrder.paymentMethod === 'BANK_SLIP'
                    ? 'Boleto bancário'
                    : selectedOrder.paymentMethod === 'PIX'
                    ? 'Pix dinâmico'
                    : selectedOrder.paymentMethod || '—'}
                  {selectedOrder.coraInvoiceId ? (
                    <>
                      {' · ID: '}
                      <code>{selectedOrder.coraInvoiceId}</code>
                    </>
                  ) : null}
                </p>
              )}
              <ul className="order-card-items">
                {selectedOrder.items.map((it, idx) => (
                  <li key={`${selectedOrder.code}-${idx}`}>
                    {it.qty}x {it.productName} ({it.label}) — {formatBRL(it.price * it.qty)}
                  </li>
                ))}
              </ul>
              {selectedOrder.status !== 'paid' && selectedOrder.status !== 'delivered' && (
                <p className="me-helper">
                  Por segurança, a geração de etiquetas do Melhor Envio permanece
                  bloqueada até a confirmação bancária real do pagamento (Pix ou Boleto) pela Cora.
                </p>
              )}
            </div>

            <div className="me-grid-4">
              <div className="field-group">
                <label className="field-label" htmlFor="adm-me-w">Larg. (cm)</label>
                <input id="adm-me-w" type="number" min="1" step="0.1" className="field-input tabular" value={width} onChange={(e) => setWidth(e.target.value)} required />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="adm-me-h">Alt. (cm)</label>
                <input id="adm-me-h" type="number" min="1" step="0.1" className="field-input tabular" value={height} onChange={(e) => setHeight(e.target.value)} required />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="adm-me-l">Comp. (cm)</label>
                <input id="adm-me-l" type="number" min="1" step="0.1" className="field-input tabular" value={length} onChange={(e) => setLength(e.target.value)} required />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="adm-me-kg">Peso (kg)</label>
                <input id="adm-me-kg" type="number" min="0.05" step="0.05" className="field-input tabular" value={weight} onChange={(e) => setWeight(e.target.value)} required />
              </div>
            </div>

            <fieldset className="me-fieldset">
              <legend className="me-legend">Destinatário do pedido #{selectedOrder.code}</legend>
              <div className="field-row">
                <input className="field-input" placeholder="Nome completo" value={recipient.name} onChange={(e) => setRecipient({ ...recipient, name: e.target.value })} required />
                <input className="field-input tabular" placeholder="CPF ou CNPJ" value={recipient.document} onChange={(e) => setRecipient({ ...recipient, document: e.target.value })} required />
              </div>
              <div className="field-row">
                <input className="field-input" type="email" placeholder="E-mail" value={recipient.email} onChange={(e) => setRecipient({ ...recipient, email: e.target.value })} required />
                <input className="field-input tabular" placeholder="Telefone (DDD+número)" value={recipient.phone} onChange={(e) => setRecipient({ ...recipient, phone: e.target.value })} required />
              </div>
              <div className="field-row">
                <input className="field-input tabular" placeholder="CEP destino" maxLength={9} value={recipient.postalCode} onChange={(e) => setRecipient({ ...recipient, postalCode: e.target.value })} required />
                <input className="field-input" placeholder="Rua / Avenida" value={recipient.address} onChange={(e) => setRecipient({ ...recipient, address: e.target.value })} required />
              </div>
              <div className="field-row">
                <input className="field-input" placeholder="Número" value={recipient.number} onChange={(e) => setRecipient({ ...recipient, number: e.target.value })} required />
                <input className="field-input" placeholder="Complemento" value={recipient.complement} onChange={(e) => setRecipient({ ...recipient, complement: e.target.value })} />
              </div>
              <div className="field-row">
                <input className="field-input" placeholder="Bairro" value={recipient.district} onChange={(e) => setRecipient({ ...recipient, district: e.target.value })} required />
                <input className="field-input" placeholder="Cidade" value={recipient.city} onChange={(e) => setRecipient({ ...recipient, city: e.target.value })} required />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="adm-rec-uf">UF</label>
                <select id="adm-rec-uf" className="field-input" value={recipient.stateAbbr} onChange={(e) => setRecipient({ ...recipient, stateAbbr: e.target.value })} required>
                  {BRAZIL_UFS.map((uf) => (
                    <option key={uf} value={uf}>{uf}</option>
                  ))}
                </select>
              </div>
            </fieldset>

            <button
              type="button"
              className="btn btn-ghost btn-full"
              disabled={!status?.connected || !status?.originConfigured || calculating}
              onClick={() => void handleCalculateForOrder()}
            >
              {calculating ? 'Cotando…' : 'Cotar frete usando CEP de origem salvo'}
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

            <button
              type="submit"
              className="btn btn-primary btn-full"
              disabled={
                !status?.connected ||
                !status?.originConfigured ||
                !selectedServiceId ||
                workingStep !== null ||
                (selectedOrder.status !== 'paid' && selectedOrder.status !== 'delivered')
              }
            >
              {workingStep === 'cart'
                ? 'Enviando ao carrinho…'
                : selectedOrder.status !== 'paid' && selectedOrder.status !== 'delivered'
                ? 'Etiqueta bloqueada (aguardando pagamento na Cora)'
                : 'A. Enviar pedido ao carrinho do Melhor Envio'}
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
                  disabled={checkedOut || workingStep !== null}
                  onClick={() => void handleCheckout()}
                >
                  {checkedOut
                    ? 'B. Frete comprado'
                    : workingStep === 'checkout'
                    ? 'Processando checkout…'
                    : 'B. Comprar frete (Checkout)'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-full"
                  disabled={!checkedOut || labelGenerated || workingStep !== null}
                  onClick={() => void handleGenerateLabel()}
                >
                  {labelGenerated
                    ? 'C. Etiqueta gerada'
                    : workingStep === 'generate'
                    ? 'Gerando etiqueta…'
                    : 'C. Gerar etiqueta'}
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-full"
                  disabled={!labelGenerated || workingStep !== null}
                  onClick={() => void handleGetPrintLink()}
                >
                  {workingStep === 'print'
                    ? 'Obtendo PDF…'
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
                {confirmCancelId === cartOrderId ? (
                  <div className="admin-toolbar-actions">
                    <span className="me-helper">Confirmar cancelamento?</span>
                    <button
                      type="button"
                      className="btn btn-danger me-compact-btn"
                      disabled={cancellingId === cartOrderId}
                      onClick={() => void handleCancelShipment(cartOrderId)}
                    >
                      {cancellingId === cartOrderId ? 'Cancelando…' : 'Sim, cancelar'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost me-compact-btn"
                      onClick={() => setConfirmCancelId(null)}
                    >
                      Voltar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-ghost btn-full"
                    disabled={workingStep !== null || cancellingId !== null}
                    onClick={() => setConfirmCancelId(cartOrderId)}
                  >
                    E. Cancelar etiqueta
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </form>

      {/* 4. Histórico de envios e etiquetas (exclusivo admin) */}
      <div className="me-section">
        <div className="admin-detail-head">
          <h3 className="me-section-title">4. Histórico de envios e etiquetas</h3>
          <button
            type="button"
            className="link-btn"
            disabled={loadingShipments}
            onClick={() => void loadShipments()}
          >
            {loadingShipments ? 'Atualizando…' : 'Atualizar histórico'}
          </button>
        </div>
        {shipments.length === 0 ? (
          <p className="me-helper">
            Nenhum envio ou etiqueta foi criado ainda pelo painel administrativo.
          </p>
        ) : (
          <div className="orders-list">
            {shipments.map((sh) => {
              const isCancelled = sh.status === 'cancelled';
              return (
                <div key={sh.id} className="order-card">
                  <div className="order-card-head">
                    <div>
                      <div className="order-card-code">
                        {sh.orderCode ? `Pedido #${sh.orderCode}` : 'Envio'}
                        {sh.protocol ? ` · ${sh.protocol}` : ''}
                      </div>
                      <div className="order-card-date">
                        {formatDateBR(sh.createdAt)} · ID: {sh.id}
                      </div>
                    </div>
                    <span className={`status-tag${sh.status === 'generated' ? ' is-ok' : ''}`}>
                      {isCancelled
                        ? 'Cancelada'
                        : sh.status === 'generated'
                        ? 'Etiqueta gerada'
                        : sh.status === 'paid'
                        ? 'Comprada'
                        : 'No carrinho'}
                    </span>
                  </div>
                  <div className="admin-toolbar-actions">
                    {sh.printUrl && !isCancelled ? (
                      <a
                        href={sh.printUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-primary me-compact-btn"
                      >
                        Abrir PDF
                      </a>
                    ) : !isCancelled && sh.status === 'generated' ? (
                      <button
                        type="button"
                        className="btn btn-ghost me-compact-btn"
                        disabled={workingStep !== null}
                        onClick={() => void handleGetPrintLink(sh.id)}
                      >
                        Obter PDF
                      </button>
                    ) : null}
                    {!isCancelled &&
                      (confirmCancelId === sh.id ? (
                        <>
                          <button
                            type="button"
                            className="btn btn-danger me-compact-btn"
                            disabled={cancellingId === sh.id}
                            onClick={() => void handleCancelShipment(sh.id)}
                          >
                            {cancellingId === sh.id ? 'Cancelando…' : 'Confirmar'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost me-compact-btn"
                            onClick={() => setConfirmCancelId(null)}
                          >
                            Voltar
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="link-btn is-danger"
                          disabled={cancellingId !== null}
                          onClick={() => setConfirmCancelId(sh.id)}
                        >
                          Cancelar
                        </button>
                      ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
