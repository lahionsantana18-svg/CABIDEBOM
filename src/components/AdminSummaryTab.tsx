import { useCallback, useEffect, useState } from 'react';
import type { WhatsAppClickSummary, WhatsAppSummaryBucket } from '../types/admin';

interface AdminSummaryTabProps {
  authHeaders: () => Record<string, string>;
}

const PERIOD_ROWS: Array<{
  key: 'today' | 'last7Days' | 'last30Days';
  label: string;
}> = [
  { key: 'today', label: 'Hoje' },
  { key: 'last7Days', label: 'Últimos 7 dias' },
  { key: 'last30Days', label: 'Últimos 30 dias' },
];

const formatCount = (val?: number) =>
  Number(val || 0).toLocaleString('pt-BR');

const formatTimeBR = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
};

export default function AdminSummaryTab({ authHeaders }: AdminSummaryTabProps) {
  const [summary, setSummary] = useState<WhatsAppClickSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/admin/summary', {
        credentials: 'include',
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível carregar o resumo.');
        return;
      }
      setSummary(data as WhatsAppClickSummary);
    } catch {
      setErrorMsg('Erro de conexão ao consultar o resumo.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const getBucket = (key: 'today' | 'last7Days' | 'last30Days'): WhatsAppSummaryBucket =>
    summary?.[key] ?? { veludo: 0, madeira: 0, plastico: 0, oferta_relampago: 0, total: 0 };

  return (
    <div className="admin-summary-wrap">
      <div className="admin-summary-head">
        <div>
          <h3 className="me-section-title">Cliques em “Fazer pedido pelo WhatsApp”</h3>
          <p className="me-helper">
            Contagem anônima registrada no servidor apenas com data, hora e
            produto clicado — sem guardar dados pessoais.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-ghost me-compact-btn"
          disabled={loading}
          onClick={() => void loadSummary()}
        >
          {loading ? 'Atualizando...' : 'Atualizar'}
        </button>
      </div>

      {errorMsg && (
        <p className="checkout-error" role="alert">
          {errorMsg}
        </p>
      )}

      {loading && !summary ? (
        <p className="me-helper">Carregando cliques...</p>
      ) : (
        <>
          <div className="admin-summary-kpis">
            {PERIOD_ROWS.map((period) => {
              const bucket = getBucket(period.key);
              return (
                <article key={period.key} className="admin-kpi-card">
                  <span className="admin-kpi-label">{period.label}</span>
                  <strong className="admin-kpi-total tabular">
                    {formatCount(bucket.total)}
                  </strong>
                  <span className="me-helper">
                    {bucket.total === 1 ? 'clique no total' : 'cliques no total'}
                  </span>
                </article>
              );
            })}
          </div>

          <div className="admin-table-wrap">
            <table className="admin-table admin-summary-table">
              <thead>
                <tr>
                  <th>Período</th>
                  <th>Cabide de Veludo</th>
                  <th>Cabide de Madeira</th>
                  <th>Cabide de Plástico</th>
                  <th>Oferta relâmpago</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {PERIOD_ROWS.map((period) => {
                  const bucket = getBucket(period.key);
                  return (
                    <tr key={period.key}>
                      <td>
                        <strong>{period.label}</strong>
                      </td>
                      <td className="tabular">{formatCount(bucket.veludo)}</td>
                      <td className="tabular">{formatCount(bucket.madeira)}</td>
                      <td className="tabular">{formatCount(bucket.plastico ?? 0)}</td>
                      <td className="tabular">
                        {formatCount(bucket.oferta_relampago)}
                      </td>
                      <td className="tabular">
                        <strong>{formatCount(bucket.total)}</strong>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {summary?.updatedAt && (
            <p className="me-helper">
              Atualizado às {formatTimeBR(summary.updatedAt)}.
            </p>
          )}
        </>
      )}
    </div>
  );
}
