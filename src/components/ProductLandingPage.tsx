import { useEffect, useMemo, useRef, useState } from 'react';
import ReviewsSection from './ReviewsSection';
import {
  formatBRL,
  type ProductKitOption,
  type ProductPageConfig,
} from '../catalog/products';
import type { PublicReview, ReviewStats } from '../types/reviews';

interface ProductLandingPageProps {
  product: ProductPageConfig;
  selectedKit: ProductKitOption;
  onSelectKit: (kitId: string) => void;
  onBuyKit: (product: ProductPageConfig, kit: ProductKitOption) => void;
  reviews: PublicReview[];
  reviewsLoading: boolean;
  onOpenReview: () => void;
  onOpenMyOrders: () => void;
  whatsappUrl: string;
  displayWhatsApp: string;
  heroCanvasRef: React.RefObject<HTMLCanvasElement | null>;
}

function BagIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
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
  );
}

function WhatsAppIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.5 0 .16 5.34.16 11.9c0 2.1.55 4.15 1.59 5.95L0 24l6.33-1.66a11.85 11.85 0 0 0 5.73 1.46h.01c6.55 0 11.89-5.34 11.89-11.9 0-3.18-1.24-6.17-3.44-8.42zM12.07 21.8h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.76.99 1-3.66-.24-.38a9.88 9.88 0 0 1-1.51-5.26c0-5.46 4.44-9.9 9.91-9.9 2.64 0 5.13 1.03 7 2.9a9.83 9.83 0 0 1 2.9 7c0 5.46-4.44 9.9-9.9 9.9zm5.43-7.41c-.3-.15-1.76-.87-2.04-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.22 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.62.71.23 1.36.2 1.87.12.57-.08 1.76-.72 2.01-1.42.25-.7.25-1.29.17-1.42-.07-.12-.27-.2-.57-.35z" />
    </svg>
  );
}

function TrustIcon({ kind }: { kind: 'pix' | 'return' | 'track' | 'support' }) {
  if (kind === 'pix') {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 2L22 12L12 22L2 12Z" />
        <path d="M8.5 12l2.3 2.3L15.5 9.6" />
      </svg>
    );
  }
  if (kind === 'return') {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <polyline points="1 4 1 10 7 10" />
        <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
      </svg>
    );
  }
  if (kind === 'track') {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
        <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
        <line x1="12" y1="22.08" x2="12" y2="12" />
      </svg>
    );
  }
  return <WhatsAppIcon size={15} />;
}

export default function ProductLandingPage({
  product,
  selectedKit,
  onSelectKit,
  onBuyKit,
  reviews,
  reviewsLoading,
  onOpenReview,
  onOpenMyOrders,
  whatsappUrl,
  displayWhatsApp,
  heroCanvasRef,
}: ProductLandingPageProps) {
  const [galleryIdx, setGalleryIdx] = useState<number>(0);
  const [isZoomed, setIsZoomed] = useState<boolean>(false);
  const [zoomOrigin, setZoomOrigin] = useState<{ x: number; y: number }>({ x: 50, y: 50 });
  const [videoPlaying, setVideoPlaying] = useState<boolean>(true);
  const [videoMuted, setVideoMuted] = useState<boolean>(true);
  const [openFaqId, setOpenFaqId] = useState<string | null>(product.faq[0]?.id ?? null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // Reset gallery & FAQ cleanly whenever navigating to another product page
  useEffect(() => {
    setGalleryIdx(0);
    setIsZoomed(false);
    setVideoPlaying(true);
    setVideoMuted(true);
    setOpenFaqId(product.faq[0]?.id ?? null);
  }, [product.id, product.faq]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isZoomed) setIsZoomed(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isZoomed]);

  const activeGalleryItem = product.gallery[galleryIdx] ?? product.gallery[0];

  const productReviews = useMemo(
    () => reviews.filter((r) => r.productId === product.id),
    [reviews, product.id]
  );

  const productStats: ReviewStats = useMemo(() => {
    const dist: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let sum = 0;
    for (const r of productReviews) {
      const k = Math.max(1, Math.min(5, Math.round(r.rating))) as 1 | 2 | 3 | 4 | 5;
      dist[k] += 1;
      sum += r.rating;
    }
    const count = productReviews.length;
    const average = count > 0 ? sum / count : 0;
    return {
      count,
      average,
      distribution: dist,
      byProduct: {
        veludo: product.id === 'veludo' ? { count, average } : { count: 0, average: 0 },
        madeira: product.id === 'madeira' ? { count, average } : { count: 0, average: 0 },
        plastico: product.id === 'plastico' ? { count, average } : { count: 0, average: 0 },
        infantil: { count: 0, average: 0 },
      },
    };
  }, [productReviews, product.id]);

  const handleGalleryMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isZoomed || activeGalleryItem.type !== 'image') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    setZoomOrigin({ x: Math.max(0, Math.min(100, x)), y: Math.max(0, Math.min(100, y)) });
  };

  const handleGalleryClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeGalleryItem.type !== 'image') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    setZoomOrigin({ x: Math.max(0, Math.min(100, x)), y: Math.max(0, Math.min(100, y)) });
    setIsZoomed((prev) => !prev);
  };

  const toggleVideoPlay = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      void vid.play();
      setVideoPlaying(true);
    } else {
      vid.pause();
      setVideoPlaying(false);
    }
  };

  const toggleVideoMute = () => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.muted = !vid.muted;
    setVideoMuted(vid.muted);
  };

  const galleryColsClass =
    product.gallery.length === 4 ? 'is-four' : 'is-five';

  return (
    <>
      {/* 1. TOPO: título curto, foto principal, seletor de kits do próprio produto, preço/frete e CTA #1 */}
      <section id="hero" className="lp-hero lp-hero-clean">
        <canvas ref={heroCanvasRef} className="hero-canvas" aria-hidden="true" />

        <div className="container lp-hero-grid">
          <div className="lp-hero-copy">
            <p className="lp-kicker">{product.name}</p>

            <h1 className="lp-hero-title">{product.headline}</h1>

            <div className="lp-kit-selector" role="radiogroup" aria-label={`Escolha o kit de ${product.name}`}>
              {product.kits.map((kit) => {
                const active = kit.id === selectedKit.id;
                return (
                  <button
                    key={kit.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`lp-kit-btn tabular${active ? ' is-active' : ''}`}
                    onClick={() => onSelectKit(kit.id)}
                  >
                    {kit.shortLabel}
                  </button>
                );
              })}
            </div>

            <div className="lp-hero-price-inline">
              <span className="lp-hero-price tabular">{formatBRL(selectedKit.price)}</span>
              <span className="lp-hero-price-desc">
                {selectedKit.units} cabides · {selectedKit.shippingLine}
              </span>
            </div>

            <button
              type="button"
              className="btn btn-primary lp-cta-primary"
              onClick={() => onBuyKit(product, selectedKit)}
            >
              <BagIcon size={17} />
              <span>Comprar agora</span>
            </button>
          </div>

          <div className="lp-hero-media">
            <div className="lp-hero-photo-frame">
              <img
                src={product.heroImage}
                alt={product.heroAlt}
                className="lp-hero-photo"
                referrerPolicy="no-referrer"
              />
            </div>
          </div>
        </div>
      </section>

      {/* 2. FAIXA DE CONFIANÇA EM UMA LINHA */}
      <section className="lp-trust-bar-section" aria-label="Garantias e atendimento">
        <div className="container">
          <div className="lp-trust-bar">
            <div className="lp-trust-item">
              <span className="lp-trust-icon"><TrustIcon kind="pix" /></span>
              <span>Pagamento por Pix</span>
            </div>
            <div className="lp-trust-item">
              <span className="lp-trust-icon"><TrustIcon kind="return" /></span>
              <span>7 dias para desistir após receber</span>
            </div>
            <button
              type="button"
              className="lp-trust-item lp-trust-action"
              onClick={onOpenMyOrders}
            >
              <span className="lp-trust-icon"><TrustIcon kind="track" /></span>
              <span>Acompanhe em Meus pedidos</span>
            </button>
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="lp-trust-item lp-trust-action is-support"
              aria-label={`Suporte pelo WhatsApp ${displayWhatsApp}`}
            >
              <span className="lp-trust-icon"><TrustIcon kind="support" /></span>
              <span>Suporte</span>
            </a>
          </div>
        </div>
      </section>

      {/* 3. TRÊS BENEFÍCIOS PRINCIPAIS */}
      <section id="beneficios" className="lp-section lp-benefits-clean">
        <div className="container">
          <h2 className="lp-section-title lp-section-title-center">
            Feito para organizar melhor
          </h2>

          <div className="lp-three-grid">
            {product.benefits.map((item) => (
              <article key={item.id} className="lp-three-card">
                <div className="lp-three-media">
                  <img
                    src={item.src}
                    alt={item.alt}
                    className="lp-three-img"
                    referrerPolicy="no-referrer"
                  />
                </div>
                <div className="lp-three-copy">
                  <h3 className="lp-three-title">{item.title}</h3>
                  <p className="lp-three-desc">{item.desc}</p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* 4. GALERIA ÚNICA (fotos com zoom + vídeo oficial quando houver) */}
      <section id="galeria" className="lp-section lp-gallery-section">
        <div className="container">
          <h2 className="lp-section-title lp-section-title-center">
            Veja o produto de perto
          </h2>

          <div className="lp-gallery-clean">
            <div
              className={`lp-gallery-stage${
                activeGalleryItem.lightStage ? ' is-light-stage' : ''
              }${
                activeGalleryItem.type === 'image' && isZoomed ? ' is-zoomed' : ''
              }${
                activeGalleryItem.type === 'video' ? ' is-video-stage' : ''
              }`}
              onClick={activeGalleryItem.type === 'image' ? handleGalleryClick : undefined}
              onMouseMove={activeGalleryItem.type === 'image' ? handleGalleryMove : undefined}
              onMouseLeave={activeGalleryItem.type === 'image' ? () => setIsZoomed(false) : undefined}
              role={activeGalleryItem.type === 'image' ? 'button' : undefined}
              tabIndex={activeGalleryItem.type === 'image' ? 0 : undefined}
              aria-label={
                activeGalleryItem.type === 'image'
                  ? isZoomed
                    ? 'Reduzir imagem'
                    : 'Ampliar imagem para ver detalhes'
                  : undefined
              }
              onKeyDown={
                activeGalleryItem.type === 'image'
                  ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setIsZoomed((prev) => !prev);
                      }
                    }
                  : undefined
              }
            >
              {activeGalleryItem.type === 'video' ? (
                <>
                  <video
                    ref={videoRef}
                    src={activeGalleryItem.src}
                    poster={activeGalleryItem.poster}
                    className="lp-gallery-video"
                    autoPlay
                    loop
                    muted={videoMuted}
                    playsInline
                    preload="metadata"
                    aria-label={activeGalleryItem.alt}
                  />
                  <div className="lp-gallery-video-controls">
                    <button
                      type="button"
                      className="video-ctrl-btn"
                      onClick={toggleVideoPlay}
                    >
                      {videoPlaying ? 'Pausar' : 'Reproduzir'}
                    </button>
                    <button
                      type="button"
                      className="video-ctrl-btn"
                      onClick={toggleVideoMute}
                    >
                      {videoMuted ? 'Som' : 'Mudo'}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <img
                    src={activeGalleryItem.src}
                    alt={activeGalleryItem.alt}
                    className={`lp-gallery-main-img${
                      activeGalleryItem.contain ? ' is-contain' : ''
                    }`}
                    style={
                      isZoomed
                        ? {
                            transformOrigin: `${zoomOrigin.x}% ${zoomOrigin.y}%`,
                            transform: 'scale(2.05)',
                          }
                        : undefined
                    }
                    referrerPolicy="no-referrer"
                  />
                  <button
                    type="button"
                    className="lp-zoom-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsZoomed((prev) => !prev);
                    }}
                  >
                    {isZoomed ? 'Reduzir' : 'Ampliar'}
                  </button>
                </>
              )}
            </div>

            <div
              className={`lp-gallery-strip ${galleryColsClass}`}
              role="tablist"
              aria-label={`Fotos de ${product.name}`}
            >
              {product.gallery.map((item, idx) => {
                const active = idx === galleryIdx;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`lp-thumb-btn${active ? ' is-active' : ''}`}
                    onClick={() => {
                      setGalleryIdx(idx);
                      setIsZoomed(false);
                      if (item.type === 'video') setVideoPlaying(true);
                    }}
                  >
                    <div
                      className={`lp-thumb-frame${
                        item.lightStage ? ' is-light-stage' : ''
                      }`}
                    >
                      {item.type === 'video' ? (
                        <div className="lp-thumb-video-icon" aria-hidden="true">
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M8 5v14l11-7z" />
                          </svg>
                        </div>
                      ) : (
                        <img
                          src={item.src}
                          alt={item.label}
                          className={`lp-thumb-img${item.contain ? ' is-contain' : ''}`}
                          referrerPolicy="no-referrer"
                        />
                      )}
                    </div>
                    <span className="lp-thumb-label">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 5. AVALIAÇÕES REAIS */}
      <ReviewsSection
        reviews={productReviews}
        stats={productStats}
        loading={reviewsLoading}
        productName={product.name}
        onOpenReview={onOpenReview}
      />

      {/* 6. BOTÃO "COMPRAR AGORA" #2 */}
      <section id="comprar" className="lp-mid-cta" aria-label="Comprar kit">
        <div className="container lp-mid-cta-inner">
          <button
            type="button"
            className="btn btn-primary lp-cta-primary"
            onClick={() => onBuyKit(product, selectedKit)}
          >
            <BagIcon size={17} />
            <span>Comprar agora</span>
          </button>
        </div>
      </section>

      {/* 7. DÚVIDAS FREQUENTES (4 objetivas) */}
      <section id="duvidas" className="lp-section lp-faq-clean">
        <div className="container lp-faq-narrow">
          <h2 className="lp-section-title lp-section-title-center">
            Dúvidas frequentes
          </h2>

          <div className="lp-faq-list" role="region" aria-label="Perguntas frequentes">
            {product.faq.map((item) => {
              const isOpen = openFaqId === item.id;
              return (
                <div
                  key={item.id}
                  className={`lp-faq-item${isOpen ? ' is-open' : ''}`}
                >
                  <button
                    type="button"
                    className="lp-faq-trigger"
                    aria-expanded={isOpen}
                    aria-controls={`faq-panel-${product.id}-${item.id}`}
                    onClick={() => setOpenFaqId(isOpen ? null : item.id)}
                  >
                    <span className="lp-faq-question">{item.q}</span>
                    <span className="lp-faq-icon" aria-hidden="true">
                      {isOpen ? '−' : '+'}
                    </span>
                  </button>
                  {isOpen && (
                    <div id={`faq-panel-${product.id}-${item.id}`} className="lp-faq-answer">
                      <p>{item.a}</p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 8. BARRA FIXA INFERIOR NO CELULAR (CTA #3) */}
      <div className="mobile-buy-bar">
        <div className="mobile-buy-info">
          <span className="mobile-buy-name">
            {product.shortName} · {selectedKit.shortLabel}
          </span>
          <span className="mobile-buy-price tabular">
            {formatBRL(selectedKit.price)}
          </span>
        </div>
        <div className="mobile-buy-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onBuyKit(product, selectedKit)}
          >
            <span>Comprar agora</span>
          </button>
        </div>
      </div>
    </>
  );
}
