import { useCallback, useEffect, useState } from 'react';

type UnifiedOrderStatus =
  | 'awaiting_payment'
  | 'paid'
  | 'preparing'
  | 'shipped'
  | 'delivered'
  | 'cancelled';

type MeCartStatus = 'not_sent' | 'cart' | 'generated' | 'cancelled' | 'error';

interface ShippingServiceOption {
  id: number;
  name: string;
  company: string;
  price: number | string | null;
  deliveryTime: number | null;
}

interface SavedShippingSelection {
  serviceId?: number;
  company?: string;
  name?: string;
  price?: number | null;
  realShipping?: number | null;
  shippingFee?: number | null;
  absorbedShipping?: number | null;
  plasticoRealShare?: number | null;
  isMixed?: boolean;
  isSp?: boolean;
  ruleLabel?: string | null;
  deliveryTime?: number | null;
}

interface AdminOrderItemSummary {
  productName: string;
  label: string;
  qty: number;
  color: 'rosa' | 'branco' | null;
}

interface AdminOrderTrackingRow {
  orderCode: string;
  firstName: string;
  city: string;
  total: number;
  status: UnifiedOrderStatus;
  statusLabel: string;
  dbStatus: string;
  shippedByLabel: boolean;
  paymentMethod: string | null;
  createdAt: string;
  trackingCode: string;
  trackingUrl: string;
  needsManualRefund: boolean;
  cancellationStatus: string | null;
  itemCount: number;
  items?: AdminOrderItemSummary[];
  selectedShipping: SavedShippingSelection | null;
  meCartStatus: MeCartStatus;
  meCartLabel: string;
  meCartError: string | null;
  meShipmentId: string | null;
  meProtocol: string | null;
}

interface AdminOrdersTabProps {
  authHeaders: () => Record<string, string>;
}

const STATUS_OPTIONS: { value: UnifiedOrderStatus; label: string }[] = [
  { value: 'awaiting_payment', label: 'Aguardando pagamento' },
  { value: 'paid', label: 'Pago' },
  { value: 'preparing', label: 'Em separação' },
  { value: 'shipped', label: 'Enviado' },
  { value: 'delivered', label: 'Entregue' },
  { value: 'cancelled', label: 'Cancelado' },
];

const formatBRL = (value: number | string | null | undefined) =>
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

const getStatusBadgeClass = (status: UnifiedOrderStatus) => {
  if (status === 'paid' || status === 'shipped' || status === 'delivered') {
    return 'status-tag is-ok';
  }
  if (status === 'preparing' || status === 'awaiting_payment') {
    return 'status-tag is-warn';
  }
  return 'status-tag';
};

const getMeCartBadgeClass = (status: MeCartStatus) => {
  if (status === 'cart' || status === 'generated') return 'status-tag is-ok';
  if (status === 'error') return 'status-tag is-warn';
  return 'status-tag';
};

export default function AdminOrdersTab({ authHeaders }: AdminOrdersTabProps) {
  const [orders, setOrders] = useState<AdminOrderTrackingRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [savingCode, setSavingCode] = useState<string | null>(null);
  const [sendingMeCode, setSendingMeCode] = useState<string | null>(null);
  const [loadingQuotesCode, setLoadingQuotesCode] = useState<string | null>(null);
  const [quotesByOrder, setQuotesByOrder] = useState<Record<string, ShippingServiceOption[]>>({});
  const [chosenServiceByOrder, setChosenServiceByOrder] = useState<Record<string, number>>({});
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [drafts, setDrafts] = useState<
    Record<string, { status: UnifiedOrderStatus; trackingCode: string; trackingUrl: string }>
  >({});

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/admin/orders-tracking', {
        credentials: 'include',
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível carregar os pedidos.');
        return;
      }
      const list = Array.isArray(data?.orders)
        ? (data.orders as AdminOrderTrackingRow[])
        : [];
      setOrders(list);
      const nextDrafts: Record<
        string,
        { status: UnifiedOrderStatus; trackingCode: string; trackingUrl: string }
      > = {};
      for (const row of list) {
        nextDrafts[row.orderCode] = {
          status: row.status,
          trackingCode: row.trackingCode || '',
          trackingUrl: row.trackingUrl || '',
        };
      }
      setDrafts(nextDrafts);
    } catch {
      setErrorMsg('Erro de conexão ao carregar pedidos.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const updateDraft = (
    orderCode: string,
    patch: Partial<{ status: UnifiedOrderStatus; trackingCode: string; trackingUrl: string }>
  ) => {
    setDrafts((prev) => ({
      ...prev,
      [orderCode]: {
        status: prev[orderCode]?.status || 'awaiting_payment',
        trackingCode: prev[orderCode]?.trackingCode || '',
        trackingUrl: prev[orderCode]?.trackingUrl || '',
        ...patch,
      },
    }));
  };

  const handleSave = async (orderCode: string) => {
    const draft = drafts[orderCode];
    if (!draft) return;
    setSavingCode(orderCode);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch(
        `/api/admin/orders/${encodeURIComponent(orderCode)}/fulfillment`,
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders(),
          },
          body: JSON.stringify({
            status: draft.status,
            trackingCode: draft.trackingCode.trim(),
            trackingUrl: draft.trackingUrl.trim(),
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível atualizar o pedido.');
        return;
      }
      setSuccessMsg(
        `Pedido #${orderCode} atualizado para "${data.statusLabel || draft.status}".`
      );
      await loadOrders();
    } catch {
      setErrorMsg('Erro de conexão ao salvar o status do pedido.');
    } finally {
      setSavingCode(null);
    }
  };

  const handleLoadQuotes = async (orderCode: string) => {
    setLoadingQuotesCode(orderCode);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch(
        `/api/admin/orders/${encodeURIComponent(orderCode)}/melhorenvio-quotes`,
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders(),
          },
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(
          data?.error || 'Não foi possível carregar as opções de frete do Melhor Envio.'
        );
        return;
      }
      const quotes = Array.isArray(data?.quotes)
        ? (data.quotes as ShippingServiceOption[])
        : [];
      setQuotesByOrder((prev) => ({ ...prev, [orderCode]: quotes }));
      if (quotes.length > 0) {
        setChosenServiceByOrder((prev) => ({
          ...prev,
          [orderCode]: prev[orderCode] || quotes[0].id,
        }));
      } else {
        setErrorMsg(`Nenhuma opção de frete retornada para o pedido #${orderCode}.`);
      }
    } catch {
      setErrorMsg('Erro de conexão ao consultar fretes no Melhor Envio.');
    } finally {
      setLoadingQuotesCode(null);
    }
  };

  const handleSendToMelhorEnvio = async (ord: AdminOrderTrackingRow) => {
    const orderCode = ord.orderCode;
    const orderQuotes = quotesByOrder[orderCode] || [];
    const chosenId = chosenServiceByOrder[orderCode];
    const chosenQuote = orderQuotes.find((q) => q.id === chosenId) || null;

    setSendingMeCode(orderCode);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const bodyPayload = chosenQuote
        ? {
            serviceId: chosenQuote.id,
            company: chosenQuote.company,
            name: chosenQuote.name,
            price: Number(chosenQuote.price) || null,
            deliveryTime: chosenQuote.deliveryTime,
          }
        : ord.selectedShipping?.serviceId
        ? { serviceId: ord.selectedShipping.serviceId }
        : {};

      const res = await fetch(
        `/api/admin/orders/${encodeURIComponent(orderCode)}/send-melhorenvio`,
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders(),
          },
          body: JSON.stringify(bodyPayload),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(
          data?.error || 'Não foi possível enviar o pedido para o Melhor Envio.'
        );
        await loadOrders();
        return;
      }
      setSuccessMsg(
        data?.message ||
          `Pedido #${orderCode} enviado para o carrinho do Melhor Envio! Nenhuma etiqueta foi comprada.`
      );
      await loadOrders();
    } catch {
      setErrorMsg('Erro de conexão ao enviar pedido para o Melhor Envio.');
    } finally {
      setSendingMeCode(null);
    }
  };

  return (
    <div className="admin-summary-wrap">
      <div className="admin-detail-head">
        <div>
          <h3 className="me-section-title">Pedidos e rastreio</h3>
          <p className="me-helper">
            Pedidos pagos são enviados automaticamente para o{' '}
            <strong>carrinho do Melhor Envio</strong> (sem comprar etiqueta). Você
            também pode enviar manualmente abaixo, e o status/rastreio aparece em{' '}
            <strong>Meus pedidos</strong>.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-ghost me-compact-btn"
          disabled={loading}
          onClick={() => void loadOrders()}
        >
          {loading ? 'Atualizando...' : 'Atualizar'}
        </button>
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

      {orders.length === 0 ? (
        <p className="me-helper">Nenhum pedido encontrado ainda.</p>
      ) : (
        <div className="orders-list">
          {orders.map((ord) => {
            const draft = drafts[ord.orderCode] || {
              status: ord.status,
              trackingCode: ord.trackingCode || '',
              trackingUrl: ord.trackingUrl || '',
            };
            const changed =
              draft.status !== ord.status ||
              draft.trackingCode.trim() !== (ord.trackingCode || '').trim() ||
              draft.trackingUrl.trim() !== (ord.trackingUrl || '').trim();
            const isPaidOrDelivered =
              ord.dbStatus === 'paid' || ord.dbStatus === 'delivered';
            const canSendToMe =
              isPaidOrDelivered &&
              ord.status !== 'cancelled' &&
              ord.meCartStatus !== 'cart' &&
              ord.meCartStatus !== 'generated';
            const orderQuotes = quotesByOrder[ord.orderCode] || [];
            const needsServiceChoice =
              canSendToMe && !ord.selectedShipping?.serviceId;

            return (
              <article key={ord.orderCode} className="order-card admin-order-edit-card">
                <div className="order-card-head">
                  <div>
                    <div className="order-card-code tabular">
                      #{ord.orderCode} · {ord.firstName} · {ord.city}
                    </div>
                    <div className="order-card-date tabular">
                      {formatDateTimeBR(ord.createdAt)} · {ord.itemCount}{' '}
                      {ord.itemCount === 1 ? 'item' : 'itens'} · {formatBRL(ord.total)}
                    </div>
                  </div>
                  <span className={getStatusBadgeClass(ord.status)}>
                    {ord.statusLabel}
                  </span>
                </div>

                {Array.isArray(ord.items) && ord.items.length > 0 && (
                  <ul className="admin-order-items-list" aria-label="Itens do pedido">
                    {ord.items.map((it, idx) => (
                      <li key={`${ord.orderCode}-it-${idx}`} className="admin-order-item-row">
                        <span className="tabular admin-order-item-qty">{it.qty}×</span>
                        <span className="admin-order-item-text">
                          <strong>{it.productName}</strong>
                          {it.label ? ` · ${it.label}` : ''}
                        </span>
                        {it.color && (
                          <span className="admin-order-color-badge">
                            <span
                              className="admin-color-dot"
                              style={{
                                background: it.color === 'rosa' ? '#ff8fbe' : '#f4f6fa',
                              }}
                              aria-hidden="true"
                            />
                            {it.color === 'rosa' ? 'Rosa' : 'Branco'}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}

                {ord.needsManualRefund && (
                  <p className="cancel-admin-alert">
                    Atenção: cliente solicitou cancelamento de pedido pago (reembolso manual).
                  </p>
                )}

                {ord.selectedShipping &&
                  (ord.selectedShipping.realShipping != null ||
                    ord.selectedShipping.shippingFee != null ||
                    ord.selectedShipping.price != null) && (() => {
                    const realVal = Number(
                      ord.selectedShipping.realShipping ?? ord.selectedShipping.price ?? 0
                    );
                    const paidVal = Number(
                      ord.selectedShipping.shippingFee ??
                        (ord.selectedShipping.ruleLabel === 'Frete grátis para todo o Brasil'
                          ? 0
                          : realVal)
                    );
                    const absorbedVal = Number(
                      ord.selectedShipping.absorbedShipping ??
                        Math.max(0, realVal - paidVal)
                    );
                    const hasRealDiscount = realVal > paidVal + 0.004;
                    return (
                      <div className="admin-shipping-cost-grid" aria-label="Resumo de custo de frete">
                        <div className="admin-shipping-cost-item">
                          <span className="admin-shipping-cost-label">Frete real (Melhor Envio)</span>
                          <strong className="tabular">{formatBRL(realVal)}</strong>
                        </div>
                        <div className="admin-shipping-cost-item">
                          <span className="admin-shipping-cost-label">Pago pelo cliente</span>
                          <span className="tabular admin-shipping-paid-val">
                            {paidVal === 0 ? (
                              <strong className="bag-quote-free">Frete grátis</strong>
                            ) : (
                              <strong>{formatBRL(paidVal)}</strong>
                            )}
                            {hasRealDiscount && (
                              <span className="bag-quote-old-price">
                                (era {formatBRL(realVal)})
                              </span>
                            )}
                          </span>
                        </div>
                        <div className="admin-shipping-cost-item">
                          <span className="admin-shipping-cost-label">Absorvido pela loja</span>
                          <strong className="tabular">{formatBRL(absorbedVal)}</strong>
                        </div>
                        {ord.selectedShipping.ruleLabel && (
                          <p className="me-helper admin-shipping-cost-note">
                            Regra aplicada: {ord.selectedShipping.ruleLabel}
                          </p>
                        )}
                      </div>
                    );
                  })()}

                {isPaidOrDelivered && ord.status !== 'cancelled' && (
                  <div className="admin-order-me-box">
                    <div className="admin-order-me-head">
                      <span className="me-helper">
                        <strong>Melhor Envio:</strong>
                        {ord.selectedShipping?.serviceId
                          ? ` ${ord.selectedShipping.company || ''} ${ord.selectedShipping.name || ''}${
                              ord.selectedShipping.price !== null
                                ? ` · ${formatBRL(ord.selectedShipping.price)}`
                                : ''
                            }${
                              ord.selectedShipping.deliveryTime
                                ? ` (${ord.selectedShipping.deliveryTime} dias úteis)`
                                : ''
                            }`
                          : ' serviço de frete ainda não salvo'}
                      </span>
                      <span className={getMeCartBadgeClass(ord.meCartStatus)}>
                        {ord.meCartLabel}
                      </span>
                    </div>

                    {ord.meProtocol && (
                      <p className="me-helper tabular">
                        Protocolo no Melhor Envio: <strong>{ord.meProtocol}</strong>
                      </p>
                    )}

                    {ord.meCartStatus === 'error' && ord.meCartError && (
                      <p className="checkout-error" role="alert">
                        Erro ao enviar para o Melhor Envio: {ord.meCartError}
                      </p>
                    )}

                    {canSendToMe && (
                      <div className="admin-order-me-actions">
                        {needsServiceChoice && orderQuotes.length > 0 && (
                          <select
                            className="field-input"
                            aria-label={`Escolher frete para o pedido #${ord.orderCode}`}
                            value={chosenServiceByOrder[ord.orderCode] || ''}
                            onChange={(e) =>
                              setChosenServiceByOrder((prev) => ({
                                ...prev,
                                [ord.orderCode]: Number(e.target.value),
                              }))
                            }
                          >
                            {orderQuotes.map((q) => (
                              <option key={q.id} value={q.id}>
                                {q.company} {q.name} — {formatBRL(q.price)}
                                {q.deliveryTime ? ` (${q.deliveryTime} dias úteis)` : ''}
                              </option>
                            ))}
                          </select>
                        )}

                        <div className="admin-toolbar-actions">
                          {needsServiceChoice && (
                            <button
                              type="button"
                              className="btn btn-ghost me-compact-btn"
                              disabled={loadingQuotesCode === ord.orderCode}
                              onClick={() => void handleLoadQuotes(ord.orderCode)}
                            >
                              {loadingQuotesCode === ord.orderCode
                                ? 'Buscando fretes...'
                                : orderQuotes.length > 0
                                ? 'Atualizar opções de frete'
                                : 'Carregar opções de frete'}
                            </button>
                          )}

                          <button
                            type="button"
                            className="btn btn-primary me-compact-btn"
                            disabled={
                              sendingMeCode === ord.orderCode ||
                              (needsServiceChoice && !chosenServiceByOrder[ord.orderCode])
                            }
                            onClick={() => void handleSendToMelhorEnvio(ord)}
                          >
                            {sendingMeCode === ord.orderCode
                              ? 'Enviando...'
                              : 'Enviar para o Melhor Envio'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="admin-order-controls">
                  <div className="field-group">
                    <label
                      className="field-label"
                      htmlFor={`order-status-${ord.orderCode}`}
                    >
                      Status do pedido
                    </label>
                    <select
                      id={`order-status-${ord.orderCode}`}
                      className="field-input"
                      value={draft.status}
                      onChange={(e) =>
                        updateDraft(ord.orderCode, {
                          status: e.target.value as UnifiedOrderStatus,
                        })
                      }
                    >
                      {STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="field-group">
                    <label
                      className="field-label"
                      htmlFor={`order-track-code-${ord.orderCode}`}
                    >
                      Código de rastreio (opcional)
                    </label>
                    <input
                      id={`order-track-code-${ord.orderCode}`}
                      type="text"
                      className="field-input tabular"
                      placeholder="Ex.: AA123456789BR"
                      maxLength={80}
                      value={draft.trackingCode}
                      onChange={(e) =>
                        updateDraft(ord.orderCode, { trackingCode: e.target.value })
                      }
                    />
                  </div>

                  <div className="field-group">
                    <label
                      className="field-label"
                      htmlFor={`order-track-url-${ord.orderCode}`}
                    >
                      Link de rastreio (opcional, https://)
                    </label>
                    <input
                      id={`order-track-url-${ord.orderCode}`}
                      type="url"
                      className="field-input"
                      placeholder="https://www.melhorrastreio.com.br/..."
                      maxLength={500}
                      value={draft.trackingUrl}
                      onChange={(e) =>
                        updateDraft(ord.orderCode, { trackingUrl: e.target.value })
                      }
                    />
                  </div>
                </div>

                <div className="admin-toolbar-actions">
                  <button
                    type="button"
                    className="btn btn-primary me-compact-btn"
                    disabled={savingCode === ord.orderCode || !changed}
                    onClick={() => void handleSave(ord.orderCode)}
                  >
                    {savingCode === ord.orderCode ? 'Salvando...' : 'Salvar status'}
                  </button>
                  {ord.shippedByLabel && (
                    <span className="me-helper">
                      Etiqueta emitida no Melhor Envio
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
