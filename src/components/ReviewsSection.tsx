import { useState } from 'react';
import {
  formatShortDateBR,
  type PublicReview,
  type ReviewProductId,
  type ReviewStats,
} from '../types/reviews';

interface ReviewsSectionProps {
  reviews: PublicReview[];
  stats: ReviewStats;
  loading: boolean;
  onOpenOrders: () => void;
}

type ReviewFilter = 'all' | ReviewProductId;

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
  onOpenOrders,
}: ReviewsSectionProps) {
  const [filter, setFilter] = useState<ReviewFilter>('all');

  const visibleReviews =
    filter === 'all'
      ? reviews
      : reviews.filter((r) => r.productId === filter);

  const activeAvg =
    filter === 'all' ? stats.average : stats.byProduct[filter].average;
  const activeCount =
    filter === 'all' ? stats.count : stats.byProduct[filter].count;

  return (
    <section id="avaliacoes" className="reviews-section">
      <div className="container">
        <div className="reviews-header">
          <div>
            <h2 className="section-title">Avaliações reais.</h2>
            <p className="section-sub">
              Apenas clientes que receberam o pedido e confirmaram a entrega
              podem publicar uma avaliação. Sem comentários artificiais.
            </p>
          </div>

          <button
            type="button"
            className="btn btn-ghost"
            onClick={onOpenOrders}
          >
            Já recebi meu pedido · Avaliar
          </button>
        </div>

        <div className="reviews-summary-card">
          <div className="reviews-score-block">
            <div className="reviews-score-number tabular">
              {activeCount > 0 ? activeAvg.toFixed(1).replace('.', ',') : '—'}
            </div>
            <StarRow rating={activeCount > 0 ? activeAvg : 0} size={18} />
            <span className="reviews-score-meta tabular">
              {activeCount === 0
                ? 'Nenhuma avaliação publicada ainda'
                : activeCount === 1
                ? '1 avaliação verificada'
                : `${activeCount} avaliações verificadas`}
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

        <div className="reviews-toolbar">
          <div
            className="segmented-control"
            role="tablist"
            aria-label="Filtrar avaliações por modelo"
          >
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'all'}
              className={`seg-btn${filter === 'all' ? ' is-active' : ''}`}
              onClick={() => setFilter('all')}
            >
              Todos ({stats.count})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'veludo'}
              className={`seg-btn${filter === 'veludo' ? ' is-active' : ''}`}
              onClick={() => setFilter('veludo')}
            >
              Veludo Preto ({stats.byProduct.veludo.count})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'madeira'}
              className={`seg-btn${filter === 'madeira' ? ' is-active' : ''}`}
              onClick={() => setFilter('madeira')}
            >
              Madeira Natural ({stats.byProduct.madeira.count})
            </button>
          </div>
        </div>

        {loading ? (
          <div className="reviews-empty">
            <p className="reviews-empty-text">Carregando avaliações…</p>
          </div>
        ) : visibleReviews.length === 0 ? (
          <div className="reviews-empty">
            <div className="reviews-empty-icon" aria-hidden="true">
              <svg
                width="26"
                height="26"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinejoin="round"
              >
                <path d="M12 2.5L14.9 8.4L21.4 9.3L16.7 13.9L17.8 20.4L12 17.3L6.2 20.4L7.3 13.9L2.6 9.3L9.1 8.4L12 2.5Z" />
              </svg>
            </div>
            <h3 className="reviews-empty-title">
              {filter === 'all'
                ? 'Espaço reservado para avaliações reais.'
                : `Nenhuma avaliação de ${
                    filter === 'veludo' ? 'Veludo Preto' : 'Madeira Natural'
                  } ainda.`}
            </h3>
            <p className="reviews-empty-text">
              Não exibimos notas nem comentários fictícios. Assim que você
              receber sua encomenda, acesse <strong>Meus pedidos</strong>,
              confirme o recebimento e libere a avaliação do produto comprado.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={onOpenOrders}
            >
              Confirmar recebimento e avaliar
            </button>
          </div>
        ) : (
          <div className="reviews-grid">
            {visibleReviews.map((review) => (
              <article key={review.id} className="review-card">
                <div className="review-card-head">
                  <StarRow rating={review.rating} size={15} />
                  <span className="review-date tabular">
                    {formatShortDateBR(review.createdAt)}
                  </span>
                </div>

                <p className="review-comment">{review.comment}</p>

                <div className="review-card-footer">
                  <div className="review-author-wrap">
                    <span className="review-author">{review.authorName}</span>
                    {review.city && (
                      <span className="review-city"> · {review.city}</span>
                    )}
                  </div>
                  <div className="review-meta-line">
                    <span className="review-product-tag">
                      {review.productName}
                    </span>
                    <span className="review-verified-tag">
                      Compra verificada
                    </span>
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
