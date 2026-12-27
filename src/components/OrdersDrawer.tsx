import { FormEvent, useState } from 'react';
import {
  formatShortDateBR,
  type PublicReview,
  type ReviewProductId,
  type ReviewStats,
  type StoredOrderSummary,
} from '../types/reviews';

interface OrdersDrawerProps {
  open: boolean;
  orders: StoredOrderSummary[];
  onClose: () => void;
  onOrderUpdated: (order: StoredOrderSummary) => void;
  onReviewPublished: (
    review: PublicReview,
    order: StoredOrderSummary,
    stats: ReviewStats
  ) => void;
}

const formatBRL = (value: number) =>
  value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const RATING_LABELS: Record<number, string> = {
  1: 'Muito ruim',
  2: 'Ruim',
  3: 'Regular',
  4: 'Muito bom',
  5: 'Excelente',
};

export default function OrdersDrawer({
  open,
  orders,
  onClose,
  onOrderUpdated,
  onReviewPublished,
}: OrdersDrawerProps) {
  const [lookupCode, setLookupCode] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState('');

  const [confirmingCode, setConfirmingCode] = useState<string | null>(null);
  const [activeError, setActiveError] = useState<Record<string, string>>({});

  const [reviewTarget, setReviewTarget] = useState<{
    orderCode: string;
    productId: ReviewProductId;
    productName: string;
  } | null>(null);
  const [rating, setRating] = useState<number>(5);
  const [authorName, setAuthorName] = useState('');
  const [city, setCity] = useState('');
  const [comment, setComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [reviewSuccess, setReviewSuccess] = useState('');

  const handleLookup = async (e: FormEvent) => {
    e.preventDefault();
    const clean = lookupCode.trim().replace(/^#/, '').toUpperCase();
    if (!clean) {
      setLookupError('Digite o código do pedido (ex: CB1234).');
      return;
    }
    setLookupError('');
    setLookupLoading(true);
    try {
      const res = await fetch(
        `/api/orders/${encodeURIComponent(clean)}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.order) {
        setLookupError(
          data?.error || 'Pedido não encontrado. Confira o código.'
        );
        return;
      }
      onOrderUpdated(data.order as StoredOrderSummary);
      setLookupCode('');
    } catch {
      setLookupError('Erro ao consultar o pedido. Tente novamente.');
    } finally {
      setLookupLoading(false);
    }
  };

  const handleConfirmDelivery = async (order: StoredOrderSummary) => {
    setConfirmingCode(order.code);
    setActiveError((prev) => ({ ...prev, [order.code]: '' }));
    setReviewSuccess('');
    try {
      const res = await fetch(
        `/api/orders/${encodeURIComponent(order.code)}/confirm-delivery`,
        { method: 'POST' }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.order) {
        setActiveError((prev) => ({
          ...prev,
          [order.code]:
            data?.error || 'Não foi possível confirmar o recebimento agora.',
        }));
        return;
      }
      onOrderUpdated(data.order as StoredOrderSummary);
    } catch {
      setActiveError((prev) => ({
        ...prev,
        [order.code]: 'Sem conexão com o servidor. Tente novamente.',
      }));
    } finally {
      setConfirmingCode(null);
    }
  };

  const openReviewForm = (
    order: StoredOrderSummary,
    productId: ReviewProductId,
    productName: string
  ) => {
    setReviewTarget({ orderCode: order.code, productId, productName });
    setRating(5);
    setAuthorName(order.firstName || '');
    setCity(order.city && order.city !== 'Não informado' ? order.city : '');
    setComment('');
    setReviewError('');
    setReviewSuccess('');
  };

  const handleSubmitReview = async (e: FormEvent) => {
    e.preventDefault();
    if (!reviewTarget) return;

    const cleanName = authorName.trim();
    const cleanComment = comment.trim();
    if (cleanName.length < 2) {
      setReviewError('Informe seu nome (mínimo 2 caracteres).');
      return;
    }
    if (cleanComment.length < 10) {
      setReviewError('Escreva pelo menos 10 caracteres sobre o produto.');
      return;
    }

    setSubmittingReview(true);
    setReviewError('');
    try {
      const res = await fetch('/api/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderCode: reviewTarget.orderCode,
          productId: reviewTarget.productId,
          rating,
          authorName: cleanName,
          city: city.trim(),
          comment: cleanComment,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.review || !data?.order || !data?.stats) {
        setReviewError(
          data?.error || 'Não foi possível publicar sua avaliação agora.'
        );
        return;
      }
      onReviewPublished(
        data.review as PublicReview,
        data.order as StoredOrderSummary,
        data.stats as ReviewStats
      );
      setReviewSuccess(
        `Obrigado! Sua avaliação de ${reviewTarget.productName} já foi publicada.`
      );
      setReviewTarget(null);
      setComment('');
    } catch {
      setReviewError('Erro de conexão ao enviar sua avaliação.');
    } finally {
      setSubmittingReview(false);
    }
  };

  return (
    <>
      <div
        className="drawer-backdrop"
        hidden={!open}
        onClick={onClose}
      />
      <aside
        className="bag-drawer orders-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="orders-drawer-title"
        hidden={!open}
      >
        <div className="drawer-header">
          <h2 id="orders-drawer-title" className="drawer-title">
            Meus pedidos
          </h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="Fechar meus pedidos"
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

        <div className="drawer-body orders-drawer-body">
          <form className="order-lookup-form" onSubmit={handleLookup}>
            <label htmlFor="order-lookup-input" className="field-label">
              Buscar pedido pelo código
            </label>
            <div className="order-lookup-row">
              <input
                id="order-lookup-input"
                type="text"
                className="field-input tabular"
                placeholder="Ex: CB1234"
                maxLength={10}
                value={lookupCode}
                onChange={(e) => setLookupCode(e.target.value)}
              />
              <button
                type="submit"
                className="btn btn-ghost"
                disabled={lookupLoading}
              >
                {lookupLoading ? 'Buscando…' : 'Buscar'}
              </button>
            </div>
            {lookupError && <p className="checkout-error">{lookupError}</p>}
          </form>

          {reviewSuccess && (
            <div className="review-success-banner" role="status">
              {reviewSuccess}
            </div>
          )}

          {orders.length === 0 ? (
            <div className="orders-empty">
              <p className="orders-empty-title">Nenhum pedido salvo neste dispositivo.</p>
              <p className="orders-empty-sub">
                Assim que você finalizar um pedido, ele aparece aqui. Quando a
                encomenda chegar, basta confirmar o recebimento para liberar a
                avaliação do produto.
              </p>
            </div>
          ) : (
            <div className="orders-list">
              {orders.map((order) => {
                const uniqueProducts = Array.from(
                  new Map(
                    order.items.map((it) => [it.productId, it.productName])
                  ).entries()
                );
                const isReceived = order.deliveryStatus === 'received';

                return (
                  <article key={order.code} className="order-card">
                    <div className="order-card-head">
                      <div>
                        <div className="order-card-code tabular">
                          Pedido #{order.code}
                        </div>
                        <div className="order-card-date tabular">
                          {formatShortDateBR(order.createdAt)} ·{' '}
                          {formatBRL(order.total)}
                        </div>
                      </div>
                      <span
                        className={`order-status-label${
                          isReceived ? ' is-received' : ''
                        }`}
                      >
                        {isReceived
                          ? 'Entrega confirmada'
                          : 'Aguardando entrega'}
                      </span>
                    </div>

                    <ul className="order-card-items">
                      {order.items.map((it) => (
                        <li
                          key={`${it.productId}-${it.kitId}`}
                          className="order-card-item-row"
                        >
                          <span>
                            {it.qty}x {it.productName} ({it.label})
                          </span>
                        </li>
                      ))}
                    </ul>

                    {activeError[order.code] && (
                      <p className="checkout-error">
                        {activeError[order.code]}
                      </p>
                    )}

                    {!isReceived ? (
                      <div className="order-confirm-box">
                        <p className="order-confirm-hint">
                          Já recebeu os cabides em casa? Confirme abaixo para
                          liberar a avaliação.
                        </p>
                        <button
                          type="button"
                          className="btn btn-primary btn-full"
                          disabled={confirmingCode === order.code}
                          onClick={() => void handleConfirmDelivery(order)}
                        >
                          {confirmingCode === order.code
                            ? 'Confirmando…'
                            : 'Confirmar recebimento da encomenda'}
                        </button>
                      </div>
                    ) : (
                      <div className="order-review-actions">
                        {uniqueProducts.map(([productId, productName]) => {
                          const alreadyReviewed =
                            order.reviewedProductIds.includes(productId);
                          const isOpen =
                            reviewTarget?.orderCode === order.code &&
                            reviewTarget.productId === productId;

                          if (alreadyReviewed) {
                            return (
                              <div
                                key={productId}
                                className="order-reviewed-row"
                              >
                                <span>{productName}</span>
                                <span className="order-reviewed-mark">
                                  Avaliado ✓
                                </span>
                              </div>
                            );
                          }

                          return (
                            <div key={productId} className="order-review-slot">
                              <div className="order-review-slot-head">
                                <span className="order-review-product">
                                  {productName}
                                </span>
                                {!isOpen && (
                                  <button
                                    type="button"
                                    className="btn btn-primary order-review-trigger"
                                    onClick={() =>
                                      openReviewForm(
                                        order,
                                        productId,
                                        productName
                                      )
                                    }
                                  >
                                    Avaliar produto
                                  </button>
                                )}
                              </div>

                              {isOpen && (
                                <form
                                  className="review-form"
                                  onSubmit={handleSubmitReview}
                                >
                                  <div className="review-form-group">
                                    <span className="field-label">
                                      Sua nota:{' '}
                                      <strong>{RATING_LABELS[rating]}</strong>
                                    </span>
                                    <div
                                      className="star-picker"
                                      role="radiogroup"
                                      aria-label="Escolha de 1 a 5 estrelas"
                                    >
                                      {[1, 2, 3, 4, 5].map((value) => (
                                        <button
                                          key={value}
                                          type="button"
                                          role="radio"
                                          aria-checked={rating === value}
                                          aria-label={`${value} ${
                                            value === 1 ? 'estrela' : 'estrelas'
                                          }`}
                                          className={`star-picker-btn${
                                            value <= rating ? ' is-filled' : ''
                                          }`}
                                          onClick={() => setRating(value)}
                                        >
                                          <svg
                                            width="24"
                                            height="24"
                                            viewBox="0 0 24 24"
                                            fill={
                                              value <= rating
                                                ? 'currentColor'
                                                : 'none'
                                            }
                                            stroke="currentColor"
                                            strokeWidth="1.8"
                                            strokeLinejoin="round"
                                            aria-hidden="true"
                                          >
                                            <path d="M12 2.5L14.9 8.4L21.4 9.3L16.7 13.9L17.8 20.4L12 17.3L6.2 20.4L7.3 13.9L2.6 9.3L9.1 8.4L12 2.5Z" />
                                          </svg>
                                        </button>
                                      ))}
                                    </div>
                                  </div>

                                  <div className="field-row">
                                    <div className="field-group">
                                      <label
                                        htmlFor={`rev-name-${order.code}-${productId}`}
                                        className="field-label"
                                      >
                                        Seu nome
                                      </label>
                                      <input
                                        id={`rev-name-${order.code}-${productId}`}
                                        type="text"
                                        className="field-input"
                                        maxLength={40}
                                        value={authorName}
                                        onChange={(e) =>
                                          setAuthorName(e.target.value)
                                        }
                                        required
                                      />
                                    </div>
                                    <div className="field-group">
                                      <label
                                        htmlFor={`rev-city-${order.code}-${productId}`}
                                        className="field-label"
                                      >
                                        Cidade (opcional)
                                      </label>
                                      <input
                                        id={`rev-city-${order.code}-${productId}`}
                                        type="text"
                                        className="field-input"
                                        maxLength={40}
                                        value={city}
                                        onChange={(e) =>
                                          setCity(e.target.value)
                                        }
                                      />
                                    </div>
                                  </div>

                                  <div className="field-group">
                                    <label
                                      htmlFor={`rev-comment-${order.code}-${productId}`}
                                      className="field-label"
                                    >
                                      Como foi sua experiência?
                                    </label>
                                    <textarea
                                      id={`rev-comment-${order.code}-${productId}`}
                                      className="field-input review-textarea"
                                      rows={3}
                                      maxLength={600}
                                      placeholder="Conte o que achou da qualidade, acabamento e entrega…"
                                      value={comment}
                                      onChange={(e) =>
                                        setComment(e.target.value)
                                      }
                                      required
                                    />
                                    <span className="review-char-count tabular">
                                      {comment.trim().length}/600
                                    </span>
                                  </div>

                                  {reviewError && (
                                    <p className="checkout-error">
                                      {reviewError}
                                    </p>
                                  )}

                                  <div className="review-form-actions">
                                    <button
                                      type="submit"
                                      className="btn btn-primary"
                                      disabled={submittingReview}
                                    >
                                      {submittingReview
                                        ? 'Publicando…'
                                        : 'Publicar avaliação'}
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-ghost"
                                      onClick={() => setReviewTarget(null)}
                                    >
                                      Cancelar
                                    </button>
                                  </div>
                                </form>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
