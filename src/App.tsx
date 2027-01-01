import { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { initHeroCanvas } from './webgl/heroCanvas';
import { initSpecsCanvas } from './webgl/specsCanvas';
import CustomerAccountModal from './components/CustomerAccountModal';
import AdminPanelModal from './components/AdminPanelModal';
import FlashSaleSection, { type FlashDeal } from './components/FlashSaleSection';
import ReviewsSection from './components/ReviewsSection';
import ReviewModal from './components/ReviewModal';
import BagDrawer, { type BagItem } from './components/BagDrawer';
import CancelOrderModal from './components/CancelOrderModal';
import MyOrdersModal from './components/MyOrdersModal';
import { VoiceAssistantModal, VoiceHeroButton } from './components/VoiceAssistant';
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
  FlashSaleConfig,
  ShippingPackageSpec,
  ShippingPackagesPayload,
  WhatsAppClickProduct,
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
import madeiraEmUsoImg from './assets/images/madeira_em_uso_1798497792002.jpg';

gsap.registerPlugin(ScrollTrigger);

type ProductId = 'veludo' | 'madeira' | 'plastico' | 'infantil';
type InfantilColor = 'rosa' | 'branco';

const INFANTIL_COLOR_OPTIONS: Array<{
  id: InfantilColor;
  label: string;
  name: string;
  image: string;
  swatch: string;
  alt: string;
}> = [
  {
    id: 'rosa',
    label: 'ROSA',
    name: 'Rosa',
    image: '/assets/cabide/cabide-infantil-rosa.png',
    swatch: '#ff8fbe',
    alt: 'Cabide infantil rosa CABIDE BOM com encaixes laterais para alças e barra inferior reta',
  },
  {
    id: 'branco',
    label: 'BRANCO',
    name: 'Branco',
    image: '/assets/cabide/cabide-infantil-branco.png',
    swatch: '#f4f6fa',
    alt: 'Cabide infantil branco CABIDE BOM com encaixes laterais para alças e barra inferior reta',
  },
];

const getInfantilColorOption = (color: InfantilColor) =>
  INFANTIL_COLOR_OPTIONS.find((c) => c.id === color) ?? INFANTIL_COLOR_OPTIONS[0];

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
    defaultKitId: 'veludo-10',
    kits: [
      {
        id: 'veludo-10',
        label: 'Kit 10 unidades',
        units: 10,
        price: 49.9,
        note: 'Ideal para uma gaveta ou arara',
        stackLayers: 2,
      },
    ],
    specs: [
      { label: 'Acabamento', value: 'Veludo preto antiderrapante' },
      { label: 'Gancho', value: 'Metálico cromado com ponta arredondada' },
      { label: 'Indicado para', value: 'Camisas, seda, alcinhas e calças' },
      { label: 'Perfil', value: 'Ultrafino (~0,5 cm)' },
      { label: 'Frete', value: 'Frete grátis para todo o Brasil' },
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
    unitBasePrice: 8.49,
    defaultKitId: 'madeira-10',
    kits: [
      {
        id: 'madeira-10',
        label: 'Kit 10 unidades',
        units: 10,
        price: 84.9,
        note: 'Para casacos e blazers',
        stackLayers: 2,
      },
    ],
    specs: [
      { label: 'Material', value: 'Madeira maciça natural envernizada' },
      { label: 'Gancho', value: 'Metálico cromado com ponta arredondada' },
      { label: 'Indicado para', value: 'Blazers, casacos, jaquetas e calças' },
      { label: 'Recursos', value: 'Cavas laterais e barra inferior firme' },
      { label: 'Frete', value: 'Frete grátis para todo o Brasil' },
    ],
    previewNote: 'Madeira natural envernizada com gancho cromado',
  },
  {
    id: 'plastico',
    shortName: 'Plástico Preto',
    name: 'Cabide de Plástico Preto',
    kicker: 'Uso diário',
    dotColor: '#2c2c2b',
    cardDesc:
      'Leve e prático para o dia a dia, com acabamento fosco, gancho curvo, barra inferior reta e encaixes laterais para alças.',
    heroSub:
      'Leve e prático, indicado para roupas leves, como camisas e camisetas. Cor preta em acabamento fosco, com gancho curvo na mesma cor, barra inferior reta para calças e saias e encaixes laterais para alças.',
    image: '/assets/cabide/cabide-plastico.png',
    unitBasePrice: 1.495,
    defaultKitId: 'plastico-20',
    kits: [
      {
        id: 'plastico-20',
        label: 'Kit 20 unidades',
        units: 20,
        price: 29.9,
        note: 'Mais econômico',
        stackLayers: 3,
      },
    ],
    specs: [
      { label: 'Perfil', value: 'Leve e prático para uso diário' },
      { label: 'Acabamento', value: 'Plástico preto fosco com gancho curvo' },
      { label: 'Indicado para', value: 'Roupas leves, como camisas e camisetas' },
      { label: 'Recursos', value: 'Barra inferior reta e encaixes laterais para alças' },
      { label: 'Frete', value: 'Frete grátis em SP e 40% de desconto fora de SP' },
    ],
    previewNote: 'Plástico preto fosco com gancho curvo e barra reta',
  },
  {
    id: 'infantil',
    shortName: 'Infantil',
    name: 'Cabides Infantis',
    kicker: 'Roupas infantis · Rosa e Branco',
    dotColor: '#ff8fbe',
    cardDesc:
      'Leve e prático para organizar roupas infantis do dia a dia, disponível nas cores Rosa e Branco com encaixes laterais e barra reta.',
    heroSub:
      'Pensado para organizar roupas infantis com leveza e praticidade. Disponível nas cores Rosa e Branco, com encaixes laterais para alças e barra inferior reta.',
    image: '/assets/cabide/cabide-infantil-rosa.png',
    unitBasePrice: 1.495,
    defaultKitId: 'infantil-20',
    kits: [
      {
        id: 'infantil-20',
        label: 'Kit 20 unidades',
        units: 20,
        price: 29.9,
        note: 'Mais econômico',
        stackLayers: 1,
      },
    ],
    specs: [
      { label: 'Perfil', value: 'Leve e prático para roupas infantis' },
      { label: 'Cores', value: 'Rosa e Branco' },
      { label: 'Recursos', value: 'Encaixes laterais para alças e barra inferior reta' },
      { label: 'Frete', value: 'Frete grátis em SP e 40% de desconto fora de SP' },
    ],
    previewNote: 'Cores Rosa e Branco com barra reta e encaixes laterais',
  },
];

const FLASH_DEALS: FlashDeal[] = [
  {
    productId: 'plastico',
    kitId: 'plastico-20',
    name: 'Cabide de Plástico Preto',
    kitLabel: 'Kit 20 unidades',
    image: '/assets/cabide/cabide-plastico.png',
    price: 29.9,
    oldPrice: null,
    discountPct: 0,
    description: 'Leve e prático, para roupas leves.',
    unitNote: 'Menos de R$ 1,50 cada',
    stackLayers: 3,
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
  plastico: [
    {
      id: 'plastico-gancho',
      tab: 'Gancho',
      step: '01 / 04',
      src: '/assets/aistudio/Gemini_Generated_Image_a9e0726602e4a155_09888d5a.jpeg',
      alt: 'Close do gancho curvo em plástico preto fosco do cabide CABIDE BOM',
      title: 'Gancho curvo na mesma cor.',
      sub: 'Design simples e uniforme em plástico preto fosco, pronto para organizar o varão no dia a dia.',
      note: 'Acabamento fosco · Visual limpo · Uso diário',
    },
    {
      id: 'plastico-encaixes',
      tab: 'Encaixes',
      step: '02 / 04',
      src: '/assets/aistudio/Gemini_Generated_Image_a9e0726602e4a155__1__74ffe637.jpeg',
      alt: 'Detalhe dos encaixes laterais no ombro e na ponta da barra do cabide de plástico preto',
      title: 'Encaixes laterais para alças.',
      sub: 'Pequenos encaixes nos ombros e nas pontas laterais que ajudam a manter alcinhas e peças leves no lugar.',
      note: 'Um encaixe de cada lado · Ideal para alcinhas',
    },
    {
      id: 'plastico-leveza',
      tab: 'Em uso',
      step: '03 / 04',
      src: '/assets/aistudio/Gemini_Generated_Image_5d290af9f6dfe636_0e6e988c.jpeg',
      alt: 'Cabides de plástico preto fosco em uso no varão com camisa leve e blusa de alcinha',
      title: 'Leve e prático.',
      sub: 'Fácil de manusear e indicado para roupas leves, como camisas e camisetas do cotidiano.',
      note: 'Fino e leve · Camisas e camisetas · Dia a dia',
    },
    {
      id: 'plastico-barra',
      tab: 'Barra',
      step: '04 / 04',
      src: '/assets/aistudio/Gemini_Generated_Image_2fd02705966e5940_dd02bcc9.jpeg',
      alt: 'Vista completa do cabide de plástico preto com barra inferior reta para calças e saias leves',
      title: 'Barra inferior reta.',
      sub: 'Travessa reta pensada para pendurar calças e saias leves junto às demais peças do guarda-roupa.',
      note: 'Barra reta · Calças e saias · Prático',
    },
  ],
  infantil: [
    {
      id: 'infantil-rosa',
      tab: 'Rosa',
      step: '01 / 02',
      src: '/assets/cabide/cabide-infantil-rosa.png',
      alt: 'Cabide infantil rosa CABIDE BOM com encaixes laterais para alças e barra inferior reta',
      title: 'Cor Rosa.',
      sub: 'Cabide infantil leve e prático na cor rosa, com encaixes laterais para alças e barra inferior reta.',
      note: 'Cor Rosa · Fundo transparente · Uso diário',
    },
    {
      id: 'infantil-branco',
      tab: 'Branco',
      step: '02 / 02',
      src: '/assets/cabide/cabide-infantil-branco.png',
      alt: 'Cabide infantil branco CABIDE BOM com encaixes laterais para alças e barra inferior reta',
      title: 'Cor Branco.',
      sub: 'Mesmo modelo infantil na cor branco, ideal para combinar e padronizar o guarda-roupa das crianças.',
      note: 'Cor Branco · Fundo transparente · Uso diário',
    },
  ],
};

const formatBRL = (value: number) =>
  value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function WhatsAppIcon({ size = 17 }: { size?: number }) {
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

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [activeSection, setActiveSection] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.hash : ''
  );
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
  const [infantilColor, setInfantilColor] = useState<InfantilColor>('rosa');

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
  const [voiceOpen, setVoiceOpen] = useState<boolean>(false);
  const [reviewOpen, setReviewOpen] = useState<boolean>(false);
  const [reviews, setReviews] = useState<PublicReview[]>([]);
  const [reviewsStats, setReviewsStats] = useState<ReviewStats>(
    EMPTY_REVIEW_STATS
  );
  const [reviewsLoading, setReviewsLoading] = useState<boolean>(true);
  const [flashSale, setFlashSale] = useState<FlashSaleConfig>({
    enabled: true,
    active: true,
    expired: false,
    veludoPrice: 89.9,
    madeiraPrice: 99.9,
    veludoNormalPrice: 119.9,
    madeiraNormalPrice: 129.9,
    endsAt: null,
    updatedAt: null,
  });
  const [flashNowMs, setFlashNowMs] = useState<number>(() => Date.now());
  const [shippingPackages, setShippingPackages] = useState<
    Record<string, ShippingPackageSpec>
  >({});
  const [shippingPackagesLoaded, setShippingPackagesLoaded] = useState(false);
  const [bagOpen, setBagOpen] = useState<boolean>(false);
  const [bagEntries, setBagEntries] = useState<
    Array<{ productId: ProductId; kitId: string; qty: number; color?: InfantilColor }>
  >(() => {
    try {
      const raw = window.localStorage.getItem('cabide_bom_bag_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((it) => {
        if (
          !it ||
          (it.productId !== 'veludo' &&
            it.productId !== 'madeira' &&
            it.productId !== 'plastico' &&
            it.productId !== 'infantil') ||
          typeof it.kitId !== 'string' ||
          !Number.isInteger(it.qty) ||
          it.qty <= 0
        ) {
          return false;
        }
        const product = getProductById(it.productId as ProductId);
        return product.kits.some((k) => k.id === it.kitId);
      });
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
  const heroKit = heroProduct.kits[0];
  const activeStages = SHOWCASE_STAGES_BY_MODEL[detailModel];
  const selectedProduct = getProductById(selectedProductId);
  const selectedKit = selectedProduct.kits[0];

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

  const fetchPublicFlashSale = () => {
    fetch('/api/flash-sale', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data.enabled === 'boolean') {
          setFlashSale(data as FlashSaleConfig);
          setFlashNowMs(Date.now());
        }
      })
      .catch(() => {
        // Keep current state on transient network failure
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
        // Keep current specs on transient network failure
      })
      .finally(() => {
        setShippingPackagesLoaded(true);
      });
  };

  useEffect(() => {
    fetchPublicReviews();
    fetchPublicFlashSale();
    fetchPublicShippingPackages();
    const pollId = window.setInterval(() => {
      fetchPublicFlashSale();
    }, 30_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        fetchPublicFlashSale();
        fetchPublicShippingPackages();
      }
    };
    const onFocus = () => {
      fetchPublicFlashSale();
      fetchPublicShippingPackages();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(pollId);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    if (!flashSale.enabled || !flashSale.endsAt) return;
    const endsMs = Date.parse(flashSale.endsAt);
    if (!Number.isFinite(endsMs)) return;
    const remaining = endsMs - Date.now();
    if (remaining <= 0) {
      setFlashNowMs(Date.now());
      return;
    }
    const timerId = window.setTimeout(
      () => setFlashNowMs(Date.now()),
      Math.min(remaining + 250, 2_147_000_000)
    );
    return () => window.clearTimeout(timerId);
  }, [flashSale.enabled, flashSale.endsAt]);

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
        else if (reviewOpen) setReviewOpen(false);
        else if (adminOpen) setAdminOpen(false);
        else if (accountOpen) setAccountOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [accountOpen, adminOpen, reviewOpen, voiceOpen]);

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

  const initialViewContentFiredRef = useRef(false);

  const selectProduct = (id: ProductId, scrollToConfig = false) => {
    const product = getProductById(id);
    const defaultKit = product.kits[0];
    setSelectedProductId(id);
    if (defaultKit) {
      trackMetaPixelEvent('ViewContent', {
        content_name: product.name,
        content_ids: [defaultKit.id],
        content_type: 'product',
        value: Number(defaultKit.price.toFixed(2)),
        currency: 'BRL',
      });
    }
    if (scrollToConfig) {
      document.getElementById('kits')?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  useEffect(() => {
    if (initialViewContentFiredRef.current) return;
    initialViewContentFiredRef.current = true;
    const initialProduct = getProductById('veludo');
    const initialKit =
      initialProduct.kits.find((k) => k.id === initialProduct.defaultKitId) ??
      initialProduct.kits[0];
    if (initialKit) {
      trackMetaPixelEvent('ViewContent', {
        content_name: initialProduct.name,
        content_ids: [initialKit.id],
        content_type: 'product',
        value: Number(initialKit.price.toFixed(2)),
        currency: 'BRL',
      });
    }
  }, []);

  const displayWhatsApp = formatDisplayWhatsApp(storeConfig.whatsapp);
  const flashEndsMs = flashSale.endsAt ? Date.parse(flashSale.endsAt) : NaN;
  const isFlashSaleActive =
    Boolean(flashSale.enabled) &&
    (!Number.isFinite(flashEndsMs) || flashEndsMs > flashNowMs);

  const liveFlashDeals: FlashDeal[] = isFlashSaleActive ? FLASH_DEALS : [];

  const getEffectiveKitPrice = (_productId: ProductId, kit: KitOption): number => {
    return kit.price;
  };

  const seoProducts: SeoProductEntry[] = useMemo(
    () =>
      PRODUCTS.map((product) => ({
        id: product.id,
        name: product.name,
        description: product.heroSub,
        image: product.image,
        kits: product.kits.map((kit) => ({
          id: kit.id,
          label: kit.label,
          units: kit.units,
          price: kit.price,
        })),
      })),
    []
  );

  const activeSelectedFlashDeal = liveFlashDeals.find(
    (d) => d.productId === selectedProduct.id && d.kitId === selectedKit.id
  );
  const effectiveSelectedKitPrice = getEffectiveKitPrice(
    selectedProduct.id,
    selectedKit
  );
  const effectiveUnitPrice = effectiveSelectedKitPrice / selectedKit.units;
  const effectiveKitSavings = Math.max(
    0,
    selectedKit.units * selectedProduct.unitBasePrice - effectiveSelectedKitPrice
  );
  const selectedTotalPrice = effectiveSelectedKitPrice;

  const resolvedBagItems: BagItem[] = bagEntries
    .map((entry) => {
      const product = getProductById(entry.productId);
      const kit = product.kits.find((k) => k.id === entry.kitId);
      if (!kit) return null;
      const livePrice = getEffectiveKitPrice(entry.productId, kit);
      const itemColor =
        entry.productId === 'infantil'
          ? entry.color === 'branco'
            ? 'branco'
            : 'rosa'
          : undefined;
      const colorOpt = itemColor ? getInfantilColorOption(itemColor) : null;
      return {
        productId: entry.productId,
        productName: product.name,
        kitId: kit.id,
        label: colorOpt ? `${kit.label} · ${colorOpt.name}` : kit.label,
        ...(itemColor ? { color: itemColor } : {}),
        units: kit.units,
        qty: entry.qty,
        image: colorOpt ? colorOpt.image : product.image,
        unitPrice: livePrice,
      } as BagItem;
    })
    .filter((x): x is BagItem => x !== null);

  const bagItemCount = resolvedBagItems.reduce((sum, it) => sum + it.qty, 0);

  const addToBag = (
    productId: ProductId,
    kitId: string,
    qty = 1,
    color?: InfantilColor
  ) => {
    const maxAllowed = 50;
    const resolvedColor: InfantilColor | undefined =
      productId === 'infantil'
        ? color === 'branco'
          ? 'branco'
          : 'rosa'
        : undefined;
    const product = getProductById(productId);
    const kit = product.kits.find((k) => k.id === kitId);
    if (kit) {
      const safeQty = Math.min(maxAllowed, Math.max(1, qty));
      const unitPrice = getEffectiveKitPrice(productId, kit);
      trackMetaPixelEvent('AddToCart', {
        content_name: product.name,
        content_ids: [kit.id],
        content_type: 'product',
        num_items: safeQty,
        value: Number((unitPrice * safeQty).toFixed(2)),
        currency: 'BRL',
      });
    }
    setBagEntries((prev) => {
      const idx = prev.findIndex(
        (it) =>
          it.productId === productId &&
          it.kitId === kitId &&
          (it.color || '') === (resolvedColor || '')
      );
      if (idx >= 0) {
        const next = prev.slice();
        next[idx] = {
          ...next[idx],
          qty: Math.min(maxAllowed, next[idx].qty + qty),
        };
        return next;
      }
      return [
        ...prev,
        {
          productId,
          kitId,
          qty: Math.min(maxAllowed, Math.max(1, qty)),
          ...(resolvedColor ? { color: resolvedColor } : {}),
        },
      ];
    });
    setBagOpen(true);
  };

  const updateBagQty = (
    productId: ProductId,
    kitId: string,
    delta: number,
    color?: InfantilColor
  ) => {
    const maxAllowed = 50;
    setBagEntries((prev) =>
      prev
        .map((it) =>
          it.productId === productId &&
          it.kitId === kitId &&
          (it.color || '') === (color || '')
            ? { ...it, qty: Math.min(maxAllowed, it.qty + delta) }
            : it
        )
        .filter((it) => it.qty > 0)
    );
  };

  const removeBagItem = (
    productId: ProductId,
    kitId: string,
    color?: InfantilColor
  ) => {
    setBagEntries((prev) =>
      prev.filter(
        (it) =>
          !(
            it.productId === productId &&
            it.kitId === kitId &&
            (it.color || '') === (color || '')
          )
      )
    );
  };

  const clearBag = () => setBagEntries([]);

  const trackWhatsAppClick = (product: WhatsAppClickProduct) => {
    const payload = JSON.stringify({ product });
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        const blob = new Blob([payload], { type: 'application/json' });
        if (navigator.sendBeacon('/api/track/whatsapp-click', blob)) {
          return;
        }
      }
      void fetch('/api/track/whatsapp-click', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
      });
    } catch {
      // Never block opening WhatsApp if analytics request fails
    }
  };

  const generalWhatsappUrl = buildWhatsAppOrderUrl(
    'Olá! Vim pelo site da CABIDE BOM e preciso de suporte.',
    storeConfig.whatsapp
  );

  const ORDER_TRACKING_NOTE = 'Acompanhe seu pedido em Meus pedidos';

  const displayCnpj = storeConfig.cnpj || '66.336.797/0001-00';

  return (
    <>
      <SeoHead
        activeSection={activeSection}
        selectedProductId={selectedProductId}
        products={seoProducts}
      />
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
              className="header-orders-btn header-my-orders-btn"
              onClick={() => setMyOrdersOpen(true)}
              aria-label="Consultar meus pedidos"
            >
              <span>Meus pedidos</span>
            </button>

            <button
              type="button"
              className="header-orders-btn"
              onClick={() => setReviewOpen(true)}
              aria-label="Avaliar produto"
            >
              <span>Avaliar</span>
            </button>

            <button
              type="button"
              className="header-bag-btn"
              onClick={() => setBagOpen(true)}
              aria-label={`Abrir carrinho (${bagItemCount} itens)`}
            >
              <svg
                width="15"
                height="15"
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
              <span>Carrinho</span>
              {bagItemCount > 0 && (
                <span className="bag-count-badge tabular">{bagItemCount}</span>
              )}
            </button>

            <a
              href={generalWhatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="header-action header-whatsapp-action"
              aria-label={`Suporte pelo WhatsApp ${displayWhatsApp}`}
            >
              <WhatsAppIcon size={15} />
              <span>Suporte</span>
            </a>
          </div>

          <div className="header-mobile-controls">
            <a
              href={generalWhatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="header-mobile-icon-btn is-whatsapp"
              aria-label={`Suporte pelo WhatsApp ${displayWhatsApp}`}
            >
              <WhatsAppIcon size={18} />
            </a>

            <button
              type="button"
              className="header-mobile-icon-btn header-mobile-bag-btn"
              onClick={() => {
                setMobileMenuOpen(false);
                setBagOpen(true);
              }}
              aria-label={`Abrir carrinho (${bagItemCount} itens)`}
            >
              <svg
                width="18"
                height="18"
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
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <line x1="6" y1="6" x2="18" y2="18" />
                  <line x1="18" y1="6" x2="6" y2="18" />
                </svg>
              ) : (
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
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
              <a
                href="#colecao"
                className="mobile-menu-link"
                onClick={() => setMobileMenuOpen(false)}
              >
                Coleção
              </a>
              <a
                href="#detalhes"
                className="mobile-menu-link"
                onClick={() => setMobileMenuOpen(false)}
              >
                Detalhes
              </a>
              <a
                href="#video"
                className="mobile-menu-link"
                onClick={() => setMobileMenuOpen(false)}
              >
                Vídeo
              </a>
              <a
                href="#kits"
                className="mobile-menu-link"
                onClick={() => setMobileMenuOpen(false)}
              >
                Kits
              </a>
              <a
                href="#avaliacoes"
                className="mobile-menu-link"
                onClick={() => setMobileMenuOpen(false)}
              >
                Avaliações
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
                Cabides organizadores com caimento impecável.
              </h1>
              <p className="hero-sub">{heroProduct.heroSub}</p>

              <div className="hero-actions dual-cta-row">
                <button
                  type="button"
                  className="btn btn-primary btn-site-buy"
                  onClick={() =>
                    addToBag(
                      heroProduct.id,
                      heroKit.id,
                      1,
                      heroProduct.id === 'infantil' ? infantilColor : undefined
                    )
                  }
                >
                  <svg
                    width="17"
                    height="17"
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
                  <span>
                    Comprar agora ({heroKit.units} un)
                  </span>
                </button>
              </div>
              <p className="wa-support-note wa-support-note-left">
                {ORDER_TRACKING_NOTE}
              </p>

              <div className="hero-voice-row">
                <VoiceHeroButton onClick={() => setVoiceOpen(true)} />
              </div>

              <div className="hero-meta">
                <span>
                  {heroKit.label} · {formatBRL(heroKit.price)}
                </span>
                <span aria-hidden="true">·</span>
                <span>Compra segura pelo site</span>
                <span aria-hidden="true">·</span>
                <span className="tabular">CNPJ {displayCnpj}</span>
              </div>
            </div>

            <div className="hero-stage" ref={heroStageRef}>
              <div className="hero-stage-halo" aria-hidden="true" />
              <div className="hanger-tilt-wrap" ref={tiltWrapRef}>
                <img
                  src={
                    heroProduct.id === 'infantil'
                      ? getInfantilColorOption(infantilColor).image
                      : heroProduct.image
                  }
                  alt={
                    heroProduct.id === 'veludo'
                      ? 'Cabide de Veludo Preto antideslizante slim CABIDE BOM com gancho metálico cromado, cavas para alças e barra para calças'
                      : heroProduct.id === 'madeira'
                      ? 'Cabide de Madeira Natural maciça envernizada CABIDE BOM com gancho metálico cromado, cavas laterais e barra para calças'
                      : heroProduct.id === 'infantil'
                      ? getInfantilColorOption(infantilColor).alt
                      : 'Cabide de Plástico Preto fosco leve e prático CABIDE BOM com gancho curvo, encaixes laterais para alças e barra inferior reta'
                  }
                  className={`hanger-hero-img${
                    heroProduct.id === 'infantil' && infantilColor === 'branco'
                      ? ' is-color-branco'
                      : ''
                  }`}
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

        {/* OFERTA RELÂMPAGO estilo Shopee (controlada pelo Painel Admin e desligada automaticamente ao acabar o prazo) */}
        {isFlashSaleActive && (
          <FlashSaleSection
            deals={liveFlashDeals}
            endsAt={flashSale.endsAt}
            onBuyOnSite={(deal) => addToBag(deal.productId, deal.kitId, 1)}
            onExpired={() => setFlashNowMs(Date.now())}
          />
        )}

        {/* COLEÇÃO: Os 3 Modelos CABIDE BOM lado a lado */}
        <section id="colecao" className="collection-section">
          <div className="container">
            <h2 className="section-title">Veludo slim, madeira maciça, plástico preto e infantis.</h2>
            <p className="section-sub">
              Escolha o kit ideal para cada tipo de peça: veludo para roupas
              que escorregam, madeira maciça para blazers e casacos, plástico
              preto leve e prático para camisas e camisetas, e cabides infantis
              em rosa e branco.
            </p>

            <div className="collection-grid">
              {PRODUCTS.map((product) => {
                const startPrice = product.kits[0].price;
                return (
                  <article key={product.id} className="product-card">
                    <div
                      className={`product-card-media${
                        product.id === 'infantil' ? ' is-white-bg' : ''
                      }${
                        product.id === 'infantil' && infantilColor === 'branco'
                          ? ' is-color-branco'
                          : ''
                      }`}
                    >
                      <img
                        src={
                          product.id === 'infantil'
                            ? getInfantilColorOption(infantilColor).image
                            : product.image
                        }
                        alt={
                          product.id === 'veludo'
                            ? 'Kit de cabide de veludo preto antideslizante slim com gancho cromado e barra para calças — CABIDE BOM'
                            : product.id === 'madeira'
                            ? 'Kit de cabide de madeira natural maciça envernizada com gancho cromado e barra para calças — CABIDE BOM'
                            : product.id === 'infantil'
                            ? getInfantilColorOption(infantilColor).alt
                            : 'Kit de cabide de plástico preto fosco leve e prático com gancho curvo, encaixes laterais e barra reta — CABIDE BOM'
                        }
                        className={`product-card-img is-${product.id}`}
                      />
                    </div>
                    {product.id === 'infantil' && (
                      <div className="color-picker color-picker-card">
                        <span className="color-picker-label">Escolha a cor:</span>
                        <div
                          className="color-picker-options"
                          role="radiogroup"
                          aria-label="Escolha a cor do Cabides Infantis"
                        >
                          {INFANTIL_COLOR_OPTIONS.map((c) => {
                            const active = infantilColor === c.id;
                            return (
                              <button
                                key={c.id}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                className={`color-swatch-btn${active ? ' is-active' : ''}`}
                                onClick={() => setInfantilColor(c.id)}
                              >
                                <span
                                  className="color-swatch-dot"
                                  style={{ background: c.swatch }}
                                  aria-hidden="true"
                                />
                                <span>{c.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <div className="product-card-body">
                      <span className="product-card-kicker">{product.kicker}</span>
                      <h3 className="product-card-title">{product.name}</h3>
                      <p className="product-card-desc">{product.cardDesc}</p>
                      <div className="product-card-footer">
                        <div className="product-card-pricing">
                          <span className="product-card-from">
                            {product.kits[0].label}
                          </span>
                          <span className="product-card-price">
                            {formatBRL(startPrice)}
                          </span>
                        </div>
                        <div className="product-card-cta-wrap">
                          <div className="dual-cta-row">
                            <button
                              type="button"
                              className="btn btn-primary btn-site-buy"
                              onClick={() =>
                                addToBag(
                                  product.id,
                                  product.kits[0].id,
                                  1,
                                  product.id === 'infantil' ? infantilColor : undefined
                                )
                              }
                              aria-label={`Comprar ${product.name} pelo site`}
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
                          <p className="wa-support-note">{ORDER_TRACKING_NOTE}</p>
                        </div>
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
                        {detailModel === 'madeira'
                          ? 'Madeira Natural'
                          : detailModel === 'plastico'
                          ? 'Plástico Preto'
                          : detailModel === 'infantil'
                          ? 'Infantil'
                          : 'Veludo Preto'}{' '}
                        · {stage.step}
                      </p>
                      <h2 className="caption-title">{stage.title}</h2>
                      <p className="caption-sub">{stage.sub}</p>
                      <p className="caption-note">{stage.note}</p>
                    </div>

                    <div className="showcase-media">
                      <div className={`loupe-frame${detailModel === 'infantil' ? ' is-white-bg' : ''}`}>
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
              aria-label={`Detalhes do cabide ${
                detailModel === 'madeira'
                  ? 'de madeira natural'
                  : detailModel === 'plastico'
                  ? 'de plástico preto'
                  : detailModel === 'infantil'
                  ? 'infantil'
                  : 'de veludo preto'
              }`}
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
              <h2 className="section-title">Cabide slim: mais espaço no mesmo varão.</h2>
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
              <h2 className="section-title">Conheça cada detalhe em todos os ângulos.</h2>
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
                  Ver kit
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
              ) : showcaseModel === 'madeira' ? (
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
              ) : showcaseModel === 'plastico' ? (
                <>
                  <article className="bento-tile bento-tall is-photo-tile reveal-tile">
                    <img
                      src="/assets/aistudio/Gemini_Generated_Image_5d290af9f6dfe636_0e6e988c.jpeg"
                      alt="Cabides de Plástico Preto fosco em uso no varão de madeira com camisa leve e blusa de alcinha"
                      className="bento-photo-bg"
                    />
                    <div className="bento-photo-scrim" aria-hidden="true" />
                    <div className="bento-footer is-on-photo">
                      <div>
                        <h3 className="bento-title">Cabide de Plástico Preto</h3>
                        <p className="bento-sub">
                          Leve e prático, em acabamento fosco, indicado para roupas leves como camisas e camisetas
                        </p>
                      </div>
                    </div>
                  </article>

                  <article className="bento-tile bento-top is-photo-tile reveal-tile">
                    <img
                      src="/assets/aistudio/Gemini_Generated_Image_a9e0726602e4a155__1__74ffe637.jpeg"
                      alt="Detalhe dos encaixes laterais e barra inferior reta do cabide de plástico preto"
                      className="bento-photo-bg"
                    />
                    <div className="bento-photo-scrim" aria-hidden="true" />
                    <div className="bento-footer is-on-photo">
                      <div>
                        <h3 className="bento-title">Barra reta e encaixes para alças</h3>
                        <p className="bento-sub">
                          Barra inferior reta para calças e saias e encaixes laterais para alças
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
                        <h3 className="bento-title">Simples para o dia a dia</h3>
                        <p className="bento-sub">
                          Gancho curvo na mesma cor e corpo fino para roupas leves
                        </p>
                      </div>
                      <span className="bento-spec-text">~40 cm · Fosco</span>
                    </div>
                  </article>
                </>
              ) : (
                <>
                  <article
                    className={`bento-tile bento-tall is-white-bg reveal-tile${
                      infantilColor === 'branco' ? ' is-color-branco' : ''
                    }`}
                  >
                    <div
                      className={`infantil-bento-stage${
                        infantilColor === 'branco' ? ' is-color-branco' : ''
                      }`}
                    >
                      <img
                        src={getInfantilColorOption(infantilColor).image}
                        alt={getInfantilColorOption(infantilColor).alt}
                        className="infantil-bento-img"
                      />
                    </div>
                    <div className="color-picker color-picker-bento">
                      <span className="color-picker-label">Escolha a cor:</span>
                      <div
                        className="color-picker-options"
                        role="radiogroup"
                        aria-label="Escolha a cor dos Cabides Infantis"
                      >
                        {INFANTIL_COLOR_OPTIONS.map((c) => {
                          const active = infantilColor === c.id;
                          return (
                            <button
                              key={c.id}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              className={`color-swatch-btn${active ? ' is-active' : ''}`}
                              onClick={() => setInfantilColor(c.id)}
                            >
                              <span
                                className="color-swatch-dot"
                                style={{ background: c.swatch }}
                                aria-hidden="true"
                              />
                              <span>{c.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="bento-footer">
                      <div>
                        <h3 className="bento-title">Cabides Infantis</h3>
                        <p className="bento-sub">
                          Leve e prático para organizar roupas infantis, nas cores Rosa e Branco
                        </p>
                      </div>
                    </div>
                  </article>

                  <article className="bento-tile bento-top is-white-bg reveal-tile">
                    <div className="infantil-bento-stage is-compact">
                      <img
                        src="/assets/cabide/cabide-infantil-rosa.png"
                        alt="Cabide infantil rosa CABIDE BOM"
                        className="infantil-bento-img"
                      />
                    </div>
                    <div className="bento-footer">
                      <div>
                        <h3 className="bento-title">Cor Rosa</h3>
                        <p className="bento-sub">Cor padrão selecionada</p>
                      </div>
                    </div>
                  </article>

                  <article className="bento-tile bento-bottom is-white-bg reveal-tile">
                    <div className="infantil-bento-stage is-compact">
                      <img
                        src="/assets/cabide/cabide-infantil-branco.png"
                        alt="Cabide infantil branco CABIDE BOM"
                        className="infantil-bento-img"
                      />
                    </div>
                    <div className="bento-footer">
                      <div>
                        <h3 className="bento-title">Cor Branco</h3>
                        <p className="bento-sub">Encaixes laterais e barra reta</p>
                      </div>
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
            <div
              className={`order-preview${
                selectedProduct.id === 'infantil' ? ' is-white-bg' : ''
              }${
                selectedProduct.id === 'infantil' && infantilColor === 'branco'
                  ? ' is-color-branco'
                  : ''
              }`}
            >
              {selectedProduct.id === 'infantil' ? (
                <>
                  <div
                    className="order-stack order-stack-single"
                    aria-label={`Visualização de ${selectedProduct.name} — ${getInfantilColorOption(infantilColor).name} — ${selectedKit.label}`}
                  >
                    <img
                      key={`infantil-${infantilColor}`}
                      src={getInfantilColorOption(infantilColor).image}
                      alt={getInfantilColorOption(infantilColor).alt}
                      className="order-single-img"
                    />
                  </div>
                  <div className="color-picker">
                    <span className="color-picker-label">Escolha a cor:</span>
                    <div
                      className="color-picker-options"
                      role="radiogroup"
                      aria-label="Escolha a cor dos Cabides Infantis"
                    >
                      {INFANTIL_COLOR_OPTIONS.map((c) => {
                        const active = infantilColor === c.id;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            className={`color-swatch-btn${active ? ' is-active' : ''}`}
                            onClick={() => setInfantilColor(c.id)}
                          >
                            <span
                              className="color-swatch-dot"
                              style={{ background: c.swatch }}
                              aria-hidden="true"
                            />
                            <span>{c.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <p className="order-preview-caption tabular">
                    {selectedKit.label} · Cor {getInfantilColorOption(infantilColor).name}
                  </p>
                </>
              ) : (
                <>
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
                              ? `${selectedProduct.name} organizador — ${selectedKit.label} CABIDE BOM`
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
                </>
              )}
            </div>

            <div className="order-panel">
              <p className="order-kicker">
                {selectedKit.label} · {selectedProduct.kicker} · Em estoque
              </p>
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
                  const activeFlash = activeSelectedFlashDeal;
                  return (
                    <>
                      <span className="order-price">
                        {formatBRL(selectedTotalPrice)}
                      </span>
                      {activeFlash &&
                        typeof activeFlash.oldPrice === 'number' &&
                        activeFlash.oldPrice > activeFlash.price &&
                        (activeFlash.discountPct ?? 0) > 0 && (
                          <>
                            <span className="flash-old-inline">
                              {formatBRL(activeFlash.oldPrice)}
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
                  {formatBRL(effectiveUnitPrice)} / unidade
                </span>
                {effectiveKitSavings > 0.05 && (
                  <span className="order-savings tabular">
                    Economize {formatBRL(effectiveKitSavings)}
                  </span>
                )}
              </div>

              <div className="config-group">
                <div className="fixed-kit-summary">
                  <div>
                    <span className="fixed-kit-title">{selectedKit.label}</span>
                    <span className="fixed-kit-sub">{selectedKit.note}</span>
                  </div>
                  <span className="fixed-kit-price tabular">
                    {formatBRL(selectedTotalPrice)}
                  </span>
                </div>
                {(selectedProduct.id === 'plastico' ||
                  selectedProduct.id === 'infantil') && (
                  <p className="kit-shipping-notice">
                    {selectedKit.label}: frete grátis em SP e 40% de desconto no frete para os outros estados
                  </p>
                )}
              </div>

              <div className="spec-list">
                {selectedProduct.specs.map((spec) => (
                  <div key={spec.label} className="spec-row">
                    <span className="spec-key">{spec.label}</span>
                    <span className="spec-val">{spec.value}</span>
                  </div>
                ))}
                {shippingPackagesLoaded && (() => {
                  const spec = shippingPackages[selectedKit.id];
                  const fmtNum = (val: number) =>
                    Number(val).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
                  if (!spec?.configured || spec.weight === null || spec.length === null || spec.width === null || spec.height === null) {
                    return (
                      <div className="spec-row">
                        <span className="spec-key">Envio ({selectedKit.label})</span>
                        <span className="spec-val">
                          Peso e medidas ainda não cadastrados
                        </span>
                      </div>
                    );
                  }
                  return (
                    <>
                      <div className="spec-row">
                        <span className="spec-key">Peso ({selectedKit.label})</span>
                        <span className="spec-val tabular">
                          {fmtNum(spec.weight)} kg
                        </span>
                      </div>
                      <div className="spec-row">
                        <span className="spec-key">Medidas da embalagem</span>
                        <span className="spec-val tabular">
                          {spec.length} × {spec.width} × {spec.height} cm
                        </span>
                      </div>
                    </>
                  );
                })()}
                <div className="spec-row">
                  <span className="spec-key">Como pedir</span>
                  <span className="spec-val">
                    Compra direta pelo site (Pix ou boleto)
                  </span>
                </div>
              </div>

              <div className="dual-cta-row">
                <button
                  type="button"
                  className="btn btn-primary btn-site-buy"
                  onClick={() =>
                    addToBag(
                      selectedProduct.id,
                      selectedKit.id,
                      1,
                      selectedProduct.id === 'infantil' ? infantilColor : undefined
                    )
                  }
                >
                  <svg
                    width="17"
                    height="17"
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
                  <span>
                    Comprar agora ({selectedKit.units} un) — {formatBRL(selectedTotalPrice)}
                  </span>
                </button>
              </div>
              <p className="wa-support-note">
                {ORDER_TRACKING_NOTE}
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
                    Peça com tranquilidade: se não amar seus cabides, devolvemos seu dinheiro.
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
                    Loja oficial verificada · CNPJ {displayCnpj}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SEÇÃO: Como funciona o rastreio e o envio? (depois de todos os produtos e antes do rodapé) */}
        <section
          id="rastreio-envio"
          className="shipping-info-section"
          aria-labelledby="rastreio-envio-title"
        >
          <div className="container">
            <h2 id="rastreio-envio-title" className="section-title">
              Como funciona o rastreio e o envio?
            </h2>
            <p className="section-sub">
              Acompanhe seu pedido em Meus pedidos, direto aqui no site, com
              status e código de rastreio atualizados.
            </p>

            <div className="shipping-info-grid">
              <article className="shipping-step-card">
                <span className="shipping-step-num">01</span>
                <h3 className="shipping-step-title">Pedido pelo site</h3>
                <p className="shipping-step-desc">
                  Escolha o modelo ideal e finalize seu pedido direto aqui no
                  site com pagamento via Pix ou boleto.
                </p>
              </article>

              <article className="shipping-step-card">
                <span className="shipping-step-num">02</span>
                <h3 className="shipping-step-title">Preparação e envio</h3>
                <p className="shipping-step-desc">
                  Após a confirmação, embalamos seus cabides com proteção e
                  despachamos para todo o Brasil (frete grátis em veludo e madeira;
                  no plástico preto o frete é calculado no carrinho).
                </p>
              </article>

              <article className="shipping-step-card">
                <span className="shipping-step-num">03</span>
                <h3 className="shipping-step-title">Rastreio em Meus pedidos</h3>
                <p className="shipping-step-desc">
                  Assim que o pacote é postado, você acompanha o status e o código
                  de rastreio direto em Meus pedidos, aqui no site.
                </p>
              </article>

              <article className="shipping-step-card">
                <span className="shipping-step-num">04</span>
                <h3 className="shipping-step-title">Suporte</h3>
                <p className="shipping-step-desc">
                  Precisa tirar dúvidas sobre prazo, endereço ou troca? Fale com
                  nosso suporte pelo WhatsApp {displayWhatsApp}.
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* BLOCO: Compre com tranquilidade (fotos dos cabides em uso e garantias claras) */}
        <section
          id="tranquilidade"
          className="peace-section"
          aria-labelledby="tranquilidade-title"
        >
          <div className="container">
            <h2 id="tranquilidade-title" className="section-title">
              Compre com tranquilidade
            </h2>

            <div className="peace-photos">
              <figure className="peace-photo-card">
                <div className="peace-photo-frame">
                  <img
                    src={veludoEmUsoImg}
                    alt="Cabide de Veludo Preto CABIDE BOM em uso no guarda-roupa com camisas, blusa delicada e calça"
                    className="peace-photo-img"
                    loading="lazy"
                  />
                </div>
                <figcaption className="peace-photo-caption">
                  Cabide de Veludo Preto em uso
                </figcaption>
              </figure>

              <figure className="peace-photo-card">
                <div className="peace-photo-frame">
                  <img
                    src={madeiraEmUsoImg}
                    alt="Cabide de Madeira Natural CABIDE BOM em uso no guarda-roupa com blazer, casaco e calça social"
                    className="peace-photo-img"
                    loading="lazy"
                  />
                </div>
                <figcaption className="peace-photo-caption">
                  Cabide de Madeira Natural em uso
                </figcaption>
              </figure>

              <figure className="peace-photo-card">
                <div className="peace-photo-frame">
                  <img
                    src="/assets/aistudio/Gemini_Generated_Image_5d290af9f6dfe636_0e6e988c.jpeg"
                    alt="Cabide de Plástico Preto CABIDE BOM em uso no guarda-roupa com camisa leve e blusa de alcinha"
                    className="peace-photo-img"
                    loading="lazy"
                  />
                </div>
                <figcaption className="peace-photo-caption">
                  Cabide de Plástico Preto em uso
                </figcaption>
              </figure>
            </div>

            <div className="peace-points">
              <div className="peace-point">
                <span className="peace-point-icon" aria-hidden="true">
                  <WhatsAppIcon size={20} />
                </span>
                <p className="peace-point-text">
                  Dúvidas antes de comprar? Fale com nosso suporte.
                </p>
              </div>

              <div className="peace-point">
                <span className="peace-point-icon" aria-hidden="true">
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M16.5 9.4 7.55 4.24" />
                    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                    <polyline points="3.29 7 12 12 20.71 7" />
                    <line x1="12" y1="22" x2="12" y2="12" />
                  </svg>
                </span>
                <p className="peace-point-text">
                  Acompanhe seu pedido em Meus pedidos.
                </p>
              </div>

              <div className="peace-point">
                <span className="peace-point-icon" aria-hidden="true">
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                    <path d="m9 12 2 2 4-4" />
                  </svg>
                </span>
                <p className="peace-point-text">
                  Arrependimento: até 7 dias após o recebimento para desistir da compra.
                </p>
              </div>
            </div>

            <div className="peace-cta-row">
              <a
                href={generalWhatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary btn-whatsapp"
                aria-label={`Suporte pelo WhatsApp ${displayWhatsApp}`}
              >
                <WhatsAppIcon size={17} />
                <span>Suporte</span>
              </a>
            </div>
          </div>
        </section>

        {/* SEÇÃO FINAL: Avaliações dos clientes (logo antes do rodapé) */}
        <ReviewsSection
          reviews={reviews}
          stats={reviewsStats}
          loading={reviewsLoading}
          onOpenReview={() => setReviewOpen(true)}
        />
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <div className="footer-left">
            <span className="footer-brand">CABIDE BOM</span>
            <span>Veludo Preto, Madeira Natural, Plástico Preto e Infantil</span>
            <span className="footer-cnpj tabular">CNPJ {displayCnpj}</span>
          </div>
          <div className="footer-right">
            <a
              href={generalWhatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="footer-config-btn"
              aria-label={`Suporte pelo WhatsApp ${displayWhatsApp}`}
            >
              Suporte
            </a>
            <button
              type="button"
              className="footer-config-btn"
              onClick={() => setMyOrdersOpen(true)}
            >
              Meus pedidos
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

      {/* Barra fixa inferior compacta apenas no mobile (60px) */}
      <div className="mobile-buy-bar">
        <div className="mobile-buy-info">
          <span className="mobile-buy-name">
            {selectedProduct.shortName} · {selectedKit.units} un
          </span>
          <span className="mobile-buy-price">
            {formatBRL(selectedTotalPrice)}
          </span>
        </div>
        <div className="mobile-buy-actions">
          <button
            type="button"
            className="btn btn-primary btn-site-buy"
            onClick={() =>
              addToBag(
                selectedProduct.id,
                selectedKit.id,
                1,
                selectedProduct.id === 'infantil' ? infantilColor : undefined
              )
            }
          >
            <span>Comprar agora</span>
          </button>
        </div>
      </div>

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

      <VoiceAssistantModal
        open={voiceOpen}
        onClose={() => setVoiceOpen(false)}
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
        onFlashSaleUpdated={(next) => {
          setFlashSale(next);
          setFlashNowMs(Date.now());
        }}
        onShippingPackagesUpdated={(next) => {
          if (next?.packages) {
            setShippingPackages(next.packages);
            setShippingPackagesLoaded(true);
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
