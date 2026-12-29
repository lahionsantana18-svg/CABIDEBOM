import { useCallback, useEffect, useState } from 'react';

export interface AdminCancellationRow {
  orderCode: string;
  firstName: string;
  city: string;
  total: number;
  orderStatus: string;
  deliveryStatus: string;
  shipped: boolean;
  shippedAt: string | null;
  shippedByLabel: boolean;
  paymentMethod: string | null;
  coraInvoiceId: string | null;
  createdAt: string;
  cancellation: {
    status: 'cancelled' | 'refund_pending' | 'resolved';
    requestedAt: string;
    resolvedAt: string | null;
    reason: string;
    contactType: 'email' | 'phone';
    wasPaid: boolean;
    needsManualRefund: boolean;
    needsAdminAttention: boolean;
    coraCancelled: boolean;
    coraCancelError: string | null;
  } | null;
}

interface AdminCancellationsTabProps {
  authHeaders: () => Record<string, string>;
  onPendingCountChange?: (count: number) => void;
}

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

export default function AdminCancellationsTab({
  authHeaders,
  onPendingCountChange,
}: AdminCancellationsTabProps) {
  const [orders, setOrders] = useState<AdminCancellationRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/admin/cancellations', {
        credentials: 'include',
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(
          data?.error || 'Não foi possível carregar os cancelamentos e pedidos.'
        );
        return;
      }
      const list = Array.isArray(data?.orders)
        ? (data.orders as AdminCancellationRow[])
        : [];
      setOrders(list);
      onPendingCountChange?.(Number(data?.pendingAttentionCount || 0));
    } catch {
      setErrorMsg('Erro de conexão ao consultar cancelamentos.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders, onPendingCountChange]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleToggleShipped = async (orderCode: string, nextShipped: boolean) => {
    setBusyCode(orderCode);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch(
        `/api/admin/orders/${encodeURIComponent(orderCode)}/shipped`,
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders(),
          },
          body: JSON.stringify({ shipped: nextShipped }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(
          data?.error || 'Não foi possível atualizar o status de envio.'
        );
        return;
      }
      setSuccessMsg(
        nextShipped
          ? `Pedido #${orderCode} marcado como enviado. O cancelamento pelo site agora está bloqueado.`
          : `Status de envio manual removido do pedido #${orderCode}.`
      );
      await loadData();
    } catch {
      setErrorMsg('Erro de conexão ao atualizar envio.');
    } finally {
      setBusyCode(null);
    }
  };

  const handleResolveCancellation = async (orderCode: string) => {
    setBusyCode(orderCode);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch(
        `/api/admin/cancellations/${encodeURIComponent(orderCode)}/resolve`,
        {
          method: 'POST',
          credentials: 'include',
          headers: authHeaders(),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(
          data?.error || 'Não foi possível finalizar este cancelamento.'
        );
        return;
      }
      setSuccessMsg(
        `Pedido #${orderCode} marcado como cancelado e resolvido.`
      );
      await loadData();
    } catch {
      setErrorMsg('Erro de conexão ao finalizar cancelamento.');
    } finally {
      setBusyCode(null);
    }
  };

  const cancellationRows = orders.filter(
    (o) => o.cancellation !== null || o.orderStatus === 'cancelled'
  );
  const activeOrders = orders.filter(
    (o) => o.cancellation === null && o.orderStatus !== 'cancelled'
  );
  const attentionCount = cancellationRows.filter(
    (o) => o.cancellation?.needsAdminAttention || o.cancellation?.needsManualRefund
  ).length;

  return (
    <div className="admin-summary-wrap">
      <div className="admin-detail-head">
        <div>
          <h3 className="me-section-title">Cancelamentos e envios</h3>
          <p className="me-helper">
            Acompanhe pedidos cancelados, solicitações que precisam de reembolso
            manual e marque pedidos como enviados para bloquear cancelamento pelo site.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-ghost me-compact-btn"
          disabled={loading}
          onClick={() => void loadData()}
        >
          {loading ? 'Atualizando...' : 'Atualizar'}
        </button>
      </div>

      {attentionCount > 0 && (
        <div className="cancel-admin-alert" role="alert">
          <strong>
            {attentionCount === 1
              ? '1 pedido precisa de atenção manual'
              : `${attentionCount} pedidos precisam de atenção manual`}
          </strong>{' '}
          (reembolso de Pix pago ou encerramento manual da cobrança na Cora).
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

      <div className="me-section">
        <h4 className="me-section-title">
          Cancelados e solicitações ({cancellationRows.length})
        </h4>
        {cancellationRows.length === 0 ? (
          <p className="me-helper">Nenhum cancelamento registrado ainda.</p>
        ) : (
          <div className="orders-list">
            {cancellationRows.map((ord) => {
              const c = ord.cancellation;
              const isRefundPending = c?.status === 'refund_pending';
              const isCoraAlert = Boolean(c && !c.coraCancelled && c.coraCancelError && c.status !== 'resolved');
              return (
                <article key={`cancel-${ord.orderCode}`} className="order-card">
                  <div className="order-card-head">
                    <div>
                      <div className="order-card-code tabular">
                        #{ord.orderCode} · {ord.firstName} · {ord.city}
                      </div>
                      <div className="order-card-date tabular">
                        {formatBRL(ord.total)} · Solicitado em{' '}
                        {formatDateTimeBR(c?.requestedAt || ord.createdAt)}
                      </div>
                    </div>
                    <span
                      className={`status-tag${
                        isRefundPending || isCoraAlert ? ' is-warn' : ''
                      }`}
                    >
                      {isRefundPending
                        ? 'Reembolso manual pendente'
                        : isCoraAlert
                        ? 'Verificar cobrança Cora'
                        : 'Cancelado'}
                    </span>
                  </div>

                  {c?.reason && (
                    <p className="me-helper">
                      <strong>Motivo informado:</strong> {c.reason}
                    </p>
                  )}

                  <p className="me-helper">
                    {c?.wasPaid
                      ? 'O pagamento já estava confirmado — nenhum reembolso automático foi feito. Resolva diretamente com o cliente.'
                      : c?.coraCancelled
                      ? 'Cobrança não paga encerrada automaticamente na Cora.'
                      : c?.coraCancelError
                      ? `Cobrança não pôde ser encerrada na Cora (${c.coraCancelError}). Confira no app da Cora.`
                      : 'Pedido marcado como cancelado.'}
                    {ord.coraInvoiceId ? ` · ID Cora: ${ord.coraInvoiceId}` : ''}
                  </p>

                  {(isRefundPending || isCoraAlert) && (
                    <div className="admin-toolbar-actions">
                      <button
                        type="button"
                        className="btn btn-primary me-compact-btn"
                        disabled={busyCode === ord.orderCode}
                        onClick={() => void handleResolveCancellation(ord.orderCode)}
                      >
                        {busyCode === ord.orderCode
                          ? 'Atualizando...'
                          : isRefundPending
                          ? 'Marcar reembolso concluído e cancelar'
                          : 'Marcar como verificado'}
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>

      <div className="me-section">
        <h4 className="me-section-title">
          Pedidos ativos — controle de envio ({activeOrders.length})
        </h4>
        {activeOrders.length === 0 ? (
          <p className="me-helper">Nenhum pedido ativo no momento.</p>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Pedido</th>
                  <th>Status pagamento</th>
                  <th>Envio</th>
                  <th aria-label="Ações" />
                </tr>
              </thead>
              <tbody>
                {activeOrders.map((ord) => (
                  <tr key={ord.orderCode}>
                    <td>
                      <strong className="tabular">#{ord.orderCode}</strong>
                      <div className="me-helper">
                        {ord.firstName} · {ord.city} · {formatBRL(ord.total)}
                      </div>
                    </td>
                    <td>
                      <span
                        className={`status-tag${
                          ord.orderStatus === 'paid' || ord.orderStatus === 'delivered'
                            ? ' is-ok'
                            : ''
                        }`}
                      >
                        {ord.orderStatus === 'delivered'
                          ? 'Entregue'
                          : ord.orderStatus === 'paid'
                          ? 'Pago'
                          : 'Aguardando'}
                      </span>
                    </td>
                    <td>
                      <span className={`status-tag${ord.shipped ? ' is-ok' : ''}`}>
                        {ord.shipped
                          ? ord.shippedByLabel
                            ? 'Enviado (etiqueta)'
                            : 'Enviado'
                          : 'Não enviado'}
                      </span>
                    </td>
                    <td>
                      {!ord.shippedByLabel && ord.orderStatus !== 'delivered' && (
                        <button
                          type="button"
                          className="btn btn-ghost me-compact-btn"
                          disabled={busyCode === ord.orderCode}
                          onClick={() =>
                            void handleToggleShipped(ord.orderCode, !ord.shipped)
                          }
                        >
                          {busyCode === ord.orderCode
                            ? 'Salvando...'
                            : ord.shipped
                            ? 'Desmarcar envio'
                            : 'Marcar como enviado'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
