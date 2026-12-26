import { useEffect, useState } from 'react';

export interface FlashDeal {
  productId: 'veludo' | 'madeira';
  kitId: string;
  name: string;
  kitLabel: string;
  image: string;
  oldPrice: number;
  price: number;
  discountPct: number;
  soldPct: number;
  statusLabel: string;
}

interface FlashSaleSectionProps {
  deals: FlashDeal[];
  onClaimDeal: (deal: FlashDeal) => void;
}

const WINDOW_MS = 4 * 60 * 60 * 1000; // Rodadas reais de 4 horas

function getRemainingParts(now: number): { hh: string; mm: string; ss: string } {
  const nextBoundary = Math.ceil(now / WINDOW_MS) * WINDOW_MS;
  const diffSec = Math.max(0, Math.floor((nextBoundary - now) / 1000));
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  return {
    hh: String(h).padStart(2, '0'),
    mm: String(m).padStart(2, '0'),
    ss: String(s).padStart(2, '0'),
  };
}

const formatBRL = (value: number) =>
  value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function FlashSaleSection({
  deals,
  onClaimDeal,
}: FlashSaleSectionProps) {
  const [timeLeft, setTimeLeft] = useState(() => getRemainingParts(Date.now()));

  useEffect(() => {
    const id = window.setInterval(() => {
      setTimeLeft(getRemainingParts(Date.now()));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <section id="oferta-relampago" className="flash-section" aria-label="Oferta Relâmpago">
      <div className="container">
        <div className="flash-shell">
          <div className="flash-banner">
            <div className="flash-title-group">
              <span className="flash-bolt" aria-hidden="true">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M13 2L4 14h6l-1 8 9-12h-6l1-8z" />
                </svg>
              </span>
              <h2 className="flash-heading">Oferta Relâmpago</h2>
            </div>

            <div className="flash-timer-group" aria-live="off">
              <span className="flash-timer-label">Termina em</span>
              <div className="flash-timer-boxes" aria-label={`${timeLeft.hh} horas, ${timeLeft.mm} minutos e ${timeLeft.ss} segundos`}>
                <span className="flash-digit">{timeLeft.hh}</span>
                <span className="flash-colon" aria-hidden="true">:</span>
                <span className="flash-digit">{timeLeft.mm}</span>
                <span className="flash-colon" aria-hidden="true">:</span>
                <span className="flash-digit">{timeLeft.ss}</span>
              </div>
            </div>
          </div>

          <div className="flash-grid">
            {deals.map((deal) => (
              <article key={deal.kitId} className="flash-card">
                <div className="flash-card-media">
                  <span className="flash-discount-flag">-{deal.discountPct}%</span>
                  <img
                    src={deal.image}
                    alt={`${deal.name} — ${deal.kitLabel}`}
                    className={`flash-card-img is-${deal.productId}`}
                  />
                </div>

                <div className="flash-card-body">
                  <h3 className="flash-card-title">{deal.name}</h3>
                  <p className="flash-card-kit">{deal.kitLabel} · Pronta entrega</p>

                  <div className="flash-price-block">
                    <span className="flash-old-price">{formatBRL(deal.oldPrice)}</span>
                    <span className="flash-new-price">{formatBRL(deal.price)}</span>
                  </div>

                  <div className="flash-progress-wrap" aria-label={`${deal.soldPct}% vendido`}>
                    <div className="flash-progress-track">
                      <div
                        className="flash-progress-fill"
                        style={{ width: `${deal.soldPct}%` }}
                      />
                    </div>
                    <div className="flash-progress-meta">
                      <span>{deal.statusLabel}</span>
                      <span className="tabular">{deal.soldPct}% vendido</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="flash-cta-btn"
                    onClick={() => onClaimDeal(deal)}
                  >
                    Aproveitar oferta
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
