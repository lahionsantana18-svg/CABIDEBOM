import { useCallback, useEffect, useState } from 'react';

type UnifiedOrderStatus =
  | 'awaiting_payment'
  | 'paid'
  | 'preparing'
  | 'shipped'
  | 'delivered'
  | 'cancelled';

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

const getStatusBadgeClass = (status: UnifiedOrderStatus) => {
  if (status === 'paid' || status === 'shipped' || status === 'delivered') {
    return 'status-tag is-ok';
  }
  if (status === 'preparing' || status === 'awaiting_payment') {
    return 'status-tag is-warn';
  }
  return 'status-tag';
};

export default function AdminOrdersTab({ authHeaders }: AdminOrdersTabProps) {
  const [orders, setOrders] = useState<AdminOrderTrackingRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [savingCode, setSavingCode] = useState<string | null>(null);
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

  return (
    <div className="admin-summary-wrap">
      <div className="admin-detail-head">
        <div>
          <h3 className="me-section-title">Pedidos e rastreio</h3>
          <p className="me-helper">
            O status escolhido aqui e o código/link de rastreio aparecem na hora
            para o cliente em <strong>Meus pedidos</strong>.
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

                {ord.needsManualRefund && (
                  <p className="cancel-admin-alert">
                    Atenção: cliente solicitou cancelamento de pedido pago (reembolso manual).
                  </p>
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
