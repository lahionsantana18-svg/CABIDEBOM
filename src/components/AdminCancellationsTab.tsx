import { useCallback, useEffect, useState } from 'react';

export interface RefundHistoryEntry {
  orderCode: string;
  amount: number;
  status: 'refund_pending' | 'refunded';
  requestedAt: string;
  paidAt: string | null;
  refundedAt: string | null;
  coraInvoiceId: string | null;
  pixKeyType?: 'cpf' | 'email' | 'phone' | 'evp' | null;
  pixKeyMasked?: string | null;
  riskFlags: string[];
  note: string;
}

export interface RefundPixInfo {
  type: 'cpf' | 'email' | 'phone' | 'evp' | null;
  key: string | null;
  maskedKey: string | null;
  holderName: string;
  holderNameMismatch?: boolean;
  buyerNameForCheck?: string | null;
  erasedAt?: string | null;
}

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
  paidAt: string | null;
  createdAt: string;
  cancellation: {
    status: 'cancelled' | 'refund_pending' | 'refunded' | 'resolved';
    requestedAt: string;
    resolvedAt: string | null;
    refundedAt?: string | null;
    reason: string;
    contactType: 'email' | 'phone';
    wasPaid: boolean;
    exactPaidAmount?: number | null;
    paidAt?: string | null;
    coraInvoiceId?: string | null;
    refundPix?: RefundPixInfo | null;
    riskFlags?: string[];
    highValueAlert?: boolean;
    repeatedCancelsAlert?: boolean;
    needsManualRefund: boolean;
    needsAdminAttention: boolean;
    coraCancelled: boolean;
    coraCancelError: string | null;
    meCancelled?: boolean;
    meCancelError?: string | null;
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

const formatRiskLabel = (flag: string) => {
  if (flag === 'high_value') return 'Valor alto';
  if (flag === 'repeated_cancellations') return 'Cancelamentos repetidos (24h)';
  return flag;
};

const formatPixKeyTypeLabel = (type?: string | null) => {
  if (type === 'cpf') return 'CPF';
  if (type === 'email') return 'E-mail';
  if (type === 'phone') return 'Telefone';
  if (type === 'evp') return 'Chave aleatória';
  return 'Pix';
};

const formatAmountPlainBR = (value: number) =>
  Number(value || 0).toFixed(2).replace('.', ',');

export default function AdminCancellationsTab({
  authHeaders,
  onPendingCountChange,
}: AdminCancellationsTabProps) {
  const [orders, setOrders] = useState<AdminCancellationRow[]>([]);
  const [refundHistory, setRefundHistory] = useState<RefundHistoryEntry[]>([]);
  const [highValueThreshold, setHighValueThreshold] = useState<number>(300);
  const [loading, setLoading] = useState(false);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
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
      setRefundHistory(
        Array.isArray(data?.refundHistory)
          ? (data.refundHistory as RefundHistoryEntry[])
          : []
      );
      if (Number(data?.highValueThreshold) > 0) {
        setHighValueThreshold(Number(data.highValueThreshold));
      }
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

  const handleResolveCancellation = async (orderCode: string, isPaidRefund: boolean) => {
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
        isPaidRefund
          ? `Pedido #${orderCode} marcado como "Cancelado e reembolsado" e registrado no histórico.`
          : `Pedido #${orderCode} marcado como cancelado e verificado.`
      );
      await loadData();
    } catch {
      setErrorMsg('Erro de conexão ao finalizar cancelamento.');
    } finally {
      setBusyCode(null);
    }
  };

  const handleCopyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(key);
      window.setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 2500);
    } catch {
      // Clipboard unavailable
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
          <h3 className="me-section-title">Cancelamentos e reembolsos (Pix)</h3>
          <p className="me-helper">
            Quando um pedido pago é cancelado, o cliente informa a chave Pix para
            receber o reembolso. Confira o titular e o valor exato pago, faça o Pix
            no app do banco e clique em <strong>Confirmar reembolso concluído</strong>{' '}
            para mascarar e apagar a chave completa.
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
          (devolução no app da Cora, conferência de cobrança ou remoção no Melhor Envio).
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
          Cancelados e reembolsos ({cancellationRows.length})
        </h4>
        {cancellationRows.length === 0 ? (
          <p className="me-helper">Nenhum cancelamento registrado ainda.</p>
        ) : (
          <div className="orders-list">
            {cancellationRows.map((ord) => {
              const c = ord.cancellation;
              const isRefundPending = c?.status === 'refund_pending';
              const isRefunded = c?.status === 'refunded';
              const isCoraAlert = Boolean(
                c && !c.coraCancelled && c.coraCancelError && c.status !== 'resolved' && !isRefunded
              );
              const isMeAlert = Boolean(c?.meCancelError && c.status !== 'resolved' && !isRefunded);
              const exactAmount = Number(c?.exactPaidAmount) > 0 ? Number(c?.exactPaidAmount) : ord.total;
              const invoiceId = c?.coraInvoiceId || ord.coraInvoiceId || '';
              const paidAtDisplay = c?.paidAt || ord.paidAt;
              const riskFlags = Array.isArray(c?.riskFlags) ? c!.riskFlags! : [];

              return (
                <article key={`cancel-${ord.orderCode}`} className="order-card">
                  <div className="order-card-head">
                    <div>
                      <div className="order-card-code tabular">
                        #{ord.orderCode} · {ord.firstName} · {ord.city}
                      </div>
                      <div className="order-card-date tabular">
                        {formatBRL(exactAmount)} · Solicitado em{' '}
                        {formatDateTimeBR(c?.requestedAt || ord.createdAt)}
                      </div>
                    </div>
                    <span
                      className={`status-tag${
                        isRefundPending || isCoraAlert || isMeAlert
                          ? ' is-warn'
                          : isRefunded
                          ? ' is-ok'
                          : ''
                      }`}
                    >
                      {isRefundPending
                        ? 'Reembolso em andamento'
                        : isRefunded
                        ? 'Cancelado e reembolsado'
                        : isCoraAlert
                        ? 'Verificar cobrança Cora'
                        : isMeAlert
                        ? 'Verificar Melhor Envio'
                        : 'Cancelado'}
                    </span>
                  </div>

                  {riskFlags.length > 0 && (
                    <div className="admin-toolbar-actions">
                      {riskFlags.map((flag) => (
                        <span key={flag} className="status-tag is-warn">
                          Alerta: {formatRiskLabel(flag)}
                          {flag === 'high_value' ? ` (>= ${formatBRL(highValueThreshold)})` : ''}
                        </span>
                      ))}
                    </div>
                  )}

                  {c?.reason && (
                    <p className="me-helper">
                      <strong>Motivo informado:</strong> {c.reason}
                    </p>
                  )}

                  {c?.wasPaid ? (
                    <div className="admin-order-me-box">
                      <p className="me-helper tabular">
                        <strong>Valor exato pago:</strong>{' '}
                        <strong>{formatBRL(exactAmount)}</strong>
                        {paidAtDisplay ? ` · pago em ${formatDateTimeBR(paidAtDisplay)}` : ''}
                      </p>

                      {c.refundPix ? (
                        <>
                          <p className="me-helper">
                            <strong>Titular informado:</strong>{' '}
                            {c.refundPix.holderName || '—'}
                          </p>
                          {c.refundPix.holderNameMismatch && (
                            <p className="checkout-error" role="status">
                              Atenção: o nome do titular parece diferente do nome da compra
                              {c.refundPix.buyerNameForCheck
                                ? ` (${c.refundPix.buyerNameForCheck})`
                                : ''}
                              . Confira com cuidado antes de pagar.
                            </p>
                          )}
                          <p className="me-helper tabular">
                            <strong>Tipo da chave:</strong>{' '}
                            {formatPixKeyTypeLabel(c.refundPix.type)} ·{' '}
                            <strong>Chave Pix:</strong>{' '}
                            {c.refundPix.key && !isRefunded
                              ? c.refundPix.key
                              : c.refundPix.maskedKey || '••••'}
                          </p>
                          {!isRefunded && c.refundPix.key ? (
                            <div className="admin-toolbar-actions">
                              <button
                                type="button"
                                className="btn btn-primary me-compact-btn"
                                onClick={() =>
                                  void handleCopyText(
                                    `pix-${ord.orderCode}`,
                                    c.refundPix!.key!
                                  )
                                }
                              >
                                {copiedId === `pix-${ord.orderCode}`
                                  ? 'Chave copiada!'
                                  : 'Copiar chave Pix'}
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost me-compact-btn"
                                onClick={() =>
                                  void handleCopyText(
                                    `val-${ord.orderCode}`,
                                    formatAmountPlainBR(exactAmount)
                                  )
                                }
                              >
                                {copiedId === `val-${ord.orderCode}`
                                  ? 'Valor copiado!'
                                  : 'Copiar valor'}
                              </button>
                            </div>
                          ) : (
                            <p className="me-helper">
                              Chave Pix removida e mascarada após confirmação do reembolso.
                            </p>
                          )}
                        </>
                      ) : (
                        <p className="me-helper">
                          Este cancelamento foi registrado sem chave Pix informada.
                          {!isRefunded && ' Confira o comprovante no app da Cora ou confirme a chave com o cliente pelo WhatsApp.'}
                        </p>
                      )}

                      {invoiceId && (
                        <div className="cora-id-row">
                          <span className="cora-id-value tabular">
                            <strong>ID Cora:</strong> {invoiceId}
                            <button
                              type="button"
                              className="btn btn-ghost me-compact-btn"
                              onClick={() =>
                                void handleCopyText(`inv-${invoiceId}`, invoiceId)
                              }
                            >
                              {copiedId === `inv-${invoiceId}` ? 'Copiado!' : 'Copiar ID'}
                            </button>
                          </span>
                        </div>
                      )}
                      <p className="me-helper">
                        {isRefunded
                          ? `Reembolso confirmado em ${formatDateTimeBR(c.refundedAt || c.resolvedAt)}.`
                          : 'Faça o Pix pelo app do banco usando a chave e o valor exato acima. Depois clique em confirmar abaixo.'}
                      </p>
                    </div>
                  ) : (
                    <p className="me-helper">
                      {c?.coraCancelled
                        ? 'Cobrança não paga encerrada automaticamente na Cora.'
                        : c?.coraCancelError
                        ? `Cobrança não pôde ser encerrada na Cora (${c.coraCancelError}). Confira no app da Cora.`
                        : 'Pedido marcado como cancelado.'}
                    </p>
                  )}

                  {c?.meCancelError && (
                    <p className="checkout-error" role="alert">
                      Melhor Envio: {c.meCancelError}
                    </p>
                  )}

                  {(isRefundPending || isCoraAlert || isMeAlert) && (
                    <div className="admin-toolbar-actions">
                      <button
                        type="button"
                        className="btn btn-primary me-compact-btn"
                        disabled={busyCode === ord.orderCode}
                        onClick={() => void handleResolveCancellation(ord.orderCode, isRefundPending)}
                      >
                        {busyCode === ord.orderCode
                          ? 'Atualizando...'
                          : isRefundPending
                          ? 'Confirmar reembolso concluído'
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
          Histórico de reembolsos ({refundHistory.length})
        </h4>
        {refundHistory.length === 0 ? (
          <p className="me-helper">Nenhum reembolso registrado ainda.</p>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Pedido</th>
                  <th>Valor</th>
                  <th>Data/hora</th>
                  <th>Resultado</th>
                </tr>
              </thead>
              <tbody>
                {refundHistory.map((item) => (
                  <tr key={`${item.orderCode}-${item.requestedAt}`}>
                    <td className="tabular">
                      <strong>#{item.orderCode}</strong>
                      {item.pixKeyMasked && (
                        <div className="me-helper">
                          {formatPixKeyTypeLabel(item.pixKeyType)}: {item.pixKeyMasked}
                        </div>
                      )}
                      {item.riskFlags?.length > 0 && (
                        <div className="me-helper">
                          Alerta: {item.riskFlags.map(formatRiskLabel).join(', ')}
                        </div>
                      )}
                    </td>
                    <td className="tabular">{formatBRL(item.amount)}</td>
                    <td className="tabular">
                      {formatDateTimeBR(item.refundedAt || item.requestedAt)}
                    </td>
                    <td>
                      <span
                        className={`status-tag${
                          item.status === 'refunded' ? ' is-ok' : ' is-warn'
                        }`}
                      >
                        {item.status === 'refunded'
                          ? 'Cancelado e reembolsado'
                          : 'Reembolso em andamento'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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
