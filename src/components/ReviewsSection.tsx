import {
  formatShortDateBR,
  type PublicReview,
  type ReviewStats,
} from '../types/reviews';

interface ReviewsSectionProps {
  reviews: PublicReview[];
  stats: ReviewStats;
  loading: boolean;
  productName?: string;
  onOpenReview: () => void;
}

function StarRow({
  rating,
  size = 15,
}: {
  rating: number;
  size?: number;
}) {
  return (
    <span
      className="stars-row"
      aria-label={`${rating} de 5 estrelas`}
      role="img"
    >
      {[1, 2, 3, 4, 5].map((star) => (
        <svg
          key={star}
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill={star <= Math.round(rating) ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 2.5L14.9 8.4L21.4 9.3L16.7 13.9L17.8 20.4L12 17.3L6.2 20.4L7.3 13.9L2.6 9.3L9.1 8.4L12 2.5Z" />
        </svg>
      ))}
    </span>
  );
}

export default function ReviewsSection({
  reviews,
  stats,
  loading,
  productName = 'Cabide de Veludo Preto',
  onOpenReview,
}: ReviewsSectionProps) {
  return (
    <section id="avaliacoes" className="reviews-section">
      <div className="container">
        <div className="reviews-header">
          <div>
            <h2 className="section-title">Avaliações dos clientes</h2>
          </div>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={onOpenReview}
          >
            Avaliar
          </button>
        </div>

        <div className="reviews-summary-card">
          <div className="reviews-score-block">
            <div className="reviews-score-number tabular">
              {stats.count > 0 ? stats.average.toFixed(1).replace('.', ',') : '—'}
            </div>
            <StarRow rating={stats.count > 0 ? stats.average : 0} size={18} />
            <span className="reviews-score-meta tabular">
              {stats.count === 0
                ? 'Nenhuma avaliação publicada ainda'
                : stats.count === 1
                ? '1 avaliação verificada'
                : `${stats.count} avaliações verificadas`}
            </span>
          </div>

          <div className="reviews-bars" aria-label="Distribuição de notas">
            {([5, 4, 3, 2, 1] as const).map((star) => {
              const count = stats.distribution[star] ?? 0;
              const pct = stats.count > 0 ? (count / stats.count) * 100 : 0;
              return (
                <div key={star} className="reviews-bar-row">
                  <span className="reviews-bar-label tabular">{star} ★</span>
                  <div className="reviews-bar-track">
                    <div
                      className="reviews-bar-fill"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="reviews-bar-count tabular">{count}</span>
                </div>
              );
            })}
          </div>
        </div>

        {loading ? (
          <div className="reviews-empty">
            <p className="reviews-empty-text">Carregando avaliações…</p>
          </div>
        ) : reviews.length === 0 ? (
          <div className="reviews-empty">
            <p className="reviews-empty-text">
              Ainda não há avaliações publicadas. Mostramos apenas relatos reais de clientes.
            </p>
          </div>
        ) : (
          <div className="reviews-grid">
            {reviews.map((review) => (
              <article key={review.id} className="review-card">
                <div className="review-card-head">
                  <StarRow rating={review.rating} size={15} />
                  <span className="review-date tabular">
                    {formatShortDateBR(review.createdAt)}
                  </span>
                </div>

                {review.comment && (
                  <p className="review-comment">{review.comment}</p>
                )}

                {review.photoUrl && (
                  <img
                    src={review.photoUrl}
                    alt={`Foto do Cabide de Veludo Preto enviada por ${review.authorName}`}
                    className="review-card-photo"
                  />
                )}

                <div className="review-card-footer">
                  <div className="review-author-wrap">
                    <span className="review-author">{review.authorName}</span>
                    {review.city && (
                      <span className="review-city"> · {review.city}</span>
                    )}
                  </div>
                  <div className="review-meta-line">
                    <span className="review-product-tag">{productName}</span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
