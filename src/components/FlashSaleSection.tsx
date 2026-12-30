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
  getDealUrl: (deal: FlashDeal) => string;
  onDealClick?: (deal: FlashDeal) => void;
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
  getDealUrl,
  onDealClick,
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
                    <a
                      href={getDealUrl(deal)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flash-cta-btn"
                      onClick={() => onDealClick?.(deal)}
                      aria-label={`Fazer pedido de ${deal.name} ${deal.kitLabel} em oferta pelo WhatsApp`}
                    >
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        aria-hidden="true"
                      >
                        <path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.5 0 .16 5.34.16 11.9c0 2.1.55 4.15 1.59 5.95L0 24l6.33-1.66a11.85 11.85 0 0 0 5.73 1.46h.01c6.55 0 11.89-5.34 11.89-11.9 0-3.18-1.24-6.17-3.44-8.42zM12.07 21.8h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.76.99 1-3.66-.24-.38a9.88 9.88 0 0 1-1.51-5.26c0-5.46 4.44-9.9 9.91-9.9 2.64 0 5.13 1.03 7 2.9a9.83 9.83 0 0 1 2.9 7c0 5.46-4.44 9.9-9.9 9.9zm5.43-7.41c-.3-.15-1.76-.87-2.04-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.22 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.62.71.23 1.36.2 1.87.12.57-.08 1.76-.72 2.01-1.42.25-.7.25-1.29.17-1.42-.07-.12-.27-.2-.57-.35z" />
                      </svg>
                      <span>Fazer pedido pelo WhatsApp</span>
                    </a>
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
                      <span>Comprar pelo site</span>
                    </button>
                  </div>
                  <span className="flash-whatsapp-note">
                    Atualizações do pedido pelo WhatsApp • Suporte 24 horas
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
