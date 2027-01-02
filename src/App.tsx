import { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { initHeroCanvas } from './webgl/heroCanvas';
import CustomerAccountModal from './components/CustomerAccountModal';
import AdminPanelModal from './components/AdminPanelModal';
import ReviewsSection from './components/ReviewsSection';
import ReviewModal from './components/ReviewModal';
import BagDrawer, { type BagItem } from './components/BagDrawer';
import CancelOrderModal from './components/CancelOrderModal';
import MyOrdersModal from './components/MyOrdersModal';
import SeoHead, { type SeoProductEntry } from './components/SeoHead';
import { trackMetaPixelEvent } from './utils/metaPixel';
import type {
  AuthRole,
  CustomerAddress,
  CustomerUser,
} from './types/auth';
import {
  EMPTY_REVIEW_STATS,
  type PublicReview,
  type ReviewStats,
} from './types/reviews';
import type {
  ShippingPackageSpec,
  ShippingPackagesPayload,
} from './types/admin';
import {
  buildWhatsAppOrderUrl,
  fetchPublicStoreConfig,
  formatDisplayWhatsApp,
  hasSavedStoreConfig,
  loadStoreConfig,
  type StorePaymentConfig,
} from './config/store';
import veludoEmUsoImg from './assets/images/veludo_em_uso_1798497792364.jpg';
import veludoClosetEditorialImg from './assets/images/veludo_closet_editorial_1798883616964.jpg';
import veludoKit10StudioImg from './assets/images/veludo_kit10_studio_1798883618956.jpg';
import veludoMacroAlcaImg from './assets/images/veludo_macro_alca_1798883619993.jpg';
import veludoPerfilSlimVarImg from './assets/images/veludo_perfil_slim_varao_1798883620034.jpg';

gsap.registerPlugin(ScrollTrigger);

const PRODUCT_ID = 'veludo' as const;
const KIT_ID = 'veludo-10';
const PRODUCT_NAME = 'Cabide de Veludo Preto';
const KIT_LABEL = 'Kit 10 unidades';
const KIT_UNITS = 10;
const KIT_PRICE = 49.9;
const PRODUCT_CUTOUT_IMG = '/assets/cabide/cabide-hero.png';

interface GalleryItem {
  id: string;
  label: string;
  alt: string;
  src: string;
  type: 'image' | 'video';
  poster?: string;
  contain?: boolean;
  lightStage?: boolean;
}

const CORE_BENEFITS = [
  {
    id: 'nao-escorrega',
    title: 'Não escorrega',
    desc: 'Veludo que segura camisas, seda e peças leves.',
    src: veludoEmUsoImg,
    alt: 'Cabides de veludo preto no guarda-roupa segurando camisas e blusa de seda sem escorregar',
  },
  {
    id: 'perfil-fino',
    title: 'Perfil fino que ganha espaço',
    desc: '0,5 cm de espessura para caber mais roupas no mesmo varão.',
    src: veludoPerfilSlimVarImg,
    alt: 'Varão organizado com fileira compacta de cabides finos de veludo preto',
  },
  {
    id: 'gancho-cavas',
    title: 'Gancho giratório e cavas para alças',
    desc: 'Aço cromado 360° e entalhes laterais para alças finas.',
    src: veludoMacroAlcaImg,
    alt: 'Detalhe da cava revestida em veludo segurando uma alça fina de seda junto ao gancho cromado',
  },
];

const GALLERY_ITEMS: GalleryItem[] = [
  {
    id: 'kit10',
    label: 'Kit 10 un',
    src: veludoKit10StudioImg,
    alt: 'Kit com 10 cabides de veludo preto CABIDE BOM com gancho cromado e barra para calças',
    type: 'image',
  },
  {
    id: 'gancho',
    label: 'Gancho',
    src: '/assets/cabide/cabide-hook.png',
    alt: 'Detalhe do gancho metálico cromado giratório com ponta arredondada',
    type: 'image',
    contain: true,
    lightStage: true,
  },
  {
    id: 'textura',
    label: 'Textura',
    src: '/assets/cabide/cabide-velvet.png',
    alt: 'Detalhe aproximado da textura de veludo preto',
    type: 'image',
    contain: true,
    lightStage: true,
  },
  {
    id: 'slim',
    label: 'Perfil slim',
    src: '/assets/cabide/cabide-slim.png',
    alt: 'Vista lateral mostrando a espessura fina do cabide de veludo',
    type: 'image',
    contain: true,
    lightStage: true,
  },
  {
    id: 'video',
    label: 'Vídeo',
    src: '/assets/aistudio/anuncio_cabide_veludo_77cf7c28.mp4',
    poster: PRODUCT_CUTOUT_IMG,
    alt: 'Vídeo real do Cabide de Veludo Preto mostrando acabamento, gancho e cavas',
    type: 'video',
    lightStage: true,
  },
];

const FAQ_ITEMS = [
  {
    id: 'prazo',
    q: 'Qual é o prazo de entrega?',
    a: 'Enviamos para todo o Brasil via Melhor Envio com frete grátis. Informe seu CEP dentro do carrinho para consultar a estimativa exata de dias úteis para o seu endereço antes de finalizar.',
  },
  {
    id: 'acompanhar',
    q: 'Como acompanho meu pedido?',
    a: 'Assim que o pagamento é confirmado e o pedido é postado, o status e o código de rastreio ficam disponíveis em Meus pedidos, no topo ou no rodapé do site.',
  },
  {
    id: 'cancelar',
    q: 'Como cancelar ou desistir da compra?',
    a: 'Você tem 7 dias corridos após o recebimento para desistir da compra e receber reembolso integral, conforme o Código de Defesa do Consumidor. Também pode solicitar cancelamento direto em Cancelar pedido ou falar com nosso Suporte.',
  },
  {
    id: 'pix',
    q: 'Como funciona o pagamento por Pix?',
    a: 'No checkout, geramos o QR Code e o código Pix copia e cola diretamente pelo Banco Cora. Assim que você paga no aplicativo do seu banco, o pedido é confirmado automaticamente.',
  },
];

const formatBRL = (value: number) =>
  value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function WhatsAppIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.5 0 .16 5.34.16 11.9c0 2.1.55 4.15 1.59 5.95L0 24l6.33-1.66a11.85 11.85 0 0 0 5.73 1.46h.01c6.55 0 11.89-5.34 11.89-11.9 0-3.18-1.24-6.17-3.44-8.42zM12.07 21.8h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.76.99 1-3.66-.24-.38a9.88 9.88 0 0 1-1.51-5.26c0-5.46 4.44-9.9 9.91-9.9 2.64 0 5.13 1.03 7 2.9a9.83 9.83 0 0 1 2.9 7c0 5.46-4.44 9.9-9.9 9.9zm5.43-7.41c-.3-.15-1.76-.87-2.04-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.22 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.62.71.23 1.36.2 1.87.12.57-.08 1.76-.72 2.01-1.42.25-.7.25-1.29.17-1.42-.07-.12-.27-.2-.57-.35z" />
    </svg>
  );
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

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [activeSection, setActiveSection] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.hash : ''
  );

  // Single unified gallery state (photos with zoom + official video)
  const [galleryIdx, setGalleryIdx] = useState<number>(0);
  const [isZoomed, setIsZoomed] = useState<boolean>(false);
  const [zoomOrigin, setZoomOrigin] = useState<{ x: number; y: number }>({ x: 50, y: 50 });
  const [videoPlaying, setVideoPlaying] = useState<boolean>(true);
  const [videoMuted, setVideoMuted] = useState<boolean>(true);

  // FAQ accordion state
  const [openFaqId, setOpenFaqId] = useState<string | null>('prazo');

  // Store & auth state (preserved 100%)
  const [storeConfig, setStoreConfig] = useState<StorePaymentConfig>(() =>
    loadStoreConfig()
  );
  const [accountOpen, setAccountOpen] = useState<boolean>(false);
  const [adminOpen, setAdminOpen] = useState<boolean>(false);
  const [cancelOrderOpen, setCancelOrderOpen] = useState<boolean>(false);
  const [myOrdersOpen, setMyOrdersOpen] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [authToken, setAuthToken] = useState<string>('');
  const [authRole, setAuthRole] = useState<AuthRole>(null);
  const [currentUser, setCurrentUser] = useState<CustomerUser | null>(null);
  const [userAddresses, setUserAddresses] = useState<CustomerAddress[]>([]);
  const [adminEmail, setAdminEmail] = useState<string>('');
  const [pendingResetToken, setPendingResetToken] = useState<string>('');
  const [reviewOpen, setReviewOpen] = useState<boolean>(false);
  const [reviews, setReviews] = useState<PublicReview[]>([]);
  const [, setReviewsStats] = useState<ReviewStats>(EMPTY_REVIEW_STATS);
  const [reviewsLoading, setReviewsLoading] = useState<boolean>(true);
  const [shippingPackages, setShippingPackages] = useState<
    Record<string, ShippingPackageSpec>
  >({});
  const [bagOpen, setBagOpen] = useState<boolean>(false);

  const [bagEntries, setBagEntries] = useState<
    Array<{ productId: 'veludo'; kitId: string; qty: number }>
  >(() => {
    try {
      const raw = window.localStorage.getItem('cabide_bom_bag_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (it) =>
          it &&
          it.productId === PRODUCT_ID &&
          it.kitId === KIT_ID &&
          Number.isInteger(it.qty) &&
          it.qty > 0
      );
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem('cabide_bom_bag_v1', JSON.stringify(bagEntries));
    } catch {
      // Ignore quota errors
    }
  }, [bagEntries]);

  const heroCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const initialViewContentFiredRef = useRef(false);

  const activeGalleryItem = GALLERY_ITEMS[galleryIdx] ?? GALLERY_ITEMS[0];

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    const onResize = () => {
      if (window.innerWidth > 768) setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
    };
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (hasSavedStoreConfig()) return;
    let cancelled = false;
    fetchPublicStoreConfig().then((remote) => {
      if (!cancelled && remote) setStoreConfig(remote);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Restore HttpOnly cookie session securely on reload
  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/me', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        if (data.role === 'customer' && data.user) {
          setAuthRole('customer');
          setCurrentUser(data.user as CustomerUser);
          setUserAddresses(
            Array.isArray(data.addresses)
              ? (data.addresses as CustomerAddress[])
              : []
          );
        } else if (data.role === 'admin') {
          setAuthRole('admin');
          setAdminEmail(String(data.email || ''));
        }
      })
      .catch(() => {
        // Stay signed out on network failure
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Capture password reset link token once and strip it from URL history
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('resetToken')?.trim() || '';
    if (token.length >= 32) {
      setPendingResetToken(token);
      setAccountOpen(true);
      params.delete('resetToken');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
    }
  }, []);

  useEffect(() => {
    const syncSection = () => setActiveSection(window.location.hash || '');
    window.addEventListener('hashchange', syncSection);
    return () => window.removeEventListener('hashchange', syncSection);
  }, []);

  const fetchPublicReviews = () => {
    fetch('/api/reviews')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) {
          setReviews(Array.isArray(data.reviews) ? data.reviews : []);
          if (data.stats) setReviewsStats(data.stats as ReviewStats);
        }
      })
      .catch(() => {
        // Keep honest empty state on network failure
      })
      .finally(() => {
        setReviewsLoading(false);
      });
  };

  const fetchPublicShippingPackages = () => {
    fetch('/api/shipping-packages', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ShippingPackagesPayload | null) => {
        if (data && data.packages && typeof data.packages === 'object') {
          setShippingPackages(data.packages);
        }
      })
      .catch(() => {
        // Keep defaults on transient network failure
      });
  };

  useEffect(() => {
    fetchPublicReviews();
    fetchPublicShippingPackages();
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        fetchPublicShippingPackages();
      }
    };
    window.addEventListener('focus', fetchPublicShippingPackages);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', fetchPublicShippingPackages);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    if (initialViewContentFiredRef.current) return;
    initialViewContentFiredRef.current = true;
    trackMetaPixelEvent('ViewContent', {
      content_name: PRODUCT_NAME,
      content_ids: [KIT_ID],
      content_type: 'product',
      value: Number(KIT_PRICE.toFixed(2)),
      currency: 'BRL',
    });
  }, []);

  // Subtle ambient canvas & smooth Lenis scroll
  useEffect(() => {
    const prefersReduced = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;
    const cleanupHeroGl = initHeroCanvas(heroCanvasRef.current);

    let lenis: InstanceType<typeof Lenis> | null = null;
    let lenisTicker: ((time: number) => void) | null = null;
    if (!prefersReduced) {
      lenis = new Lenis({
        duration: 0.9,
        easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
        smoothWheel: true,
      });
      lenis.on('scroll', ScrollTrigger.update);
      lenisTicker = (time: number) => lenis?.raf(time * 1000);
      gsap.ticker.add(lenisTicker);
      gsap.ticker.lagSmoothing(0);
    }

    return () => {
      cleanupHeroGl();
      if (lenisTicker) gsap.ticker.remove(lenisTicker);
      lenis?.destroy();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (reviewOpen) setReviewOpen(false);
        else if (adminOpen) setAdminOpen(false);
        else if (accountOpen) setAccountOpen(false);
        else if (isZoomed) setIsZoomed(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [accountOpen, adminOpen, reviewOpen, isZoomed]);

  const seoProducts: SeoProductEntry[] = useMemo(
    () => [
      {
        id: PRODUCT_ID,
        name: PRODUCT_NAME,
        description:
          'Cabide de Veludo Preto antideslizante slim com gancho cromado giratório 360° e cavas para alças. Kit com 10 unidades e frete grátis para todo o Brasil.',
        image: PRODUCT_CUTOUT_IMG,
        kits: [
          {
            id: KIT_ID,
            label: KIT_LABEL,
            units: KIT_UNITS,
            price: KIT_PRICE,
          },
        ],
      },
    ],
    []
  );

  const resolvedBagItems: BagItem[] = bagEntries.map((entry) => ({
    productId: PRODUCT_ID,
    productName: PRODUCT_NAME,
    kitId: KIT_ID,
    label: KIT_LABEL,
    units: KIT_UNITS,
    qty: entry.qty,
    image: PRODUCT_CUTOUT_IMG,
    unitPrice: KIT_PRICE,
  }));

  const bagItemCount = resolvedBagItems.reduce((sum, it) => sum + it.qty, 0);

  const addVelvetKitToBag = () => {
    const maxAllowed = 50;
    trackMetaPixelEvent('AddToCart', {
      content_name: PRODUCT_NAME,
      content_ids: [KIT_ID],
      content_type: 'product',
      num_items: 1,
      value: Number(KIT_PRICE.toFixed(2)),
      currency: 'BRL',
    });
    setBagEntries((prev) => {
      const idx = prev.findIndex((it) => it.productId === PRODUCT_ID && it.kitId === KIT_ID);
      if (idx >= 0) {
        const next = prev.slice();
        next[idx] = {
          ...next[idx],
          qty: Math.min(maxAllowed, next[idx].qty + 1),
        };
        return next;
      }
      return [{ productId: PRODUCT_ID, kitId: KIT_ID, qty: 1 }];
    });
    setBagOpen(true);
  };

  const updateBagQty = (
    productId: 'veludo' | 'madeira' | 'plastico' | 'infantil',
    kitId: string,
    delta: number
  ) => {
    if (productId !== PRODUCT_ID || kitId !== KIT_ID) return;
    const maxAllowed = 50;
    setBagEntries((prev) =>
      prev
        .map((it) => ({
          ...it,
          qty: Math.min(maxAllowed, it.qty + delta),
        }))
        .filter((it) => it.qty > 0)
    );
  };

  const removeBagItem = () => setBagEntries([]);
  const clearBag = () => setBagEntries([]);

  const handleGalleryMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isZoomed || activeGalleryItem.type !== 'image') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    setZoomOrigin({
      x: Math.max(0, Math.min(100, x)),
      y: Math.max(0, Math.min(100, y)),
    });
  };

  const handleGalleryClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeGalleryItem.type !== 'image') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    setZoomOrigin({
      x: Math.max(0, Math.min(100, x)),
      y: Math.max(0, Math.min(100, y)),
    });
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

  const velvetReviews = useMemo(
    () => reviews.filter((r) => r.productId === PRODUCT_ID),
    [reviews]
  );

  const velvetStats: ReviewStats = useMemo(() => {
    const dist: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let sum = 0;
    for (const r of velvetReviews) {
      const k = Math.max(1, Math.min(5, Math.round(r.rating))) as 1 | 2 | 3 | 4 | 5;
      dist[k] += 1;
      sum += r.rating;
    }
    const count = velvetReviews.length;
    const average = count > 0 ? sum / count : 0;
    return {
      count,
      average,
      distribution: dist,
      byProduct: {
        veludo: { count, average },
        madeira: { count: 0, average: 0 },
        plastico: { count: 0, average: 0 },
        infantil: { count: 0, average: 0 },
      },
    };
  }, [velvetReviews]);

  const displayWhatsApp = formatDisplayWhatsApp(storeConfig.whatsapp);
  const displayCnpj = storeConfig.cnpj || '66.336.797/0001-00';
  const generalWhatsappUrl = buildWhatsAppOrderUrl(
    'Olá! Vim pelo site da CABIDE BOM e preciso de suporte.',
    storeConfig.whatsapp
  );

  return (
    <>
      <SeoHead activeSection={activeSection} products={seoProducts} />

      {/* Menu superior enxuto — sem botão de compra duplicado */}
      <header className="site-header" id="site-header">
        <div className="container header-inner lp-header-inner">
          <a href="#hero" className="brand-wordmark">
            CABIDE BOM
          </a>

          <nav className="header-nav" aria-label="Navegação principal">
            <a href="#beneficios" className="nav-link">
              Benefícios
            </a>
            <a href="#galeria" className="nav-link">
              Galeria
            </a>
            <a href="#avaliacoes" className="nav-link">
              Avaliações
            </a>
            <a href="#duvidas" className="nav-link">
              Dúvidas
            </a>
          </nav>

          <div className="header-actions-group">
            <button
              type="button"
              className="header-orders-btn header-my-orders-btn"
              onClick={() => setMyOrdersOpen(true)}
              aria-label="Consultar meus pedidos"
            >
              <span>Meus pedidos</span>
            </button>

            <button
              type="button"
              className="header-bag-btn"
              onClick={() => setBagOpen(true)}
              aria-label={`Abrir carrinho (${bagItemCount} itens)`}
            >
              <BagIcon size={15} />
              <span>Carrinho</span>
              {bagItemCount > 0 && (
                <span className="bag-count-badge tabular">{bagItemCount}</span>
              )}
            </button>
          </div>

          <div className="header-mobile-controls">
            <button
              type="button"
              className="header-mobile-icon-btn header-mobile-bag-btn"
              onClick={() => {
                setMobileMenuOpen(false);
                setBagOpen(true);
              }}
              aria-label={`Abrir carrinho (${bagItemCount} itens)`}
            >
              <BagIcon size={18} />
              {bagItemCount > 0 && (
                <span className="mobile-bag-badge tabular">{bagItemCount}</span>
              )}
            </button>

            <button
              type="button"
              className="header-mobile-icon-btn header-menu-toggle"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-menu-panel"
              aria-label={mobileMenuOpen ? 'Fechar menu' : 'Abrir menu'}
            >
              {mobileMenuOpen ? (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <line x1="6" y1="6" x2="18" y2="18" />
                  <line x1="18" y1="6" x2="6" y2="18" />
                </svg>
              ) : (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <line x1="4" y1="7" x2="20" y2="7" />
                  <line x1="4" y1="12" x2="20" y2="12" />
                  <line x1="4" y1="17" x2="20" y2="17" />
                </svg>
              )}
            </button>
          </div>
        </div>
      </header>

      {mobileMenuOpen && (
        <>
          <div
            className="mobile-menu-backdrop"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <nav
            id="mobile-menu-panel"
            className="mobile-menu-panel"
            aria-label="Menu mobile"
          >
            <div className="mobile-menu-links">
              <a href="#beneficios" className="mobile-menu-link" onClick={() => setMobileMenuOpen(false)}>
                Benefícios
              </a>
              <a href="#galeria" className="mobile-menu-link" onClick={() => setMobileMenuOpen(false)}>
                Galeria
              </a>
              <a href="#avaliacoes" className="mobile-menu-link" onClick={() => setMobileMenuOpen(false)}>
                Avaliações
              </a>
              <a href="#duvidas" className="mobile-menu-link" onClick={() => setMobileMenuOpen(false)}>
                Dúvidas
              </a>
            </div>

            <div className="mobile-menu-divider" />

            <div className="mobile-menu-actions">
              <button
                type="button"
                className="mobile-menu-action-btn"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setAccountOpen(true);
                }}
              >
                {authRole === 'customer' && currentUser
                  ? `Minha conta (${currentUser.fullName.split(/\s+/)[0]})`
                  : 'Entrar ou criar conta'}
              </button>
              <button
                type="button"
                className="mobile-menu-action-btn"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setMyOrdersOpen(true);
                }}
              >
                Meus pedidos
              </button>
              <button
                type="button"
                className="mobile-menu-action-btn"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setReviewOpen(true);
                }}
              >
                Avaliar produto
              </button>
              <button
                type="button"
                className="mobile-menu-action-btn"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setCancelOrderOpen(true);
                }}
              >
                Cancelar pedido
              </button>
              <a
                href={generalWhatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary btn-whatsapp mobile-menu-wa-btn"
                onClick={() => setMobileMenuOpen(false)}
                aria-label={`Suporte pelo WhatsApp ${displayWhatsApp}`}
              >
                <WhatsAppIcon size={17} />
                <span>Suporte</span>
              </a>
            </div>
          </nav>
        </>
      )}

      <main>
        {/* 1. TOPO: título curto, foto principal, preço com "10 cabides · frete grátis" e CTA #1 */}
        <section id="hero" className="lp-hero lp-hero-clean">
          <canvas ref={heroCanvasRef} className="hero-canvas" aria-hidden="true" />

          <div className="container lp-hero-grid">
            <div className="lp-hero-copy">
              <p className="lp-kicker">{PRODUCT_NAME}</p>

              <h1 className="lp-hero-title">
                Seu guarda-roupa alinhado, sem roupas escorregando.
              </h1>

              <div className="lp-hero-price-inline">
                <span className="lp-hero-price tabular">{formatBRL(KIT_PRICE)}</span>
                <span className="lp-hero-price-desc">10 cabides · frete grátis</span>
              </div>

              <button
                type="button"
                className="btn btn-primary lp-cta-primary"
                onClick={addVelvetKitToBag}
              >
                <BagIcon size={17} />
                <span>Comprar agora</span>
              </button>
            </div>

            <div className="lp-hero-media">
              <div className="lp-hero-photo-frame">
                <img
                  src={veludoClosetEditorialImg}
                  alt="Guarda-roupa organizado com cabides de veludo preto CABIDE BOM"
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
                onClick={() => setMyOrdersOpen(true)}
              >
                <span className="lp-trust-icon"><TrustIcon kind="track" /></span>
                <span>Acompanhe em Meus pedidos</span>
              </button>
              <a
                href={generalWhatsappUrl}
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
              {CORE_BENEFITS.map((item) => (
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

        {/* 4. GALERIA DO PRODUTO (fotos exclusivas com zoom + vídeo oficial, uma única vez) */}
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
                className="lp-gallery-strip"
                role="tablist"
                aria-label="Fotos e vídeo do Cabide de Veludo Preto"
              >
                {GALLERY_ITEMS.map((item, idx) => {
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

        {/* 5. AVALIAÇÕES DE CLIENTES REAIS (sem avaliações inventadas) */}
        <ReviewsSection
          reviews={velvetReviews}
          stats={velvetStats}
          loading={reviewsLoading}
          onOpenReview={() => setReviewOpen(true)}
        />

        {/* 6. BOTÃO "COMPRAR AGORA" #2 */}
        <section id="comprar" className="lp-mid-cta" aria-label="Comprar kit">
          <div className="container lp-mid-cta-inner">
            <button
              type="button"
              className="btn btn-primary lp-cta-primary"
              onClick={addVelvetKitToBag}
            >
              <BagIcon size={17} />
              <span>Comprar agora</span>
            </button>
          </div>
        </section>

        {/* 7. DÚVIDAS FREQUENTES (4 perguntas objetivas) */}
        <section id="duvidas" className="lp-section lp-faq-clean">
          <div className="container lp-faq-narrow">
            <h2 className="lp-section-title lp-section-title-center">
              Dúvidas frequentes
            </h2>

            <div className="lp-faq-list" role="region" aria-label="Perguntas frequentes">
              {FAQ_ITEMS.map((item) => {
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
                      aria-controls={`faq-panel-${item.id}`}
                      onClick={() => setOpenFaqId(isOpen ? null : item.id)}
                    >
                      <span className="lp-faq-question">{item.q}</span>
                      <span className="lp-faq-icon" aria-hidden="true">
                        {isOpen ? '−' : '+'}
                      </span>
                    </button>
                    {isOpen && (
                      <div id={`faq-panel-${item.id}`} className="lp-faq-answer">
                        <p>{item.a}</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <div className="footer-left">
            <span className="footer-brand">CABIDE BOM</span>
            <span className="footer-cnpj tabular">CNPJ {displayCnpj}</span>
          </div>
          <div className="footer-right">
            <button
              type="button"
              className="footer-config-btn"
              onClick={() => setAccountOpen(true)}
            >
              {authRole === 'customer' && currentUser ? 'Minha conta' : 'Entrar'}
            </button>
            <button
              type="button"
              className="footer-config-btn"
              onClick={() => setCancelOrderOpen(true)}
            >
              Cancelar pedido
            </button>
            <button
              type="button"
              className="footer-config-btn"
              onClick={() => setAdminOpen(true)}
            >
              Painel Admin
            </button>
            <button
              type="button"
              className="theme-switch-btn"
              onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
            >
              {theme === 'light' ? 'Modo escuro' : 'Modo claro'}
            </button>
            <span>© 2026 CABIDE BOM</span>
          </div>
        </div>
      </footer>

      {/* CTA #3: Barra fixa inferior apenas no celular */}
      <div className="mobile-buy-bar">
        <div className="mobile-buy-info">
          <span className="mobile-buy-name">Veludo Preto · 10 un</span>
          <span className="mobile-buy-price tabular">{formatBRL(KIT_PRICE)}</span>
        </div>
        <div className="mobile-buy-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={addVelvetKitToBag}
          >
            <span>Comprar agora</span>
          </button>
        </div>
      </div>

      {/* Modais e integrações originais preservados 100% */}
      <BagDrawer
        open={bagOpen}
        items={resolvedBagItems}
        shippingPackages={shippingPackages}
        storeConfig={storeConfig}
        currentUser={currentUser}
        userAddresses={userAddresses}
        authToken={authToken}
        onClose={() => setBagOpen(false)}
        onUpdateQty={updateBagQty}
        onRemoveItem={removeBagItem}
        onClearBag={clearBag}
      />

      <ReviewModal
        open={reviewOpen}
        authToken={authToken}
        onClose={() => setReviewOpen(false)}
      />

      <CustomerAccountModal
        open={accountOpen}
        authToken={authToken}
        authRole={authRole}
        user={currentUser}
        addresses={userAddresses}
        onClose={() => setAccountOpen(false)}
        onAuthSuccess={({ token, role, user, addresses }) => {
          setAuthToken(token);
          setAuthRole(role);
          setCurrentUser(user);
          setUserAddresses(addresses);
        }}
        onUserUpdated={(nextUser) => setCurrentUser(nextUser)}
        onAddressesUpdated={(nextAddresses) => setUserAddresses(nextAddresses)}
        onLogout={() => {
          setAuthToken('');
          setAuthRole(null);
          setCurrentUser(null);
          setUserAddresses([]);
          setAdminEmail('');
        }}
        onTokenRotated={(nextToken) => setAuthToken(nextToken)}
        initialResetToken={pendingResetToken}
        onInitialResetTokenConsumed={() => setPendingResetToken('')}
        onOpenOrdersDrawer={() => {
          setAccountOpen(false);
          setReviewOpen(true);
        }}
      />

      <AdminPanelModal
        open={adminOpen}
        authToken={authToken}
        authRole={authRole}
        adminEmail={adminEmail}
        onClose={() => setAdminOpen(false)}
        onAdminAuthSuccess={({ token, email }) => {
          setAuthToken(token);
          setAuthRole('admin');
          setAdminEmail(email);
          setCurrentUser(null);
          setUserAddresses([]);
        }}
        onAdminLogout={() => {
          setAuthToken('');
          setAuthRole(null);
          setAdminEmail('');
        }}
        onPublicReviewsChanged={fetchPublicReviews}
        onFlashSaleUpdated={() => {
          // Oferta única fixa — painel admin preservado sem alterar a landing page
        }}
        onShippingPackagesUpdated={(next) => {
          if (next?.packages) {
            setShippingPackages(next.packages);
          }
        }}
      />

      <CancelOrderModal
        open={cancelOrderOpen}
        whatsappUrl={generalWhatsappUrl}
        displayWhatsApp={displayWhatsApp}
        onClose={() => setCancelOrderOpen(false)}
      />

      <MyOrdersModal
        open={myOrdersOpen}
        whatsappUrl={generalWhatsappUrl}
        displayWhatsApp={displayWhatsApp}
        onClose={() => setMyOrdersOpen(false)}
        onRequestCancel={() => {
          setMyOrdersOpen(false);
          setCancelOrderOpen(true);
        }}
      />
    </>
  );
}
