import { useEffect, useState } from 'react';

export interface FlashDeal {
  productId: 'veludo' | 'madeira' | 'plastico' | 'infantil';
  kitId: string;
  name: string;
  kitLabel: string;
  image: string;
  price: number;
  oldPrice?: number | null;
  discountPct?: number;
  description?: string;
  unitNote?: string;
  stackLayers?: number;
}

interface FlashSaleSectionProps {
  deals: FlashDeal[];
  endsAt?: string | null;
  onBuyOnSite?: (deal: FlashDeal) => void;
  onExpired?: () => void;
}

function getRemainingParts(
  now: number,
  endsAtMs: number
): { dd: number; hh: string; mm: string; ss: string; expired: boolean } {
  const diffSec = Math.max(0, Math.floor((endsAtMs - now) / 1000));
  const dd = Math.floor(diffSec / 86400);
  const h = Math.floor((diffSec % 86400) / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  return {
    dd,
    hh: String(h).padStart(2, '0'),
    mm: String(m).padStart(2, '0'),
    ss: String(s).padStart(2, '0'),
    expired: now >= endsAtMs,
  };
}

const formatBRL = (value: number) =>
  value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function FlashSaleSection({
  deals,
  endsAt = null,
  onBuyOnSite,
  onExpired,
}: FlashSaleSectionProps) {
  const endsAtMs = endsAt
    ? (() => {
        const parsed = Date.parse(endsAt);
        return Number.isFinite(parsed) ? parsed : null;
      })()
    : null;

  const [timeLeft, setTimeLeft] = useState(() =>
    endsAtMs !== null ? getRemainingParts(Date.now(), endsAtMs) : null
  );

  useEffect(() => {
    if (endsAtMs === null) {
      setTimeLeft(null);
      return;
    }
    const tick = () => {
      const next = getRemainingParts(Date.now(), endsAtMs);
      setTimeLeft(next);
      if (next.expired) {
        onExpired?.();
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [endsAtMs, onExpired]);

  if (deals.length === 0) return null;

  const isSingle = deals.length === 1;

  return (
    <section
      id="oferta-relampago"
      className="flash-section"
      aria-label="Oferta Relâmpago"
    >
      <div className="container">
        <div className="flash-shell">
          <div className={`flash-banner${!timeLeft ? ' is-no-timer' : ''}`}>
            <div className="flash-title-group">
              <span className="flash-bolt" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M13 2L4 14h6l-1 8 9-12h-6l1-8z" />
                </svg>
              </span>
              <h2 className="flash-heading">Oferta Relâmpago</h2>
            </div>

            {timeLeft && (
              <div className="flash-timer-group" aria-live="off">
                <span className="flash-timer-label">Termina em</span>
                <div
                  className="flash-timer-boxes"
                  aria-label={`${
                    timeLeft.dd > 0 ? `${timeLeft.dd} dias, ` : ''
                  }${timeLeft.hh} horas, ${timeLeft.mm} minutos e ${timeLeft.ss} segundos`}
                >
                  {timeLeft.dd > 0 && (
                    <>
                      <span className="flash-digit">{timeLeft.dd}d</span>
                      <span className="flash-colon" aria-hidden="true">
                        :
                      </span>
                    </>
                  )}
                  <span className="flash-digit">{timeLeft.hh}</span>
                  <span className="flash-colon" aria-hidden="true">
                    :
                  </span>
                  <span className="flash-digit">{timeLeft.mm}</span>
                  <span className="flash-colon" aria-hidden="true">
                    :
                  </span>
                  <span className="flash-digit">{timeLeft.ss}</span>
                </div>
              </div>
            )}
          </div>

          <div className={`flash-grid${isSingle ? ' is-single' : ''}`}>
            {deals.map((deal) => {
              const hasRealDiscount =
                typeof deal.oldPrice === 'number' &&
                deal.oldPrice > deal.price &&
                typeof deal.discountPct === 'number' &&
                deal.discountPct > 0;
              const layers = Math.max(1, deal.stackLayers ?? 1);

              return (
                <article
                  key={deal.kitId}
                  className={`flash-card${isSingle ? ' is-single' : ''}`}
                >
                  <div className="flash-card-media">
                    {hasRealDiscount && (
                      <span className="flash-discount-flag">
                        -{deal.discountPct}%
                      </span>
                    )}

                    {layers > 1 ? (
                      <div
                        className="flash-kit-stack"
                        aria-label={`Visualização de ${deal.name} — ${deal.kitLabel}`}
                      >
                        {Array.from({ length: layers }).map((_, i) => {
                          const offset = layers - 1 - i;
                          const centered = offset - (layers - 1) / 2;
                          return (
                            <img
                              key={`${deal.kitId}-${i}`}
                              src={deal.image}
                              alt={
                                i === layers - 1
                                  ? `${deal.name} — ${deal.kitLabel} CABIDE BOM`
                                  : ''
                              }
                              aria-hidden={i < layers - 1}
                              referrerPolicy="no-referrer"
                              className={`flash-card-img flash-stack-img is-${deal.productId}`}
                              style={{
                                transform: `translate(${centered * 12}px, ${
                                  -centered * 10
                                }px) scale(${1 - offset * 0.035})`,
                                opacity:
                                  i === layers - 1
                                    ? 1
                                    : Math.max(0.32, 0.72 - offset * 0.16),
                                zIndex: i + 1,
                              }}
                            />
                          );
                        })}
                      </div>
                    ) : (
                      <img
                        src={deal.image}
                        alt={`${deal.name} — ${deal.kitLabel} CABIDE BOM`}
                        referrerPolicy="no-referrer"
                        className={`flash-card-img is-${deal.productId}`}
                      />
                    )}
                  </div>

                  <div className="flash-card-body">
                    <p className="flash-card-kit">
                      {deal.kitLabel} · Pronta entrega
                    </p>
                    <h3 className="flash-card-title">{deal.name}</h3>
                    {deal.description && (
                      <p className="flash-card-desc">{deal.description}</p>
                    )}

                    <div className="flash-price-group">
                      <div className="flash-price-block">
                        {hasRealDiscount && (
                          <span className="flash-old-price">
                            {formatBRL(deal.oldPrice!)}
                          </span>
                        )}
                        <span className="flash-new-price">
                          {formatBRL(deal.price)}
                        </span>
                      </div>
                      {deal.unitNote && (
                        <p className="flash-unit-price tabular">
                          {deal.unitNote}
                        </p>
                      )}
                    </div>

                    <div className="flash-dual-cta">
                      <button
                        type="button"
                        className="flash-site-btn"
                        onClick={() => onBuyOnSite?.(deal)}
                        aria-label={`Comprar agora ${deal.name} ${deal.kitLabel}`}
                      >
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z" />
                          <line x1="3" y1="6" x2="21" y2="6" />
                          <path d="M16 10a4 4 0 0 1-8 0" />
                        </svg>
                        <span>Comprar agora</span>
                      </button>
                    </div>
                    <span className="flash-whatsapp-note">
                      Acompanhe seu pedido em Meus pedidos
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
