import { useCallback, useEffect, useState } from 'react';
import {
  formatShortDateBR,
  type AdminReviewItem,
  type AdminReviewsCounts,
  type ReviewModerationStatus,
} from '../types/reviews';

interface AdminReviewsTabProps {
  authHeaders: () => Record<string, string>;
  onCountsChange?: (counts: AdminReviewsCounts) => void;
  onPublicReviewsChanged?: () => void;
}

const EMPTY_COUNTS: AdminReviewsCounts = {
  pending: 0,
  approved: 0,
  rejected: 0,
  total: 0,
};

const STATUS_LABEL: Record<ReviewModerationStatus, string> = {
  pending: 'Pendente',
  approved: 'Aprovada',
  rejected: 'Recusada',
};

export default function AdminReviewsTab({
  authHeaders,
  onCountsChange,
  onPublicReviewsChanged,
}: AdminReviewsTabProps) {
  const [filter, setFilter] = useState<'all' | ReviewModerationStatus>('pending');
  const [reviews, setReviews] = useState<AdminReviewItem[]>([]);
  const [counts, setCounts] = useState<AdminReviewsCounts>(EMPTY_COUNTS);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const loadReviews = useCallback(
    async (statusFilter: 'all' | ReviewModerationStatus) => {
      setLoading(true);
      setErrorMsg('');
      try {
        const qs = statusFilter === 'all' ? '' : `?status=${statusFilter}`;
        const res = await fetch(`/api/admin/reviews${qs}`, {
          credentials: 'include',
          headers: authHeaders(),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setErrorMsg(data?.error || 'Não foi possível carregar as avaliações.');
          return;
        }
        setReviews(Array.isArray(data.reviews) ? (data.reviews as AdminReviewItem[]) : []);
        if (data.counts) {
          const nextCounts = data.counts as AdminReviewsCounts;
          setCounts(nextCounts);
          onCountsChange?.(nextCounts);
        }
      } catch {
        setErrorMsg('Erro de conexão ao consultar avaliações.');
      } finally {
        setLoading(false);
      }
    },
    [authHeaders, onCountsChange]
  );

  useEffect(() => {
    void loadReviews(filter);
  }, [filter, loadReviews]);

  const handleModerate = async (id: string, status: ReviewModerationStatus) => {
    setBusyId(id);
    setErrorMsg('');
    try {
      const res = await fetch(`/api/admin/reviews/${encodeURIComponent(id)}/status`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({ status }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível atualizar a avaliação.');
        return;
      }
      await loadReviews(filter);
      onPublicReviewsChanged?.();
    } catch {
      setErrorMsg('Erro de conexão ao moderar avaliação.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    setErrorMsg('');
    try {
      const res = await fetch(`/api/admin/reviews/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível excluir a avaliação.');
        return;
      }
      await loadReviews(filter);
      onPublicReviewsChanged?.();
    } catch {
      setErrorMsg('Erro de conexão ao excluir avaliação.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="admin-reviews-wrap">
      <div className="admin-reviews-filters" role="tablist" aria-label="Filtrar avaliações">
        {(
          [
            ['pending', `Pendentes (${counts.pending})`],
            ['approved', `Aprovadas (${counts.approved})`],
            ['rejected', `Recusadas (${counts.rejected})`],
            ['all', `Todas (${counts.total})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={filter === key}
            className={`btn btn-ghost me-compact-btn${filter === key ? ' is-selected-filter' : ''}`}
            onClick={() => setFilter(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {errorMsg && (
        <p className="checkout-error" role="alert">
          {errorMsg}
        </p>
      )}

      {loading ? (
        <p className="me-helper">Carregando avaliações...</p>
      ) : reviews.length === 0 ? (
        <p className="me-helper">Nenhuma avaliação neste filtro.</p>
      ) : (
        <div className="admin-reviews-list">
          {reviews.map((rev) => (
            <article key={rev.id} className="admin-review-card">
              <div className="admin-review-head">
                <div>
                  <strong>{rev.productName}</strong> ·{' '}
                  <span className="tabular">{rev.rating}/5 ★</span>
                  <div className="me-helper">
                    {rev.authorName}
                    {rev.customerEmail ? ` (${rev.customerEmail})` : ''} ·{' '}
                    {formatShortDateBR(rev.createdAt)}
                  </div>
                </div>
                <span className={`status-tag${rev.status === 'approved' ? ' is-ok' : ''}`}>
                  {STATUS_LABEL[rev.status]}
                </span>
              </div>

              {rev.comment && <p className="admin-review-comment">{rev.comment}</p>}

              {rev.photoUrl && (
                <img
                  src={rev.photoUrl}
                  alt={`Foto enviada por ${rev.authorName}`}
                  className="admin-review-photo"
                />
              )}

              <div className="admin-review-actions">
                {rev.status !== 'approved' && (
                  <button
                    type="button"
                    className="btn btn-primary me-compact-btn"
                    disabled={busyId === rev.id}
                    onClick={() => void handleModerate(rev.id, 'approved')}
                  >
                    Aprovar
                  </button>
                )}
                {rev.status !== 'rejected' && (
                  <button
                    type="button"
                    className="btn btn-ghost me-compact-btn"
                    disabled={busyId === rev.id}
                    onClick={() => void handleModerate(rev.id, 'rejected')}
                  >
                    Recusar
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost me-compact-btn"
                  disabled={busyId === rev.id}
                  onClick={() => void handleDelete(rev.id)}
                >
                  Excluir
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
