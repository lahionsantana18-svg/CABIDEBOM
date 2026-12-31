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
  endsAt?: string | null;
  onBuyOnSite?: (deal: FlashDeal) => void;
  onExpired?: () => void;
}

const WINDOW_MS = 4 * 60 * 60 * 1000; // Rodadas de 4 horas quando não há prazo fixo

function getRemainingParts(
  now: number,
  endsAtMs: number | null
): { hh: string; mm: string; ss: string; expired: boolean } {
  const target = endsAtMs !== null ? endsAtMs : Math.ceil(now / WINDOW_MS) * WINDOW_MS;
  const diffSec = Math.max(0, Math.floor((target - now) / 1000));
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  return {
    hh: String(h).padStart(2, '0'),
    mm: String(m).padStart(2, '0'),
    ss: String(s).padStart(2, '0'),
    expired: endsAtMs !== null && now >= endsAtMs,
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
  const endsAtMs = endsAt ? (() => {
    const parsed = Date.parse(endsAt);
    return Number.isFinite(parsed) ? parsed : null;
  })() : null;

  const [timeLeft, setTimeLeft] = useState(() =>
    getRemainingParts(Date.now(), endsAtMs)
  );

  useEffect(() => {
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
                    alt={
                      deal.productId === 'veludo'
                        ? `${deal.name} antideslizante slim — ${deal.kitLabel} CABIDE BOM`
                        : `${deal.name} maciça — ${deal.kitLabel} CABIDE BOM`
                    }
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

                  <div className="flash-dual-cta">
                    <button
                      type="button"
                      className="flash-site-btn"
                      onClick={() => onBuyOnSite?.(deal)}
                      aria-label={`Comprar ${deal.name} ${deal.kitLabel} pelo site`}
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
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
