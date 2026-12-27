import { FormEvent, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import QRCode from 'qrcode';
import { initHeroCanvas } from './webgl/heroCanvas';
import { initSpecsCanvas } from './webgl/specsCanvas';
import PixSettingsModal from './components/PixSettingsModal';
import MelhorEnvioModal from './components/MelhorEnvioModal';
import CustomerAccountModal from './components/CustomerAccountModal';
import AdminPanelModal from './components/AdminPanelModal';
import FlashSaleSection, { type FlashDeal } from './components/FlashSaleSection';
import ReviewsSection from './components/ReviewsSection';
import OrdersDrawer from './components/OrdersDrawer';
import { VoiceAssistantModal, VoiceHeroButton } from './components/VoiceAssistant';
import type {
  AuthRole,
  CustomerAddress,
  CustomerUser,
} from './types/auth';
import {
  EMPTY_REVIEW_STATS,
  loadLocalOrders,
  saveLocalOrders,
  type PublicReview,
  type ReviewStats,
  type StoredOrderSummary,
} from './types/reviews';
import {
  fetchPublicStoreConfig,
  formatDisplayPixKey,
  formatWhatsAppDigits,
  hasSavedStoreConfig,
  isValidPaymentUrl,
  loadStoreConfig,
  saveStoreConfig,
  type StorePaymentConfig,
} from './config/store';
import { buildPixPayload, normalizePixKey } from './utils/pix';

gsap.registerPlugin(ScrollTrigger);

type ProductId = 'veludo' | 'madeira';
type DrawerView = 'cart' | 'checkout' | 'confirmed';

interface KitOption {
  id: string;
  label: string;
  units: number;
  price: number;
  note: string;
  stackLayers: number;
}

interface ProductSpec {
  label: string;
  value: string;
}

interface ProductDef {
  id: ProductId;
  shortName: string;
  name: string;
  kicker: string;
  cardDesc: string;
  heroSub: string;
  image: string;
  dotColor: string;
  unitBasePrice: number;
  defaultKitId: string;
  kits: KitOption[];
  specs: ProductSpec[];
  previewNote: string;
}

interface BagItem {
  productId: ProductId;
  productName: string;
  image: string;
  kitId: string;
  label: string;
  units: number;
  price: number;
  qty: number;
}

interface PendingPixOrder {
  code: string;
  customerName: string;
  customerPhone: string;
  addressLine: string;
  city: string;
  subtotal: number;
  shipping: number;
  total: number;
  totalUnits: number;
  itemsSummary: string;
  pixPayload: string;
}

const PRODUCTS: ProductDef[] = [
  {
    id: 'veludo',
    shortName: 'Veludo Preto',
    name: 'Cabide de Veludo Preto',
    kicker: 'Perfil fino · Antiderrapante',
    cardDesc:
      'Revestimento aveludado macio que evita que camisas, seda e vestidos escorreguem, economizando espaço no varão.',
    heroSub:
      'Revestimento aveludado antiderrapante, gancho metálico com ponta arredondada, cavas para alças e barra inferior para calças. Um perfil fino que transforma o visual do seu guarda-roupa.',
    image: '/assets/cabide/cabide-hero.png',
    dotColor: '#1a1a18',
    unitBasePrice: 4.99,
    defaultKitId: 'veludo-20',
    kits: [
      {
        id: 'veludo-10',
        label: 'Kit 10 unidades',
        units: 10,
        price: 49.9,
        note: 'Ideal para uma gaveta ou arara',
        stackLayers: 2,
      },
      {
        id: 'veludo-20',
        label: 'Kit 20 unidades',
        units: 20,
        price: 89.9,
        note: 'Mais escolhido',
        stackLayers: 3,
      },
      {
        id: 'veludo-50',
        label: 'Kit 50 unidades',
        units: 50,
        price: 189.9,
        note: 'Closet completo',
        stackLayers: 4,
      },
      {
        id: 'veludo-100',
        label: 'Kit 100 unidades',
        units: 100,
        price: 349.9,
        note: 'Casal ou loja',
        stackLayers: 5,
      },
    ],
    specs: [
      { label: 'Acabamento', value: 'Veludo preto antiderrapante' },
      { label: 'Gancho', value: 'Metálico cromado com ponta arredondada' },
      { label: 'Indicado para', value: 'Camisas, seda, alcinhas e calças' },
      { label: 'Perfil', value: 'Ultrafino (~0,5 cm)' },
    ],
    previewNote: 'Preto veludo com gancho metálico cromado',
  },
  {
    id: 'madeira',
    shortName: 'Madeira Natural',
    name: 'Cabide de Madeira Natural',
    kicker: 'Madeira maciça · Estruturado',
    cardDesc:
      'Corpo encorpado em madeira natural lisa com verniz suave, cavas laterais, barra para calças e gancho cromado giratório.',
    heroSub:
      'Feito em madeira maciça natural para sustentar blazers, casacos, jaquetas e ternos com caimento firme, sem deformar os ombros das peças mais pesadas.',
    image: '/assets/cabide/cabide-madeira.png',
    dotColor: '#d99a4e',
    unitBasePrice: 9.9,
    defaultKitId: 'madeira-12',
    kits: [
      {
        id: 'madeira-6',
        label: 'Kit 6 unidades',
        units: 6,
        price: 54.9,
        note: 'Para casacos e blazers',
        stackLayers: 2,
      },
      {
        id: 'madeira-12',
        label: 'Kit 12 unidades',
        units: 12,
        price: 99.9,
        note: 'Mais escolhido',
        stackLayers: 3,
      },
      {
        id: 'madeira-24',
        label: 'Kit 24 unidades',
        units: 24,
        price: 189.9,
        note: 'Closet completo',
        stackLayers: 4,
      },
      {
        id: 'madeira-50',
        label: 'Kit 50 unidades',
        units: 50,
        price: 369.9,
        note: 'Casal ou loja',
        stackLayers: 5,
      },
    ],
    specs: [
      { label: 'Material', value: 'Madeira maciça natural envernizada' },
      { label: 'Gancho', value: 'Metálico cromado com ponta arredondada' },
      { label: 'Indicado para', value: 'Blazers, casacos, jaquetas e calças' },
      { label: 'Recursos', value: 'Cavas laterais e barra inferior firme' },
    ],
    previewNote: 'Madeira natural envernizada com gancho cromado',
  },
];

const FLASH_DEALS: FlashDeal[] = [
  {
    productId: 'veludo',
    kitId: 'veludo-20',
    name: 'Cabide de Veludo Preto',
    kitLabel: 'Kit 20 unidades',
    image: '/assets/cabide/cabide-hero.png',
    oldPrice: 119.9,
    price: 89.9,
    discountPct: 25,
    soldPct: 82,
    statusLabel: 'Restam poucos kits',
  },
  {
    productId: 'madeira',
    kitId: 'madeira-12',
    name: 'Cabide de Madeira Natural',
    kitLabel: 'Kit 12 unidades',
    image: '/assets/cabide/cabide-madeira.png',
    oldPrice: 129.9,
    price: 99.9,
    discountPct: 23,
    soldPct: 68,
    statusLabel: 'Vendendo rápido',
  },
];

const getProductById = (id: ProductId): ProductDef =>
  PRODUCTS.find((p) => p.id === id) ?? PRODUCTS[0];

interface ShowcaseStage {
  id: string;
  tab: string;
  step: string;
  src: string;
  alt: string;
  title: string;
  sub: string;
  note: string;
}

const SHOWCASE_STAGES_BY_MODEL: Record<ProductId, ShowcaseStage[]> = {
  veludo: [
    {
      id: 'veludo-gancho',
      tab: 'Gancho',
      step: '01 / 04',
      src: '/assets/cabide/cabide-hook.png',
      alt: 'Macro do gancho metálico cromado com ponta arredondada do cabide de veludo preto',
      title: 'Gancho metálico com ponta arredondada.',
      sub: 'Acabamento cromado giratório que desliza suavemente no varão e protege seus dedos e tecidos delicados.',
      note: 'Aço cromado · Giro 360° · Ponta polida',
    },
    {
      id: 'veludo-cavas',
      tab: 'Cavas',
      step: '02 / 04',
      src: '/assets/cabide/cabide-notches.png',
      alt: 'Detalhe ampliado da cava lateral revestida em veludo para segurar alças finas',
      title: 'Cavas precisas para alças finas.',
      sub: 'Entalhes laterais revestidos em veludo mantêm blusas, tops e vestidos de alcinha sempre no lugar.',
      note: 'Encaixe anatômico · Sem escorregar · Revestimento contínuo',
    },
    {
      id: 'veludo-textura',
      tab: 'Veludo',
      step: '03 / 04',
      src: '/assets/cabide/cabide-velvet.png',
      alt: 'Close da textura aveludada preta densa que evita que roupas de seda ou cetim escorreguem',
      title: 'Acabamento aveludado antiderrapante.',
      sub: 'Superfície macia e de alta aderência para camisas sociais, seda, cetim e malhas sem marcar os ombros.',
      note: 'Toque aveludado · Alta aderência · Protege tecidos leves',
    },
    {
      id: 'veludo-perfil',
      tab: 'Perfil fino',
      step: '04 / 04',
      src: '/assets/cabide/cabide-slim.png',
      alt: 'Vista lateral macro evidenciando a espessura ultrafina do cabide de veludo',
      title: 'Perfil fino que multiplica o espaço.',
      sub: 'Silhueta estreita e uniforme que libera até duas vezes mais área no varão sem abrir mão da firmeza.',
      note: 'Design ultrafino · Visual padronizado · Mais peças por varão',
    },
  ],
  madeira: [
    {
      id: 'madeira-gancho',
      tab: 'Gancho',
      step: '01 / 04',
      src: '/assets/cabide/cabide-madeira-gancho.png',
      alt: 'Macro do gancho metálico cromado giratório fixado no topo do cabide de madeira natural',
      title: 'Gancho metálico cromado reforçado.',
      sub: 'Ponta arredondada polida com giro 360° e fixação firme na madeira maciça para suportar casacos pesados.',
      note: 'Aço cromado · Giro 360° · Alta resistência',
    },
    {
      id: 'madeira-cavas',
      tab: 'Cavas',
      step: '02 / 04',
      src: '/assets/cabide/cabide-madeira-cava-loupe.png',
      alt: 'Detalhe ampliado da cava lateral esculpida na madeira natural envernizada',
      title: 'Cavas esculpidas na própria madeira.',
      sub: 'Entalhes laterais lisos e arredondados que seguram alças finas de vestidos e blusas sem puxar fios.',
      note: 'Acabamento liso · Sem farpas · Encaixe firme',
    },
    {
      id: 'madeira-textura',
      tab: 'Madeira',
      step: '03 / 04',
      src: '/assets/cabide/cabide-madeira-textura.png',
      alt: 'Close dos veios da madeira maciça natural envernizada no arco central do cabide',
      title: 'Madeira maciça natural envernizada.',
      sub: 'Corpo encorpado com junção precisa e verniz suave que preserva o caimento dos ombros de blazers e ternos.',
      note: 'Veios naturais · Verniz protetor · Estrutura robusta',
    },
    {
      id: 'madeira-barra',
      tab: 'Barra',
      step: '04 / 04',
      src: '/assets/cabide/cabide-madeira-barra-loupe.png',
      alt: 'Detalhe ampliado da barra inferior cilíndrica de madeira conectada ao canto do cabide',
      title: 'Barra inferior cilíndrica firme.',
      sub: 'Travessa robusta em madeira maciça ideal para pendurar calças sociais, saias e conjuntos sem vincar.',
      note: 'Encaixe reforçado · Suporte para calças · Durabilidade diária',
    },
  ],
};

const formatBRL = (value: number) =>
  value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [heroProductId, setHeroProductId] = useState<ProductId>('veludo');
  const [detailModel, setDetailModel] = useState<ProductId>('veludo');
  const [activeStage, setActiveStage] = useState<number>(0);
  const [splitPct, setSplitPct] = useState<number>(50);
  const [splitAnimate, setSplitAnimate] = useState<boolean>(false);
  const [videoPlaying, setVideoPlaying] = useState<boolean>(true);
  const [videoMuted, setVideoMuted] = useState<boolean>(true);

  const [showcaseModel, setShowcaseModel] = useState<ProductId>('veludo');
  const [woodAutoSpin, setWoodAutoSpin] = useState<boolean>(true);
  const [woodYaw, setWoodYaw] = useState<number>(0);

  const [selectedProductId, setSelectedProductId] = useState<ProductId>('veludo');
  const [selectedKitId, setSelectedKitId] = useState<string>('veludo-20');
  const [configQty, setConfigQty] = useState<number>(1);
  const [bag, setBag] = useState<BagItem[]>([]);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [drawerView, setDrawerView] = useState<DrawerView>('cart');

  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [customerZip, setCustomerZip] = useState<string>('');
  const [customerAddress, setCustomerAddress] = useState<string>('');
  const [customerCity, setCustomerCity] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<'pix' | 'card'>('pix');
  const [checkoutError, setCheckoutError] = useState<string>('');
  const [pendingOrder, setPendingOrder] = useState<PendingPixOrder | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedField, setCopiedField] = useState<'code' | 'key' | null>(null);

  const [storeConfig, setStoreConfig] = useState<StorePaymentConfig>(() =>
    loadStoreConfig()
  );
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [melhorEnvioOpen, setMelhorEnvioOpen] = useState<boolean>(false);
  const [accountOpen, setAccountOpen] = useState<boolean>(false);
  const [adminOpen, setAdminOpen] = useState<boolean>(false);
  const [authToken, setAuthToken] = useState<string>('');
  const [authRole, setAuthRole] = useState<AuthRole>(null);
  const [currentUser, setCurrentUser] = useState<CustomerUser | null>(null);
  const [userAddresses, setUserAddresses] = useState<CustomerAddress[]>([]);
  const [adminEmail, setAdminEmail] = useState<string>('');
  const [pendingResetToken, setPendingResetToken] = useState<string>('');
  const [voiceOpen, setVoiceOpen] = useState<boolean>(false);
  const [ordersOpen, setOrdersOpen] = useState<boolean>(false);
  const [orders, setOrders] = useState<StoredOrderSummary[]>(() =>
    loadLocalOrders()
  );
  const [reviews, setReviews] = useState<PublicReview[]>([]);
  const [reviewsStats, setReviewsStats] = useState<ReviewStats>(
    EMPTY_REVIEW_STATS
  );
  const [reviewsLoading, setReviewsLoading] = useState<boolean>(true);

  const heroCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const specsCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const heroStageRef = useRef<HTMLDivElement | null>(null);
  const tiltWrapRef = useRef<HTMLDivElement | null>(null);
  const shadowRef = useRef<HTMLDivElement | null>(null);
  const showcaseRef = useRef<HTMLElement | null>(null);
  const frameRefs = useRef<(HTMLElement | null)[]>([]);
  const bentoGridRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const isDraggingRef = useRef<boolean>(false);
  const woodDragRef = useRef<{ active: boolean; startX: number; startYaw: number }>({
    active: false,
    startX: 0,
    startYaw: 0,
  });
  const stageIdxRef = useRef<number>(0);
  const scrollTriggerRef = useRef<ScrollTrigger | null>(null);

  const heroProduct = getProductById(heroProductId);
  const activeStages = SHOWCASE_STAGES_BY_MODEL[detailModel];
  const selectedProduct = getProductById(selectedProductId);
  const selectedKit =
    selectedProduct.kits.find((k) => k.id === selectedKitId) ??
    selectedProduct.kits[1];
  const kitSavings = Math.max(
    0,
    selectedKit.units * selectedProduct.unitBasePrice - selectedKit.price
  );
  const unitPrice = selectedKit.price / selectedKit.units;

  const subtotal = bag.reduce((sum, item) => sum + item.price * item.qty, 0);
  const totalKits = bag.reduce((sum, item) => sum + item.qty, 0);
  const totalUnits = bag.reduce((sum, item) => sum + item.units * item.qty, 0);
  const shippingCost = 0;
  const orderTotal = subtotal;
  const pendingDeliveryCount = orders.filter(
    (o) => o.deliveryStatus === 'pending'
  ).length;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    if (hasSavedStoreConfig()) return;
    let cancelled = false;
    fetchPublicStoreConfig().then((remote) => {
      if (!cancelled && remote) {
        setStoreConfig(remote);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Restore HttpOnly cookie session securely on reload (token never stored in localStorage)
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

  // Capture password reset link token once and strip it from browser URL history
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

  // Pre-fill empty checkout fields from logged-in customer without overwriting user edits
  useEffect(() => {
    if (!currentUser || authRole !== 'customer') return;
    setCustomerName((prev) => prev || currentUser.fullName);
    setCustomerPhone(
      (prev) => prev || currentUser.phone || currentUser.phoneRaw
    );
    const defaultAddr =
      userAddresses.find((a) => a.isDefault) || userAddresses[0];
    if (defaultAddr) {
      setCustomerZip((prev) => prev || defaultAddr.cep);
      setCustomerAddress((prev) => {
        if (prev) return prev;
        const comp = defaultAddr.complement
          ? `, ${defaultAddr.complement}`
          : '';
        return `${defaultAddr.street}, ${defaultAddr.number}${comp} - ${defaultAddr.district}`;
      });
      setCustomerCity(
        (prev) => prev || `${defaultAddr.city} - ${defaultAddr.state}`
      );
    }
  }, [authRole, currentUser, userAddresses]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/reviews')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setReviews(Array.isArray(data.reviews) ? data.reviews : []);
          if (data.stats) setReviewsStats(data.stats as ReviewStats);
        }
      })
      .catch(() => {
        // Keep honest empty state on network failure
      })
      .finally(() => {
        if (!cancelled) setReviewsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!ordersOpen || orders.length === 0) return;
    let cancelled = false;
    Promise.all(
      orders.map((localOrder) =>
        fetch(`/api/orders/${encodeURIComponent(localOrder.code)}`)
          .then((res) => (res.ok ? res.json() : null))
          .then((data) => (data?.order ? (data.order as StoredOrderSummary) : localOrder))
          .catch(() => localOrder)
      )
    ).then((synced) => {
      if (!cancelled) {
        setOrders(synced);
        saveLocalOrders(synced);
      }
    });
    return () => {
      cancelled = true;
    };
    // Intentionally sync only when opening the drawer
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ordersOpen]);

  useEffect(() => {
    let cancelled = false;
    const payload = pendingOrder?.pixPayload ?? '';
    if (!payload) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(payload, {
      width: 420,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#141413', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [pendingOrder?.pixPayload]);

  // Regenerate Pix payload live if owner saves their key while an order is waiting
  useEffect(() => {
    if (!pendingOrder || !storeConfig.pixKey.trim()) return;
    const refreshedPayload = buildPixPayload({
      key: storeConfig.pixKey,
      keyType: storeConfig.pixKeyType,
      merchantName: storeConfig.merchantName,
      merchantCity: storeConfig.merchantCity,
      amount: pendingOrder.total,
      txid: pendingOrder.code,
    });
    if (refreshedPayload !== pendingOrder.pixPayload) {
      setPendingOrder((prev) =>
        prev ? { ...prev, pixPayload: refreshedPayload } : null
      );
    }
  }, [storeConfig, pendingOrder]);

  useEffect(() => {
    const prefersReduced = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;

    const cleanupHeroGl = initHeroCanvas(heroCanvasRef.current);

    let lenis: InstanceType<typeof Lenis> | null = null;
    let lenisTicker: ((time: number) => void) | null = null;
    if (!prefersReduced) {
      lenis = new Lenis({
        duration: 1.0,
        easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
        smoothWheel: true,
      });
      lenis.on('scroll', ScrollTrigger.update);
      lenisTicker = (time: number) => {
        lenis?.raf(time * 1000);
      };
      gsap.ticker.add(lenisTicker);
      gsap.ticker.lagSmoothing(0);
    }

    let targetRotX = 0;
    let targetRotY = 0;
    let curRotX = 0;
    let curRotY = 0;
    let velX = 0;
    let velY = 0;
    let tiltTicker: (() => void) | null = null;

    const heroStage = heroStageRef.current;
    const onHeroMove = (e: PointerEvent) => {
      if (!heroStage) return;
      const rect = heroStage.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      targetRotY = nx * 13;
      targetRotX = -ny * 9;
    };
    const onHeroLeave = () => {
      targetRotX = 0;
      targetRotY = 0;
    };

    if (heroStage && tiltWrapRef.current && !prefersReduced) {
      heroStage.addEventListener('pointermove', onHeroMove);
      heroStage.addEventListener('pointerleave', onHeroLeave);
      tiltTicker = () => {
        const ax = (targetRotX - curRotX) * 0.08;
        const ay = (targetRotY - curRotY) * 0.08;
        velX = (velX + ax) * 0.82;
        velY = (velY + ay) * 0.82;
        curRotX += velX;
        curRotY += velY;
        if (tiltWrapRef.current) {
          tiltWrapRef.current.style.transform = `rotateX(${curRotX.toFixed(2)}deg) rotateY(${curRotY.toFixed(2)}deg)`;
        }
        if (shadowRef.current) {
          shadowRef.current.style.transform = `translateX(${(-curRotY * 1.2).toFixed(1)}px) scale(${1 - Math.abs(curRotX) * 0.01})`;
        }
      };
      gsap.ticker.add(tiltTicker);
    }

    const gsapCtx = gsap.context(() => {
      if (prefersReduced) return;

      const frames = frameRefs.current.filter(
        (el): el is HTMLElement => el !== null
      );
      if (showcaseRef.current && frames.length === 4) {
        const tl = gsap.timeline({
          scrollTrigger: {
            trigger: showcaseRef.current,
            start: 'top top',
            end: '+=240%',
            pin: true,
            scrub: 0.6,
            onUpdate: (self: { progress: number }) => {
              const p = self.progress;
              let nextIdx = 0;
              if (p >= 0.82) nextIdx = 3;
              else if (p >= 0.54) nextIdx = 2;
              else if (p >= 0.26) nextIdx = 1;

              if (nextIdx !== stageIdxRef.current) {
                stageIdxRef.current = nextIdx;
                setActiveStage(nextIdx);
              }
            },
          },
        });
        scrollTriggerRef.current = tl.scrollTrigger ?? null;

        const wipeStarts = [0.22, 1.15, 2.08];
        frames.forEach((frame, i) => {
          if (i === 0) return;
          tl.fromTo(
            frame,
            { clipPath: 'inset(0 0 0 100%)' },
            { clipPath: 'inset(0 0 0 0%)', ease: 'none', duration: 0.65 },
            wipeStarts[i - 1]
          );
        });
        tl.set({}, {}, 3.1);
      }

      if (bentoGridRef.current) {
        gsap.from('.reveal-tile', {
          y: 22,
          opacity: 0,
          duration: 0.55,
          stagger: 0.08,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: bentoGridRef.current,
            start: 'top 84%',
            once: true,
          },
        });
      }
    });

    return () => {
      cleanupHeroGl();
      gsapCtx.revert();
      scrollTriggerRef.current = null;
      if (tiltTicker) gsap.ticker.remove(tiltTicker);
      if (lenisTicker) gsap.ticker.remove(lenisTicker);
      lenis?.destroy();
      heroStage?.removeEventListener('pointermove', onHeroMove);
      heroStage?.removeEventListener('pointerleave', onHeroLeave);
    };
  }, []);

  useEffect(() => {
    const cleanupSpecsGl = initSpecsCanvas(specsCanvasRef.current, showcaseModel);
    return () => cleanupSpecsGl();
  }, [showcaseModel]);

  useEffect(() => {
    if (showcaseModel !== 'madeira' || !woodAutoSpin) return;
    const prefersReduced = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;
    if (prefersReduced) return;

    let rafId = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(48, now - last);
      last = now;
      if (!woodDragRef.current.active) {
        setWoodYaw((prev) => (prev + dt * 0.042) % 360);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [showcaseModel, woodAutoSpin]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (voiceOpen) setVoiceOpen(false);
        else if (adminOpen) setAdminOpen(false);
        else if (accountOpen) setAccountOpen(false);
        else if (melhorEnvioOpen) setMelhorEnvioOpen(false);
        else if (settingsOpen) setSettingsOpen(false);
        else if (ordersOpen) setOrdersOpen(false);
        else if (drawerOpen) setDrawerOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [
    accountOpen,
    adminOpen,
    drawerOpen,
    melhorEnvioOpen,
    ordersOpen,
    settingsOpen,
    voiceOpen,
  ]);

  const selectStage = (idx: number) => {
    stageIdxRef.current = idx;
    setActiveStage(idx);
    const st = scrollTriggerRef.current;
    if (st) {
      const targetProgress = [0.02, 0.34, 0.64, 0.96][idx] ?? 0;
      const y = st.start + (st.end - st.start) * targetProgress;
      window.scrollTo({ top: y, behavior: 'smooth' });
    } else {
      frameRefs.current.forEach((frame, i) => {
        if (!frame) return;
        frame.style.clipPath =
          i <= idx ? 'inset(0 0 0 0%)' : 'inset(0 0 0 100%)';
      });
    }
  };

  const updateSplit = (pct: number, animate: boolean) => {
    setSplitAnimate(animate);
    setSplitPct(Math.max(0, Math.min(100, pct)));
  };

  const handleCompPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    isDraggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    updateSplit(((e.clientX - rect.left) / rect.width) * 100, false);
  };

  const handleCompPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    updateSplit(((e.clientX - rect.left) / rect.width) * 100, false);
  };

  const handleCompPointerUp = () => {
    isDraggingRef.current = false;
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

  const handleWoodPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    woodDragRef.current = {
      active: true,
      startX: e.clientX,
      startYaw: woodYaw,
    };
    setWoodAutoSpin(false);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleWoodPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!woodDragRef.current.active) return;
    const dx = e.clientX - woodDragRef.current.startX;
    setWoodYaw(woodDragRef.current.startYaw + dx * 0.65);
  };

  const handleWoodPointerUp = () => {
    woodDragRef.current.active = false;
  };

  const setWoodPresetAngle = (deg: number) => {
    setWoodAutoSpin(false);
    setWoodYaw(deg);
  };

  const selectProduct = (id: ProductId, scrollToConfig = false) => {
    const product = getProductById(id);
    setSelectedProductId(id);
    setSelectedKitId(product.defaultKitId);
    setConfigQty(1);
    if (scrollToConfig) {
      document.getElementById('kits')?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const addSelectedToBag = () => {
    setBag((prev) => {
      const idx = prev.findIndex(
        (item) =>
          item.productId === selectedProduct.id && item.kitId === selectedKit.id
      );
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], qty: next[idx].qty + configQty };
        return next;
      }
      return [
        ...prev,
        {
          productId: selectedProduct.id,
          productName: selectedProduct.name,
          image: selectedProduct.image,
          kitId: selectedKit.id,
          label: selectedKit.label,
          units: selectedKit.units,
          price: selectedKit.price,
          qty: configQty,
        },
      ];
    });
    setConfigQty(1);
    setDrawerView('cart');
    setDrawerOpen(true);
  };

  const handleClaimFlashDeal = (deal: FlashDeal) => {
    const product = getProductById(deal.productId);
    const kit = product.kits.find((k) => k.id === deal.kitId);
    if (!kit) return;

    setSelectedProductId(deal.productId);
    setSelectedKitId(deal.kitId);
    setBag((prev) => {
      const idx = prev.findIndex(
        (item) => item.productId === deal.productId && item.kitId === deal.kitId
      );
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], qty: next[idx].qty + 1 };
        return next;
      }
      return [
        ...prev,
        {
          productId: product.id,
          productName: product.name,
          image: product.image,
          kitId: kit.id,
          label: kit.label,
          units: kit.units,
          price: deal.price,
          qty: 1,
        },
      ];
    });
    setDrawerView('cart');
    setDrawerOpen(true);
  };

  const updateBagQty = (idx: number, delta: number) => {
    setBag((prev) => {
      const next = [...prev];
      const nextQty = next[idx].qty + delta;
      if (nextQty <= 0) {
        next.splice(idx, 1);
      } else {
        next[idx] = { ...next[idx], qty: nextQty };
      }
      return next;
    });
  };

  const handleSaveStoreConfig = (next: StorePaymentConfig) => {
    setStoreConfig(next);
    saveStoreConfig(next);
  };

  const copyToClipboard = (text: string, field: 'code' | 'key') => {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedField(field);
    window.setTimeout(() => {
      setCopiedField((cur) => (cur === field ? null : cur));
    }, 2000);
  };

  const upsertOrder = (nextOrder: StoredOrderSummary) => {
    setOrders((prev) => {
      const filtered = prev.filter((o) => o.code !== nextOrder.code);
      const updated = [nextOrder, ...filtered].slice(0, 20);
      saveLocalOrders(updated);
      return updated;
    });
  };

  const handleReviewPublished = (
    review: PublicReview,
    updatedOrder: StoredOrderSummary,
    nextStats: ReviewStats
  ) => {
    upsertOrder(updatedOrder);
    setReviews((prev) => [review, ...prev.filter((r) => r.id !== review.id)]);
    setReviewsStats(nextStats);
  };

  const handleSubmitOrder = (e: FormEvent) => {
    e.preventDefault();
    if (!customerName.trim() || !customerPhone.trim() || !customerAddress.trim()) {
      setCheckoutError('Preencha nome, telefone e endereço para gerar o Pix.');
      return;
    }
    setCheckoutError('');
    const codeNum = Math.floor(10000 + Math.random() * 89999);
    const code = `CB${codeNum}`;
    const cleanName = customerName.trim();
    const firstName = cleanName.split(/\s+/)[0] || 'Cliente';
    const cleanCity = customerCity.trim() || 'Não informado';
    const itemsSummary = bag
      .map((item) => `${item.qty}x ${item.productName} (${item.label})`)
      .join(', ');
    const pixPayload = storeConfig.pixKey.trim()
      ? buildPixPayload({
          key: storeConfig.pixKey,
          keyType: storeConfig.pixKeyType,
          merchantName: storeConfig.merchantName,
          merchantCity: storeConfig.merchantCity,
          amount: orderTotal,
          txid: code,
        })
      : '';

    const orderSnapshot: StoredOrderSummary = {
      code,
      firstName,
      city: cleanCity,
      items: bag.map((it) => ({
        productId: it.productId,
        productName: it.productName,
        kitId: it.kitId,
        label: it.label,
        units: it.units,
        qty: it.qty,
        price: it.price,
      })),
      total: orderTotal,
      createdAt: new Date().toISOString(),
      deliveryStatus: 'pending',
      receivedAt: null,
      reviewedProductIds: [],
    };

    // Persist order summary on backend (auto-linked to logged-in customer; guest checkout preserved)
    const orderHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (authToken) {
      orderHeaders.Authorization = `Bearer ${authToken}`;
    }
    const defaultAddr =
      authRole === 'customer'
        ? userAddresses.find((a) => a.isDefault) || userAddresses[0]
        : null;
    const recipientPayload = {
      name: cleanName,
      phone: customerPhone.trim(),
      email: authRole === 'customer' ? currentUser?.email || '' : '',
      document: authRole === 'customer' ? currentUser?.cpf || '' : '',
      address: defaultAddr?.street || customerAddress.trim(),
      number: defaultAddr?.number || '',
      complement: defaultAddr?.complement || '',
      district: defaultAddr?.district || '',
      city: defaultAddr?.city || cleanCity,
      stateAbbr: defaultAddr?.state || '',
      postalCode: customerZip.trim() || defaultAddr?.cep || '',
    };

    void fetch('/api/orders', {
      method: 'POST',
      credentials: 'include',
      headers: orderHeaders,
      body: JSON.stringify({
        code: orderSnapshot.code,
        firstName: orderSnapshot.firstName,
        city: orderSnapshot.city,
        items: orderSnapshot.items,
        total: orderSnapshot.total,
        recipient: recipientPayload,
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.order) {
          upsertOrder(data.order as StoredOrderSummary);
        }
      })
      .catch(() => {
        // Local snapshot stays available in Meus pedidos
      });

    upsertOrder(orderSnapshot);

    setPendingOrder({
      code,
      customerName: cleanName,
      customerPhone: customerPhone.trim(),
      addressLine: customerAddress.trim(),
      city: cleanCity,
      subtotal,
      shipping: 0,
      total: orderTotal,
      totalUnits,
      itemsSummary,
      pixPayload,
    });
    setCopiedField(null);
    setDrawerView('confirmed');
  };

  const openBag = () => {
    setDrawerView(pendingOrder && bag.length === 0 ? 'confirmed' : 'cart');
    setDrawerOpen(true);
  };

  const closeBag = () => {
    setDrawerOpen(false);
  };

  const resetForNewOrder = () => {
    setPendingOrder(null);
    setBag([]);
    setQrDataUrl('');
    setDrawerView('cart');
    setDrawerOpen(false);
  };

  const whatsappDigits = formatWhatsAppDigits(storeConfig.whatsapp);
  const whatsappUrl =
    pendingOrder && whatsappDigits
      ? `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(
          `Olá! Fiz o pedido #${pendingOrder.code} na CABIDE BOM.\n` +
            `Itens: ${pendingOrder.itemsSummary} (${pendingOrder.totalUnits} cabides)\n` +
            `Total: ${formatBRL(pendingOrder.total)}\n` +
            `Cliente: ${pendingOrder.customerName} (${pendingOrder.customerPhone})\n` +
            `Entrega: ${pendingOrder.addressLine} - ${pendingOrder.city}\n` +
            `Vou enviar o comprovante do Pix por aqui.`
        )}`
      : '';
  const hasPixKey = Boolean(storeConfig.pixKey.trim());
  const normalizedDisplayKey = hasPixKey
    ? formatDisplayPixKey(storeConfig.pixKey, storeConfig.pixKeyType)
    : '';
  const normalizedCopyKey = hasPixKey
    ? normalizePixKey(storeConfig.pixKey, storeConfig.pixKeyType)
    : '';
  const hasCardLink = isValidPaymentUrl(storeConfig.cardPaymentUrl);

  return (
    <>
      <header className="site-header" id="site-header">
        <div className="container header-inner">
          <a href="#hero" className="brand-wordmark">
            CABIDE BOM
          </a>

          <nav className="header-nav" aria-label="Navegação principal">
            <a href="#colecao" className="nav-link">
              Coleção
            </a>
            <a href="#detalhes" className="nav-link">
              Detalhes
            </a>
            <a href="#video" className="nav-link">
              Vídeo
            </a>
            <a href="#kits" className="nav-link">
              Kits
            </a>
            <a href="#avaliacoes" className="nav-link">
              Avaliações
            </a>
          </nav>

          <div className="header-actions-group">
            <button
              type="button"
              className="header-account-btn"
              onClick={() => setAccountOpen(true)}
              aria-label={
                authRole === 'customer' && currentUser
                  ? 'Abrir minha conta'
                  : 'Entrar ou criar conta'
              }
            >
              <span>
                {authRole === 'customer' && currentUser
                  ? currentUser.fullName.split(/\s+/)[0]
                  : 'Entrar'}
              </span>
            </button>

            <button
              type="button"
              className="header-orders-btn"
              onClick={() => setOrdersOpen(true)}
              aria-label={`Abrir meus pedidos${
                pendingDeliveryCount > 0
                  ? ` (${pendingDeliveryCount} aguardando confirmação)`
                  : ''
              }`}
            >
              <span>Pedidos</span>
              {pendingDeliveryCount > 0 && (
                <span className="header-orders-dot tabular">
                  {pendingDeliveryCount}
                </span>
              )}
            </button>

            <button
              type="button"
              className="header-action"
              onClick={openBag}
              aria-label={`Abrir sacola com ${totalKits} itens`}
            >
              <span>Sacola</span>
              <span className="header-action-count">({totalKits})</span>
            </button>
          </div>
        </div>
      </header>

      <main>
        {/* SEÇÃO 1: Hero Assimétrico */}
        <section id="hero" className="hero">
          <canvas
            ref={heroCanvasRef}
            className="hero-canvas"
            aria-hidden="true"
          />

          <div className="container hero-grid">
            <div className="hero-copy">
              <p className="hero-kicker">
                {heroProduct.name} · {heroProduct.kicker}
              </p>
              <h1 className="hero-title">
                Organização que começa pelo caimento.
              </h1>
              <p className="hero-sub">{heroProduct.heroSub}</p>

              <div className="hero-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => selectProduct(heroProduct.id, true)}
                >
                  Escolher kit
                </button>
                <a href="#colecao" className="btn btn-ghost">
                  Ver os 2 modelos
                </a>
              </div>

              <div className="hero-voice-row">
                <VoiceHeroButton onClick={() => setVoiceOpen(true)} />
              </div>

              <div className="hero-meta">
                <span>A partir de {formatBRL(49.9)}</span>
                <span aria-hidden="true">·</span>
                <span>Frete grátis para qualquer valor</span>
                <span aria-hidden="true">·</span>
                <span className="tabular">
                  CNPJ {storeConfig.pixKeyType === 'cnpj' && normalizedDisplayKey ? normalizedDisplayKey : '66.336.797/0001-00'}
                </span>
              </div>
            </div>

            <div className="hero-stage" ref={heroStageRef}>
              <div className="hero-stage-halo" aria-hidden="true" />
              <div className="hanger-tilt-wrap" ref={tiltWrapRef}>
                <img
                  src={heroProduct.image}
                  alt={`${heroProduct.name} CABIDE BOM com gancho metálico cromado e barra inferior`}
                  className="hanger-hero-img"
                  width={937}
                  height={503}
                />
              </div>
              <div className="hanger-shadow" ref={shadowRef} aria-hidden="true" />

              <div className="hero-controls">
                <div
                  className="segmented-control"
                  role="tablist"
                  aria-label="Selecionar modelo"
                >
                  {PRODUCTS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      role="tab"
                      aria-selected={heroProductId === p.id}
                      className={`seg-btn${heroProductId === p.id ? ' is-active' : ''}`}
                      onClick={() => setHeroProductId(p.id)}
                    >
                      <span
                        className="model-dot"
                        style={{ background: p.dotColor }}
                        aria-hidden="true"
                      />
                      <span>{p.shortName}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* OFERTA RELÂMPAGO estilo Shopee */}
        <FlashSaleSection deals={FLASH_DEALS} onClaimDeal={handleClaimFlashDeal} />

        {/* COLEÇÃO: Os 2 Modelos CABIDE BOM lado a lado */}
        <section id="colecao" className="collection-section">
          <div className="container">
            <h2 className="section-title">Dois modelos essenciais.</h2>
            <p className="section-sub">
              Combine veludo antiderrapante para peças leves com madeira maciça
              para casacos, blazers e ternos estruturados.
            </p>

            <div className="collection-grid">
              {PRODUCTS.map((product) => {
                const startPrice = product.kits[0].price;
                return (
                  <article key={product.id} className="product-card">
                    <div className="product-card-media">
                      <img
                        src={product.image}
                        alt={product.name}
                        className={`product-card-img is-${product.id}`}
                      />
                    </div>
                    <div className="product-card-body">
                      <span className="product-card-kicker">{product.kicker}</span>
                      <h3 className="product-card-title">{product.name}</h3>
                      <p className="product-card-desc">{product.cardDesc}</p>
                      <div className="product-card-footer">
                        <div className="product-card-pricing">
                          <span className="product-card-from">
                            A partir de ({product.kits[0].units} un)
                          </span>
                          <span className="product-card-price">
                            {formatBRL(startPrice)}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => selectProduct(product.id, true)}
                        >
                          Escolher kit
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* SEÇÃO 2: Capítulos de Detalhes Macro (Scroll Fixo) */}
        <section id="detalhes" ref={showcaseRef} className="showcase-pin">
          <div className="showcase-viewport">
            <div className="showcase-model-bar">
              <div
                className="segmented-control showcase-model-switch"
                role="tablist"
                aria-label="Escolher modelo para ver detalhes macro"
              >
                {PRODUCTS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    role="tab"
                    aria-selected={detailModel === p.id}
                    className={`seg-btn${detailModel === p.id ? ' is-active' : ''}`}
                    onClick={() => setDetailModel(p.id)}
                  >
                    <span
                      className="model-dot"
                      style={{ background: p.dotColor }}
                      aria-hidden="true"
                    />
                    <span>{p.shortName}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="showcase-frames">
              {activeStages.map((stage, i) => (
                <article
                  key={i}
                  ref={(el) => {
                    frameRefs.current[i] = el;
                  }}
                  className={`showcase-frame${i === 0 ? ' is-active' : ''}`}
                >
                  <div className="showcase-split">
                    <div className="showcase-text">
                      <p className="showcase-step">
                        {detailModel === 'madeira' ? 'Madeira Natural' : 'Veludo Preto'} · {stage.step}
                      </p>
                      <h2 className="caption-title">{stage.title}</h2>
                      <p className="caption-sub">{stage.sub}</p>
                      <p className="caption-note">{stage.note}</p>
                    </div>

                    <div className="showcase-media">
                      <div className="loupe-frame">
                        <img
                          src={stage.src}
                          alt={stage.alt}
                          className="loupe-img"
                          width={660}
                          height={660}
                        />
                      </div>
                    </div>
                  </div>
                </article>
              ))}
            </div>

            <div
              className="showcase-nav"
              role="tablist"
              aria-label={`Detalhes do cabide de ${detailModel === 'madeira' ? 'madeira natural' : 'veludo preto'}`}
            >
              {activeStages.map((stage, i) => (
                <button
                  key={stage.id}
                  type="button"
                  role="tab"
                  aria-selected={activeStage === i}
                  className={`stage-tab${activeStage === i ? ' is-active' : ''}`}
                  onClick={() => selectStage(i)}
                >
                  {stage.tab}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* SEÇÃO 3: Comparativo Interativo de Espaço no Varão */}
        <section id="comparativo" className="space-section">
          <div className="container space-grid">
            <div
              className="comparison-wrap"
              onPointerDown={handleCompPointerDown}
              onPointerMove={handleCompPointerMove}
              onPointerUp={handleCompPointerUp}
              onPointerCancel={handleCompPointerUp}
            >
              {/* Camada de fundo: cabides comuns grossos */}
              <div className="comparison-layer comparison-bulky">
                <div className="rail-header">
                  <span className="rail-header-title">Cabide comum grosso</span>
                  <span className="rail-header-count">10 peças / 60 cm</span>
                </div>
                <div className="rail-stage" aria-hidden="true">
                  <div className="rail-bar" />
                  <div className="rail-hooks">
                    {Array.from({ length: 10 }).map((_, i) => (
                      <div key={i} className="rail-item rail-item-bulky">
                        <div className="rail-hook-arc" />
                        <div className="rail-body" />
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rail-footer-bar">
                  <span>Arraste para comparar no mesmo varão</span>
                  <span className="tabular">~1,8 cm cada</span>
                </div>
              </div>

              {/* Camada revelada: perfil fino CABIDE BOM */}
              <div
                className="comparison-layer comparison-slim"
                style={{
                  clipPath: `inset(0 ${100 - splitPct}% 0 0)`,
                  transition: splitAnimate
                    ? 'clip-path 340ms var(--ease-out)'
                    : 'none',
                }}
              >
                <div className="rail-header">
                  <span className="rail-header-title">Perfil fino CABIDE BOM</span>
                  <span className="rail-header-count">25 peças / 60 cm</span>
                </div>
                <div className="rail-stage" aria-hidden="true">
                  <div className="rail-bar" />
                  <div className="rail-hooks">
                    {Array.from({ length: 25 }).map((_, i) => (
                      <div key={i} className="rail-item rail-item-slim">
                        <div className="rail-hook-arc" />
                        <div className="rail-body" />
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rail-footer-bar">
                  <span>Mesmo comprimento de varão</span>
                  <span className="tabular">~0,5 cm cada</span>
                </div>
              </div>

              <div
                className={`comparison-handle${
                  splitPct <= 2 || splitPct >= 98 ? ' is-edge' : ''
                }`}
                role="slider"
                tabIndex={0}
                aria-label="Comparar ocupação entre cabide comum e perfil fino CABIDE BOM"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(splitPct)}
                style={{
                  left: `clamp(22px, ${splitPct}%, calc(100% - 22px))`,
                  transition: splitAnimate
                    ? 'left 340ms var(--ease-out)'
                    : 'none',
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') updateSplit(splitPct - 10, true);
                  if (e.key === 'ArrowRight') updateSplit(splitPct + 10, true);
                }}
              >
                <div className="handle-line" />
                <div className="handle-knob">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M9 6L3 12L9 18M15 6L21 12L15 18"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>
              </div>
            </div>

            <div className="space-copy">
              <h2 className="section-title">Mais espaço no mesmo varão.</h2>
              <p className="section-sub">
                Enquanto cabides grossos de plástico ou madeira desperdiçam
                centímetros valiosos a cada peça, o perfil fino em veludo
                alinha todo o guarda-roupa em um único plano visual limpo.
              </p>

              <div
                className="segmented-control"
                role="tablist"
                aria-label="Alternar vista do comparativo"
              >
                <button
                  type="button"
                  role="tab"
                  className={`seg-btn${splitPct >= 95 ? ' is-active' : ''}`}
                  aria-selected={splitPct >= 95}
                  onClick={() => updateSplit(100, true)}
                >
                  Perfil fino CABIDE BOM
                </button>
                <button
                  type="button"
                  role="tab"
                  className={`seg-btn${splitPct <= 5 ? ' is-active' : ''}`}
                  aria-selected={splitPct <= 5}
                  onClick={() => updateSplit(0, true)}
                >
                  Cabide comum
                </button>
              </div>

              <div className="space-metrics">
                <div className="metric-item">
                  <span className="metric-value">2,5×</span>
                  <span className="metric-label">Capacidade no varão</span>
                </div>
                <div className="metric-item">
                  <span className="metric-value">0,5 cm</span>
                  <span className="metric-label">Perfil lateral fino</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SEÇÃO 4: Vídeo / Turntable 3D & Construção (Bento Assimétrico) */}
        <section id="video" className="bento-section">
          <div className="container">
            <div className="section-header-stack">
              <h2 className="section-title">Veja em todos os ângulos.</h2>
              <div className="bento-header-controls">
                <div
                  className="segmented-control"
                  role="tablist"
                  aria-label="Selecionar modelo para ver em todos os ângulos"
                >
                  {PRODUCTS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      role="tab"
                      aria-selected={showcaseModel === p.id}
                      className={`seg-btn${showcaseModel === p.id ? ' is-active' : ''}`}
                      onClick={() => setShowcaseModel(p.id)}
                    >
                      <span
                        className="model-dot"
                        style={{ background: p.dotColor }}
                        aria-hidden="true"
                      />
                      <span>{p.shortName}</span>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => selectProduct(showcaseModel, true)}
                >
                  Ver kits
                </button>
              </div>
            </div>

            <div className="bento-grid" ref={bentoGridRef}>
              {showcaseModel === 'veludo' ? (
                <>
                  <article className="bento-tile bento-tall reveal-tile">
                    <div className="bento-video-wrap">
                      <video
                        ref={videoRef}
                        src="/assets/aistudio/anuncio_cabide_veludo_77cf7c28.mp4"
                        className="bento-video"
                        autoPlay
                        loop
                        muted
                        playsInline
                        preload="metadata"
                        aria-label="Vídeo oficial do Cabide de Veludo Preto mostrando rotação e detalhes macro"
                      />
                    </div>
                    <div className="video-controls-bar">
                      <div>
                        <h3 className="bento-title">Apresentação do produto</h3>
                        <p style={{ fontSize: '13px', opacity: 0.85, marginTop: '2px' }}>
                          Rotação completa, gancho, cavas e acabamento
                        </p>
                      </div>
                      <div style={{ display: 'flex', gap: '8px' }}>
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
                    </div>
                  </article>

                  <article className="bento-tile bento-top reveal-tile">
                    <div className="bento-bar-media">
                      <img
                        src="/assets/cabide/cabide-hero.png"
                        alt="Close da barra inferior reta revestida em veludo para pendurar calças sem marcar"
                        className="bento-bar-img"
                      />
                    </div>
                    <div className="bento-footer">
                      <div>
                        <h3 className="bento-title">Barra inferior para calças</h3>
                        <p className="bento-sub">
                          Superfície reta revestida para conjuntos e saias
                        </p>
                      </div>
                    </div>
                  </article>

                  <article className="bento-tile bento-bottom reveal-tile">
                    <canvas
                      ref={specsCanvasRef}
                      className="specs-canvas"
                      aria-hidden="true"
                    />
                    <div className="bento-footer">
                      <div>
                        <h3 className="bento-title">Estrutura uniforme</h3>
                        <p className="bento-sub">
                          Equilíbrio leve com gancho giratório cromado
                        </p>
                      </div>
                      <span className="bento-spec-text">45 cm · 0,5 cm</span>
                    </div>
                  </article>
                </>
              ) : (
                <>
                  <article className="bento-tile bento-tall reveal-tile">
                    <div
                      className="turntable-wrap"
                      onPointerDown={handleWoodPointerDown}
                      onPointerMove={handleWoodPointerMove}
                      onPointerUp={handleWoodPointerUp}
                      onPointerCancel={handleWoodPointerUp}
                      aria-label="Visualização 3D interativa do Cabide de Madeira Natural — arraste para girar"
                    >
                      <span className="turntable-hint">Arraste para girar</span>
                      <div
                        className="turntable-model"
                        style={{
                          transform: `rotateX(-6deg) rotateY(${woodYaw.toFixed(1)}deg)`,
                        }}
                      >
                        {[-10, -8, -6, -4, -2, 0, 2, 4, 6, 8, 10].map((z) => (
                          <img
                            key={z}
                            src="/assets/cabide/cabide-madeira.png"
                            alt={z === 10 ? 'Cabide de Madeira Natural em rotação 3D' : ''}
                            aria-hidden={z !== 10}
                            className={`turntable-layer${
                              z === 10 ? ' turntable-layer-front' : ' turntable-layer-edge'
                            }`}
                            style={{ transform: `translateZ(${z}px)` }}
                          />
                        ))}
                      </div>
                      <div
                        className="turntable-shadow"
                        style={{
                          transform: `scaleX(${Math.max(
                            0.28,
                            Math.abs(Math.cos((woodYaw * Math.PI) / 180))
                          ).toFixed(2)})`,
                        }}
                        aria-hidden="true"
                      />
                    </div>
                    <div className="video-controls-bar">
                      <div>
                        <h3 className="bento-title">Madeira Natural 360°</h3>
                        <p style={{ fontSize: '13px', opacity: 0.85, marginTop: '2px' }}>
                          Espessura maciça, cavas e gancho cromado giratório
                        </p>
                      </div>
                      <div className="turntable-controls-row">
                        <button
                          type="button"
                          className={`video-ctrl-btn${!woodAutoSpin && Math.abs(woodYaw % 360) < 3 ? ' is-active' : ''}`}
                          onClick={() => setWoodPresetAngle(0)}
                        >
                          Frente
                        </button>
                        <button
                          type="button"
                          className={`video-ctrl-btn${!woodAutoSpin && Math.abs((woodYaw % 360) - 38) < 3 ? ' is-active' : ''}`}
                          onClick={() => setWoodPresetAngle(38)}
                        >
                          Diagonal
                        </button>
                        <button
                          type="button"
                          className={`video-ctrl-btn${!woodAutoSpin && Math.abs((woodYaw % 360) - 180) < 3 ? ' is-active' : ''}`}
                          onClick={() => setWoodPresetAngle(180)}
                        >
                          Costas
                        </button>
                        <button
                          type="button"
                          className="video-ctrl-btn"
                          onClick={() => setWoodAutoSpin((s) => !s)}
                        >
                          {woodAutoSpin ? 'Pausar' : 'Girar'}
                        </button>
                      </div>
                    </div>
                  </article>

                  <article className="bento-tile bento-top reveal-tile">
                    <div className="bento-bar-media">
                      <img
                        src="/assets/cabide/cabide-madeira-barra.png"
                        alt="Detalhe da barra inferior cilíndrica em madeira natural para calças e ternos"
                        className="bento-bar-img is-madeira"
                      />
                    </div>
                    <div className="bento-footer">
                      <div>
                        <h3 className="bento-title">Barra inferior em madeira</h3>
                        <p className="bento-sub">
                          Haste cilíndrica firme para calças sociais e conjuntos
                        </p>
                      </div>
                    </div>
                  </article>

                  <article className="bento-tile bento-bottom reveal-tile">
                    <canvas
                      ref={specsCanvasRef}
                      className="specs-canvas"
                      aria-hidden="true"
                    />
                    <div className="bento-footer">
                      <div>
                        <h3 className="bento-title">Corpo estruturado</h3>
                        <p className="bento-sub">
                          Ombros largos para blazers, casacos e jaquetas
                        </p>
                      </div>
                      <span className="bento-spec-text">44 cm · 1,2 cm</span>
                    </div>
                  </article>
                </>
              )}
            </div>
          </div>
        </section>

        {/* SEÇÃO 5: Configurador de Kits & Pedido */}
        <section id="kits" className="order-section">
          <div className="container order-grid">
            <div className="order-preview">
              <div
                className="order-stack"
                aria-label={`Visualização de ${selectedProduct.name} — ${selectedKit.label}`}
              >
                {Array.from({ length: selectedKit.stackLayers }).map((_, i) => {
                  const total = selectedKit.stackLayers;
                  const offset = total - 1 - i;
                  return (
                    <img
                      key={`${selectedProduct.id}-${i}`}
                      src={selectedProduct.image}
                      alt={
                        i === total - 1
                          ? `${selectedProduct.name} — ${selectedKit.label}`
                          : ''
                      }
                      aria-hidden={i < total - 1}
                      className="order-stack-img"
                      style={{
                        transform: `translate(${offset * 16}px, ${-offset * 12}px) scale(${1 - offset * 0.03})`,
                        opacity:
                          i === total - 1
                            ? 1
                            : Math.max(0.28, 0.72 - offset * 0.14),
                        zIndex: i + 1,
                      }}
                    />
                  );
                })}
              </div>
              <p className="order-preview-caption tabular">
                {selectedKit.label} · {selectedProduct.previewNote}
              </p>
            </div>

            <div className="order-panel">
              <p className="order-kicker">{selectedProduct.kicker} · Em estoque</p>
              <h2 className="section-title">{selectedProduct.name}</h2>

              <div className="config-group">
                <span className="config-label">Modelo</span>
                <div
                  className="segmented-control"
                  role="tablist"
                  aria-label="Selecionar modelo de cabide"
                >
                  {PRODUCTS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      role="tab"
                      aria-selected={selectedProduct.id === p.id}
                      className={`seg-btn${selectedProduct.id === p.id ? ' is-active' : ''}`}
                      onClick={() => selectProduct(p.id)}
                    >
                      <span
                        className="model-dot"
                        style={{ background: p.dotColor }}
                        aria-hidden="true"
                      />
                      <span>{p.shortName}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="order-price-row">
                {(() => {
                  const activeFlash = FLASH_DEALS.find(
                    (d) => d.productId === selectedProduct.id && d.kitId === selectedKit.id
                  );
                  return (
                    <>
                      <span className="order-price">
                        {formatBRL(selectedKit.price * configQty)}
                      </span>
                      {activeFlash && (
                        <>
                          <span className="flash-old-inline">
                            {formatBRL(activeFlash.oldPrice * configQty)}
                          </span>
                          <span className="flash-label-inline">
                            Oferta Relâmpago · -{activeFlash.discountPct}%
                          </span>
                        </>
                      )}
                    </>
                  );
                })()}
                <span className="order-unit-price tabular">
                  {formatBRL(unitPrice)} / unidade
                </span>
                {kitSavings > 0 && (
                  <span className="order-savings tabular">
                    Economize {formatBRL(kitSavings * configQty)}
                  </span>
                )}
              </div>

              <div className="config-group">
                <span className="config-label">Escolha o tamanho do kit</span>
                <div className="kit-grid" role="radiogroup" aria-label="Tamanho do kit">
                  {selectedProduct.kits.map((kit) => {
                    const active = selectedKit.id === kit.id;
                    return (
                      <button
                        key={kit.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`kit-option${active ? ' is-active' : ''}`}
                        onClick={() => setSelectedKitId(kit.id)}
                      >
                        <div className="kit-option-top">
                          <span className="kit-option-name">{kit.label}</span>
                          <span className="kit-option-price">
                            {formatBRL(kit.price)}
                          </span>
                        </div>
                        <span className="kit-option-sub">{kit.note}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="config-group">
                <span className="config-label">Quantidade de kits</span>
                <div className="qty-control-row">
                  <div className="qty-stepper">
                    <button
                      type="button"
                      className="qty-stepper-btn"
                      aria-label="Diminuir quantidade de kits"
                      onClick={() => setConfigQty((q) => Math.max(1, q - 1))}
                    >
                      −
                    </button>
                    <span className="qty-stepper-val">{configQty}</span>
                    <button
                      type="button"
                      className="qty-stepper-btn"
                      aria-label="Aumentar quantidade de kits"
                      onClick={() => setConfigQty((q) => q + 1)}
                    >
                      +
                    </button>
                  </div>
                  <span className="order-unit-price tabular">
                    Total de {selectedKit.units * configQty} cabides
                  </span>
                </div>
              </div>

              <div className="spec-list">
                {selectedProduct.specs.map((spec) => (
                  <div key={spec.label} className="spec-row">
                    <span className="spec-key">{spec.label}</span>
                    <span className="spec-val">{spec.value}</span>
                  </div>
                ))}
                <div className="spec-row">
                  <span className="spec-key">Pagamento</span>
                  <span className="spec-val">
                    {hasCardLink ? 'Pix direto ou cartão / boleto' : 'Pix direto (CNPJ)'}
                  </span>
                </div>
              </div>

              <button
                type="button"
                className="btn btn-primary btn-full"
                onClick={addSelectedToBag}
              >
                Adicionar à sacola — {formatBRL(selectedKit.price * configQty)}
              </button>
              <p className="order-trust">
                Frete grátis para qualquer valor em todo o Brasil · Envio imediato
              </p>

              <div
                className="guarantee-seal"
                role="region"
                aria-label="Selo de garantia de satisfação e durabilidade"
              >
                <div className="guarantee-seal-badge" aria-hidden="true">
                  <svg
                    viewBox="0 0 48 48"
                    width="44"
                    height="44"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <circle
                      cx="24"
                      cy="24"
                      r="22"
                      stroke="currentColor"
                      strokeWidth="1.25"
                      strokeDasharray="2.5 2.5"
                      opacity="0.55"
                    />
                    <path
                      d="M24 9.5L35 13.8V23.2C35 30.3 30.2 36.2 24 38.5C17.8 36.2 13 30.3 13 23.2V13.8L24 9.5Z"
                      fill="currentColor"
                      fillOpacity="0.12"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M19.2 23.8L22.5 27.1L29 20.6"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>

                <div className="guarantee-seal-body">
                  <div className="guarantee-seal-head">
                    <span className="guarantee-seal-title">
                      Garantia de Satisfação e Durabilidade
                    </span>
                    <span className="guarantee-seal-verified">Selo verificado</span>
                  </div>
                  <p className="guarantee-seal-desc">
                    Compre com tranquilidade: se não amar seus cabides, devolvemos seu dinheiro.
                    Estrutura reforçada feita para durar no dia a dia.
                  </p>
                  <div className="guarantee-seal-meta">
                    <div className="guarantee-meta-item">
                      <span className="guarantee-meta-val tabular">30 dias</span>
                      <span className="guarantee-meta-label">Satisfação garantida</span>
                    </div>
                    <div className="guarantee-meta-sep" aria-hidden="true" />
                    <div className="guarantee-meta-item">
                      <span className="guarantee-meta-val tabular">90 dias</span>
                      <span className="guarantee-meta-label">Contra defeitos de fábrica</span>
                    </div>
                    <div className="guarantee-meta-sep" aria-hidden="true" />
                    <div className="guarantee-meta-item">
                      <span className="guarantee-meta-val tabular">100%</span>
                      <span className="guarantee-meta-label">Troca sem burocracia</span>
                    </div>
                  </div>
                  <p className="guarantee-seal-cnpj tabular">
                    Loja oficial verificada · CNPJ{' '}
                    {storeConfig.pixKeyType === 'cnpj' && normalizedDisplayKey
                      ? normalizedDisplayKey
                      : '66.336.797/0001-00'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SEÇÃO 6: Avaliações Reais (liberadas após confirmação de entrega) */}
        <ReviewsSection
          reviews={reviews}
          stats={reviewsStats}
          loading={reviewsLoading}
          onOpenOrders={() => setOrdersOpen(true)}
        />
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <div className="footer-left">
            <span className="footer-brand">CABIDE BOM</span>
            <span>Veludo Preto e Madeira Natural</span>
            <span className="footer-cnpj tabular">
              CNPJ{' '}
              {storeConfig.pixKeyType === 'cnpj' && normalizedDisplayKey
                ? normalizedDisplayKey
                : '66.336.797/0001-00'}
            </span>
          </div>
          <div className="footer-right">
            <button
              type="button"
              className="footer-config-btn"
              onClick={() => setAdminOpen(true)}
            >
              Painel Admin
            </button>
            <button
              type="button"
              className="footer-config-btn"
              onClick={() => setMelhorEnvioOpen(true)}
            >
              Calcular frete
            </button>
            <button
              type="button"
              className="footer-config-btn"
              onClick={() => setSettingsOpen(true)}
            >
              {hasPixKey ? 'Pix configurado' : 'Configurar Pix'}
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

      {/* Barra fixa inferior compacta apenas no mobile (60px) */}
      <div className="mobile-buy-bar">
        <div className="mobile-buy-info">
          <span className="mobile-buy-name">
            {selectedProduct.shortName} · {selectedKit.units} un
          </span>
          <span className="mobile-buy-price">
            {formatBRL(selectedKit.price * configQty)}
          </span>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={addSelectedToBag}
        >
          Adicionar
        </button>
      </div>

      {/* Sacola Lateral & Finalização */}
      <div
        className="drawer-backdrop"
        hidden={!drawerOpen}
        onClick={closeBag}
      />
      <aside
        className="bag-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-title"
        hidden={!drawerOpen}
      >
        <div className="drawer-header">
          <h2 id="drawer-title" className="drawer-title">
            {drawerView === 'cart'
              ? 'Sacola'
              : drawerView === 'checkout'
              ? 'Dados de entrega'
              : paymentMethod === 'pix'
              ? 'Pagamento via Pix'
              : 'Cartão / Boleto'}
          </h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="Fechar sacola"
            onClick={closeBag}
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

        {drawerView === 'cart' && bag.length > 0 && (
          <div className="shipping-bar-wrap">
            <span>Frete grátis liberado para qualquer valor em todo o Brasil.</span>
            <div className="shipping-track">
              <div className="shipping-fill" style={{ width: '100%' }} />
            </div>
          </div>
        )}

        <div className="drawer-body">
          {drawerView === 'cart' && bag.length === 0 && (
            <div className="drawer-empty">
              <p>Sua sacola está vazia.</p>
              <a
                href="#kits"
                className="btn btn-primary"
                onClick={closeBag}
              >
                Escolher um kit
              </a>
            </div>
          )}

          {drawerView === 'cart' &&
            bag.map((item, idx) => (
              <div key={`${item.productId}-${item.kitId}`} className="bag-item">
                <img
                  src={item.image}
                  alt={item.productName}
                  className="bag-item-thumb"
                />
                <div className="bag-item-info">
                  <div className="bag-item-name">{item.productName}</div>
                  <div className="bag-item-meta tabular">
                    {item.label} ({item.units * item.qty} un no total)
                  </div>
                  <div className="bag-item-row">
                    <div className="bag-qty-row">
                      <button
                        type="button"
                        className="qty-btn"
                        aria-label="Remover um kit"
                        onClick={() => updateBagQty(idx, -1)}
                      >
                        −
                      </button>
                      <span className="bag-qty">{item.qty}</span>
                      <button
                        type="button"
                        className="qty-btn"
                        aria-label="Adicionar um kit"
                        onClick={() => updateBagQty(idx, 1)}
                      >
                        +
                      </button>
                    </div>
                    <span className="bag-item-subtotal">
                      {formatBRL(item.price * item.qty)}
                    </span>
                  </div>
                </div>
              </div>
            ))}

          {drawerView === 'checkout' && (
            <form
              id="checkout-form"
              className="checkout-form"
              onSubmit={handleSubmitOrder}
            >
              <div className="field-group">
                <label className="field-label" htmlFor="buyer-name">
                  Nome completo
                </label>
                <input
                  id="buyer-name"
                  type="text"
                  className="field-input"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Ex: Mariana Souza"
                  required
                />
              </div>

              <div className="field-row">
                <div className="field-group">
                  <label className="field-label" htmlFor="buyer-phone">
                    WhatsApp / Telefone
                  </label>
                  <input
                    id="buyer-phone"
                    type="tel"
                    className="field-input"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="(11) 99999-0000"
                    required
                  />
                </div>
                <div className="field-group">
                  <div className="admin-detail-head">
                    <label className="field-label" htmlFor="buyer-zip">
                      CEP
                    </label>
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => setMelhorEnvioOpen(true)}
                    >
                      Consultar prazo
                    </button>
                  </div>
                  <input
                    id="buyer-zip"
                    type="text"
                    className="field-input"
                    value={customerZip}
                    onChange={(e) => setCustomerZip(e.target.value)}
                    placeholder="00000-000"
                  />
                </div>
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="buyer-address">
                  Endereço de entrega
                </label>
                <input
                  id="buyer-address"
                  type="text"
                  className="field-input"
                  value={customerAddress}
                  onChange={(e) => setCustomerAddress(e.target.value)}
                  placeholder="Rua, número e complemento"
                  required
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="buyer-city">
                  Cidade / UF
                </label>
                <input
                  id="buyer-city"
                  type="text"
                  className="field-input"
                  value={customerCity}
                  onChange={(e) => setCustomerCity(e.target.value)}
                  placeholder="São Paulo - SP"
                />
              </div>

              {checkoutError && (
                <p className="checkout-error" role="alert">
                  {checkoutError}
                </p>
              )}
            </form>
          )}

          {drawerView === 'confirmed' && pendingOrder && (
            <div className="pix-panel">
              <div className="pix-status-row">
                <span className="confirmed-code">Pedido #{pendingOrder.code}</span>
                <span>
                  {paymentMethod === 'pix'
                    ? hasPixKey
                      ? 'Aguardando Pix'
                      : 'Pix não configurado'
                    : hasCardLink
                    ? 'Aguardando pagamento'
                    : 'Link pendente'}
                </span>
              </div>

              <div
                className="segmented-control"
                role="tablist"
                aria-label="Forma de pagamento"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={paymentMethod === 'pix'}
                  className={`seg-btn${paymentMethod === 'pix' ? ' is-active' : ''}`}
                  onClick={() => setPaymentMethod('pix')}
                >
                  Pix instantâneo
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={paymentMethod === 'card'}
                  className={`seg-btn${paymentMethod === 'card' ? ' is-active' : ''}`}
                  onClick={() => setPaymentMethod('card')}
                >
                  Cartão / Boleto
                </button>
              </div>

              {paymentMethod === 'pix' ? (
                hasPixKey ? (
                  <>
                    <div className="pix-qr-card">
                      {qrDataUrl && (
                        <img
                          src={qrDataUrl}
                          alt={`QR Code Pix do pedido ${pendingOrder.code}`}
                          className="pix-qr-img"
                        />
                      )}
                      <span className="pix-amount">
                        {formatBRL(pendingOrder.total)}
                      </span>
                      <span className="pix-merchant">
                        {storeConfig.merchantName} · {storeConfig.merchantCity}
                      </span>
                    </div>

                    <div className="pix-code-box">
                      <label className="field-label" htmlFor="pix-copy-paste">
                        Pix Copia e Cola (cai direto na conta do CNPJ)
                      </label>
                      <textarea
                        id="pix-copy-paste"
                        className="pix-code-input"
                        rows={3}
                        readOnly
                        value={pendingOrder.pixPayload}
                      />
                      <button
                        type="button"
                        className="btn btn-primary btn-full"
                        onClick={() => copyToClipboard(pendingOrder.pixPayload, 'code')}
                      >
                        {copiedField === 'code'
                          ? 'Código Pix copiado'
                          : 'Copiar código Pix'}
                      </button>
                      <div className="pix-key-row">
                        <span className="pix-key-val">
                          {storeConfig.pixKeyType.toUpperCase()}: {normalizedDisplayKey}
                        </span>
                        <button
                          type="button"
                          className="link-btn"
                          onClick={() => copyToClipboard(normalizedCopyKey, 'key')}
                        >
                          {copiedField === 'key' ? 'Copiado' : 'Copiar chave'}
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="pix-notice">
                    <strong>Configure sua chave Pix para liberar o pagamento.</strong>
                    <button
                      type="button"
                      className="btn btn-primary btn-full"
                      onClick={() => setSettingsOpen(true)}
                    >
                      Configurar chave Pix agora
                    </button>
                  </div>
                )
              ) : hasCardLink ? (
                <div className="pix-notice">
                  <strong>Pagamento seguro por cartão ou boleto</strong>
                  <p>
                    Você será direcionado ao link oficial de pagamento da loja
                    para concluir {formatBRL(pendingOrder.total)}.
                  </p>
                  <a
                    href={storeConfig.cardPaymentUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-primary btn-full"
                  >
                    Pagar {formatBRL(pendingOrder.total)} com cartão / boleto
                  </a>
                </div>
              ) : (
                <div className="pix-notice">
                  <strong>Cartão e boleto ainda sem link cadastrado.</strong>
                  <p>
                    Por enquanto, o recebimento direto na conta do CNPJ{' '}
                    <span className="tabular">{normalizedDisplayKey}</span> está
                    ativo via Pix instantâneo. Para habilitar cartão e boleto na
                    mesma conta, cadastre um link do Mercado Pago, Asaas,
                    InfinitePay ou PagBank nas configurações.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary btn-full"
                    onClick={() => setPaymentMethod('pix')}
                  >
                    Pagar agora via Pix
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-full"
                    onClick={() => setSettingsOpen(true)}
                  >
                    Adicionar link de cartão / boleto
                  </button>
                </div>
              )}

              <div className="confirmed-summary">
                <div className="drawer-summary-line">
                  <span>Itens</span>
                  <span>{pendingOrder.itemsSummary}</span>
                </div>
                <div className="drawer-summary-line">
                  <span>Destino</span>
                  <span>{pendingOrder.city}</span>
                </div>
                <div className="drawer-summary-line">
                  <span>Frete</span>
                  <span className="tabular">Grátis</span>
                </div>
              </div>

              <button
                type="button"
                className="btn btn-primary btn-full"
                onClick={() => {
                  setDrawerOpen(false);
                  setOrdersOpen(true);
                }}
              >
                Acompanhar e confirmar recebimento
              </button>

              {whatsappUrl && (
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-ghost btn-full"
                >
                  Enviar comprovante no WhatsApp
                </a>
              )}

              <button
                type="button"
                className="link-btn"
                onClick={resetForNewOrder}
              >
                Concluir e limpar sacola
              </button>
            </div>
          )}
        </div>

        {drawerView === 'cart' && bag.length > 0 && (
          <div className="drawer-footer">
            <div className="drawer-summary-line">
              <span>Total de peças</span>
              <span className="tabular">{totalUnits} cabides</span>
            </div>
            <div className="drawer-summary-line">
              <span>Frete</span>
              <span className="tabular">Grátis</span>
            </div>
            <div className="drawer-total-row">
              <span>Total</span>
              <span className="drawer-total">{formatBRL(orderTotal)}</span>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-full"
              onClick={() => setDrawerView('checkout')}
            >
              Continuar para entrega
            </button>
          </div>
        )}

        {drawerView === 'checkout' && (
          <div className="drawer-footer">
            <div className="drawer-total-row">
              <span>Total a pagar</span>
              <span className="drawer-total">{formatBRL(orderTotal)}</span>
            </div>
            <button
              type="submit"
              form="checkout-form"
              className="btn btn-primary btn-full"
            >
              {hasPixKey ? 'Gerar pagamento Pix' : 'Revisar pagamento Pix'}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-full"
              onClick={() => setDrawerView('cart')}
            >
              Voltar à sacola
            </button>
          </div>
        )}
      </aside>

      <PixSettingsModal
        open={settingsOpen}
        config={storeConfig}
        onSave={handleSaveStoreConfig}
        onClose={() => setSettingsOpen(false)}
      />

      <VoiceAssistantModal
        open={voiceOpen}
        onClose={() => setVoiceOpen(false)}
      />

      <OrdersDrawer
        open={ordersOpen}
        orders={orders}
        onClose={() => setOrdersOpen(false)}
        onOrderUpdated={upsertOrder}
        onReviewPublished={handleReviewPublished}
      />

      <MelhorEnvioModal
        open={melhorEnvioOpen}
        onClose={() => setMelhorEnvioOpen(false)}
        bagItems={bag.map((it) => ({
          productId: it.productId,
          kitId: it.kitId,
          qty: it.qty,
          units: it.units,
          price: it.price,
        }))}
        defaultPostalCode={customerZip}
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
        onOpenOrdersDrawer={(linkedOrders) => {
          if (linkedOrders && linkedOrders.length > 0) {
            linkedOrders.forEach((ord) => upsertOrder(ord));
          }
          setOrdersOpen(true);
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
      />
    </>
  );
}
