import veludoClosetEditorialImg from '../assets/images/veludo_closet_editorial_1798883616964.jpg';
import veludoEmUsoImg from '../assets/images/veludo_em_uso_1798497792364.jpg';
import veludoKit10StudioImg from '../assets/images/veludo_kit10_studio_1798883618956.jpg';
import veludoMacroAlcaImg from '../assets/images/veludo_macro_alca_1798883619993.jpg';
import veludoPerfilSlimVarImg from '../assets/images/veludo_perfil_slim_varao_1798883620034.jpg';

import madeiraClosetEditorialImg from '../assets/images/madeira_closet_editorial_1798885499663.jpg';
import madeiraEmUsoImg from '../assets/images/madeira_em_uso_1798497792002.jpg';
import madeiraCavaDetalheImg from '../assets/images/madeira_cava_detalhe_1798885518751.jpg';
import madeiraKitStudioImg from '../assets/images/madeira_kit_studio_1798885548455.jpg';

import plasticoClosetEditorialImg from '../assets/images/plastico_closet_editorial_1798885500037.jpg';
import plasticoFileiraFinaImg from '../assets/images/plastico_fileira_fina_1798885519812.jpg';
import plasticoAlcaLeveImg from '../assets/images/plastico_alca_leve_1798885499959.jpg';
import plasticoKitStudioImg from '../assets/images/plastico_kit_studio_1798885500198.jpg';

export type ActiveProductId = 'veludo' | 'madeira' | 'plastico';

export interface ProductKitOption {
  id: string;
  units: number;
  label: string;
  shortLabel: string;
  price: number;
  shippingLine: string;
}

export interface ProductBenefitItem {
  id: string;
  title: string;
  desc: string;
  src: string;
  alt: string;
}

export interface ProductGalleryItem {
  id: string;
  label: string;
  alt: string;
  src: string;
  type: 'image' | 'video';
  poster?: string;
  contain?: boolean;
  lightStage?: boolean;
}

export interface ProductFaqItem {
  id: string;
  q: string;
  a: string;
}

export interface ProductPageConfig {
  id: ActiveProductId;
  slug: `/${ActiveProductId}`;
  name: string;
  shortName: string;
  headline: string;
  vitrineImage: string;
  vitrineAlt: string;
  cutoutImage: string;
  heroImage: string;
  heroAlt: string;
  defaultKitId: string;
  vitrineShippingTag: string;
  seoTitle: string;
  seoDescription: string;
  kits: ProductKitOption[];
  benefits: ProductBenefitItem[];
  gallery: ProductGalleryItem[];
  faq: ProductFaqItem[];
}

export const formatBRL = (value: number) =>
  value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const PRODUCTS_BY_ID: Record<ActiveProductId, ProductPageConfig> = {
  veludo: {
    id: 'veludo',
    slug: '/veludo',
    name: 'Cabide de Veludo Preto',
    shortName: 'Veludo Preto',
    headline: 'Seu guarda-roupa alinhado, sem roupas escorregando.',
    vitrineImage: veludoKit10StudioImg,
    vitrineAlt: 'Cabides de veludo preto CABIDE BOM sobre superfície clara',
    cutoutImage: '/assets/cabide/cabide-hero.png',
    heroImage: veludoClosetEditorialImg,
    heroAlt: 'Guarda-roupa organizado com cabides de veludo preto CABIDE BOM',
    defaultKitId: 'veludo-20',
    vitrineShippingTag: 'Frete grátis',
    seoTitle: 'Cabide de Veludo Preto — Kits de 20 a 100 un | CABIDE BOM',
    seoDescription:
      'Cabide de Veludo Preto antideslizante slim com gancho cromado giratório 360° e cavas para alças. Kits de 20, 30, 50 e 100 unidades com frete grátis para todo o Brasil.',
    kits: [
      {
        id: 'veludo-20',
        units: 20,
        label: 'Kit 20 unidades',
        shortLabel: '20 un',
        price: 89.9,
        shippingLine: 'frete grátis',
      },
      {
        id: 'veludo-30',
        units: 30,
        label: 'Kit 30 unidades',
        shortLabel: '30 un',
        price: 124.9,
        shippingLine: 'frete grátis',
      },
      {
        id: 'veludo-50',
        units: 50,
        label: 'Kit 50 unidades',
        shortLabel: '50 un',
        price: 189.9,
        shippingLine: 'frete grátis',
      },
      {
        id: 'veludo-100',
        units: 100,
        label: 'Kit 100 unidades',
        shortLabel: '100 un',
        price: 349.9,
        shippingLine: 'frete grátis',
      },
    ],
    benefits: [
      {
        id: 'nao-escorrega',
        title: 'Não escorrega',
        desc: 'Veludo que segura camisas, seda e peças leves.',
        src: veludoEmUsoImg,
        alt: 'Cabides de veludo preto segurando camisas e blusa de seda sem escorregar',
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
        alt: 'Detalhe da cava de veludo segurando uma alça fina de seda junto ao gancho cromado',
      },
    ],
    gallery: [
      {
        id: 'veludo-kit',
        label: 'Acabamento',
        src: veludoKit10StudioImg,
        alt: 'Cabides de veludo preto alinhados com gancho cromado e barra para calças',
        type: 'image',
      },
      {
        id: 'veludo-gancho',
        label: 'Gancho',
        src: '/assets/cabide/cabide-hook.png',
        alt: 'Detalhe do gancho metálico cromado giratório',
        type: 'image',
        contain: true,
        lightStage: true,
      },
      {
        id: 'veludo-textura',
        label: 'Textura',
        src: '/assets/cabide/cabide-velvet.png',
        alt: 'Detalhe aproximado da textura de veludo preto',
        type: 'image',
        contain: true,
        lightStage: true,
      },
      {
        id: 'veludo-slim',
        label: 'Perfil slim',
        src: '/assets/cabide/cabide-slim.png',
        alt: 'Vista lateral mostrando a espessura fina do cabide de veludo',
        type: 'image',
        contain: true,
        lightStage: true,
      },
      {
        id: 'veludo-video',
        label: 'Vídeo',
        src: '/assets/aistudio/anuncio_cabide_veludo_77cf7c28.mp4',
        poster: '/assets/cabide/cabide-hero.png',
        alt: 'Vídeo real do Cabide de Veludo Preto mostrando acabamento, gancho e cavas',
        type: 'video',
        lightStage: true,
      },
    ],
    faq: [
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
    ],
  },

  madeira: {
    id: 'madeira',
    slug: '/madeira',
    name: 'Cabide de Madeira Natural',
    shortName: 'Madeira Natural',
    headline: 'Acabamento em madeira natural para camisas, blazers e casacos.',
    vitrineImage: madeiraKitStudioImg,
    vitrineAlt: 'Cabides de madeira natural CABIDE BOM sobre superfície clara',
    cutoutImage: '/assets/cabide/cabide-madeira.png',
    heroImage: madeiraClosetEditorialImg,
    heroAlt: 'Guarda-roupa com blazers, camisas e calça organizados em cabides de madeira natural',
    defaultKitId: 'madeira-20',
    vitrineShippingTag: 'Frete grátis',
    seoTitle: 'Cabide de Madeira Natural — Kits de 20 a 50 un | CABIDE BOM',
    seoDescription:
      'Cabide de Madeira Natural com gancho cromado giratório 360°, cavas laterais e barra para calças. Kits de 20, 30 e 50 unidades com frete grátis para todo o Brasil.',
    kits: [
      {
        id: 'madeira-20',
        units: 20,
        label: 'Kit 20 unidades',
        shortLabel: '20 un',
        price: 154.9,
        shippingLine: 'frete grátis',
      },
      {
        id: 'madeira-30',
        units: 30,
        label: 'Kit 30 unidades',
        shortLabel: '30 un',
        price: 219.9,
        shippingLine: 'frete grátis',
      },
      {
        id: 'madeira-50',
        units: 50,
        label: 'Kit 50 unidades',
        shortLabel: '50 un',
        price: 339.9,
        shippingLine: 'frete grátis',
      },
    ],
    benefits: [
      {
        id: 'ombros-estruturados',
        title: 'Apoio firme para blazers e casacos',
        desc: 'Curvatura em madeira natural que mantém o caimento dos ombros.',
        src: madeiraEmUsoImg,
        alt: 'Blazers e calça social apoiados em cabides de madeira natural no varão',
      },
      {
        id: 'cavas-gancho',
        title: 'Gancho giratório e cavas laterais',
        desc: 'Aço cromado 360° e entalhes para pendurar vestidos e alças.',
        src: madeiraCavaDetalheImg,
        alt: 'Detalhe da cava em madeira natural segurando alça de tecido junto ao gancho cromado',
      },
      {
        id: 'barra-calcas',
        title: 'Barra horizontal para calças',
        desc: 'Permite pendurar camisa e calça ou montar conjuntos no mesmo cabide.',
        src: madeiraKitStudioImg,
        alt: 'Cabides de madeira natural com barra horizontal inferior',
      },
    ],
    gallery: [
      {
        id: 'madeira-frente',
        label: 'Modelo',
        src: '/assets/cabide/cabide-madeira.png',
        alt: 'Vista frontal do Cabide de Madeira Natural com barra e cavas',
        type: 'image',
        contain: true,
        lightStage: true,
      },
      {
        id: 'madeira-gancho',
        label: 'Gancho',
        src: '/assets/cabide/cabide-madeira-gancho.png',
        alt: 'Detalhe do gancho cromado giratório do cabide de madeira',
        type: 'image',
        contain: true,
        lightStage: true,
      },
      {
        id: 'madeira-cava',
        label: 'Cava',
        src: '/assets/cabide/cabide-madeira-cava.png',
        alt: 'Detalhe da cava lateral talhada na madeira natural',
        type: 'image',
        contain: true,
        lightStage: true,
      },
      {
        id: 'madeira-barra',
        label: 'Barra',
        src: '/assets/cabide/cabide-madeira-barra.png',
        alt: 'Detalhe da barra horizontal de madeira para calças',
        type: 'image',
        contain: true,
        lightStage: true,
      },
      {
        id: 'madeira-textura',
        label: 'Textura',
        src: '/assets/cabide/cabide-madeira-textura.png',
        alt: 'Close dos veios e acabamento liso da madeira natural',
        type: 'image',
        contain: true,
        lightStage: true,
      },
    ],
    faq: [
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
    ],
  },

  plastico: {
    id: 'plastico',
    slug: '/plastico',
    name: 'Cabide de Plástico Preto',
    shortName: 'Plástico Preto',
    headline: 'Leve e prático para organizar roupas do dia a dia.',
    vitrineImage: plasticoKitStudioImg,
    vitrineAlt: 'Cabides de plástico preto leve e prático sobre superfície clara',
    cutoutImage: '/assets/cabide/cabide-plastico.png',
    heroImage: plasticoClosetEditorialImg,
    heroAlt: 'Guarda-roupa claro com camisetas e camisas leves em cabides de plástico preto',
    defaultKitId: 'plastico-20',
    vitrineShippingTag: 'Frete grátis em SP',
    seoTitle: 'Cabide de Plástico Preto — Kits de 20 a 100 un | CABIDE BOM',
    seoDescription:
      'Cabide de Plástico Preto leve e prático para roupas leves do dia a dia. Kits de 20, 30, 50 e 100 unidades com frete grátis para SP e desconto fora de SP.',
    kits: [
      {
        id: 'plastico-20',
        units: 20,
        label: 'Kit 20 unidades',
        shortLabel: '20 un',
        price: 29.9,
        shippingLine: 'frete grátis em SP · 40% off fora de SP',
      },
      {
        id: 'plastico-30',
        units: 30,
        label: 'Kit 30 unidades',
        shortLabel: '30 un',
        price: 42.9,
        shippingLine: 'frete grátis em SP · 40% off fora de SP',
      },
      {
        id: 'plastico-50',
        units: 50,
        label: 'Kit 50 unidades',
        shortLabel: '50 un',
        price: 67.9,
        shippingLine: 'frete grátis em SP · 40% off fora de SP',
      },
      {
        id: 'plastico-100',
        units: 100,
        label: 'Kit 100 unidades',
        shortLabel: '100 un',
        price: 124.9,
        shippingLine: 'frete grátis em SP · R$ 9,90 fixo fora de SP',
      },
    ],
    benefits: [
      {
        id: 'leve-pratico',
        title: 'Leve e prático no uso diário',
        desc: 'Indicado para camisetas, camisas e blusas leves do guarda-roupa.',
        src: plasticoFileiraFinaImg,
        alt: 'Camisas e camisetas leves organizadas em cabides de plástico preto',
      },
      {
        id: 'alcas-finas',
        title: 'Cavas para alças finas',
        desc: 'Encaixes laterais para regatas e blusas leves não saírem do lugar.',
        src: plasticoAlcaLeveImg,
        alt: 'Detalhe da cava lateral do cabide de plástico preto segurando uma alça fina de algodão',
      },
      {
        id: 'visual-uniforme',
        title: 'Padronização econômica',
        desc: 'Mesmo formato preto em todo o varão com ótimo custo por unidade.',
        src: plasticoKitStudioImg,
        alt: 'Conjunto de cabides de plástico preto empilhados de forma uniforme',
      },
    ],
    gallery: [
      {
        id: 'plastico-kit',
        label: 'Conjunto',
        src: plasticoKitStudioImg,
        alt: 'Cabides de plástico preto leves sobre superfície clara',
        type: 'image',
      },
      {
        id: 'plastico-frente',
        label: 'Modelo',
        src: '/assets/cabide/cabide-plastico.png',
        alt: 'Vista frontal completa do Cabide de Plástico Preto',
        type: 'image',
        contain: true,
        lightStage: true,
      },
      {
        id: 'plastico-cava',
        label: 'Cava',
        src: plasticoAlcaLeveImg,
        alt: 'Detalhe da cava lateral para alças finas',
        type: 'image',
      },
      {
        id: 'plastico-varao',
        label: 'No varão',
        src: plasticoFileiraFinaImg,
        alt: 'Fileira de roupas leves organizadas no varão com cabides de plástico preto',
        type: 'image',
      },
    ],
    faq: [
      {
        id: 'prazo',
        q: 'Qual é o prazo de entrega e como funciona o frete?',
        a: 'Enviamos via Melhor Envio para todo o Brasil. Para o estado de São Paulo o frete é grátis; fora de SP os kits de 20, 30 e 50 têm 40% de desconto no frete e o kit de 100 tem frete fixo de R$ 9,90. Informe seu CEP no carrinho para ver o valor e o prazo exatos.',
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
    ],
  },
};

export const STOREFRONT_PRODUCTS: ProductPageConfig[] = [
  PRODUCTS_BY_ID.veludo,
  PRODUCTS_BY_ID.madeira,
  PRODUCTS_BY_ID.plastico,
];

export function resolveKitById(
  productId: string,
  kitId: string
): { product: ProductPageConfig; kit: ProductKitOption } | null {
  const product = PRODUCTS_BY_ID[productId as ActiveProductId];
  if (!product) return null;
  const kit = product.kits.find((k) => k.id === kitId);
  if (!kit) return null;
  return { product, kit };
}

export function resolveRouteProduct(pathname: string): ActiveProductId | null {
  const clean = pathname.toLowerCase().replace(/\/+$/, '');
  if (clean === '/veludo') return 'veludo';
  if (clean === '/madeira') return 'madeira';
  if (clean === '/plastico') return 'plastico';
  return null;
}
