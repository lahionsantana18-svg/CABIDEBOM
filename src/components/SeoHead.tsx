import { useEffect } from 'react';

export interface SeoProductKit {
  id: string;
  label: string;
  units: number;
  price: number;
}

export interface SeoProductEntry {
  id: 'veludo' | 'madeira' | 'plastico' | 'infantil';
  name: string;
  description: string;
  image: string;
  kits: SeoProductKit[];
}

interface SeoHeadProps {
  activeSection: string;
  selectedProductId: 'veludo' | 'madeira' | 'plastico' | 'infantil';
  products: SeoProductEntry[];
}

interface RouteMeta {
  title: string;
  description: string;
  ogType: 'website' | 'product';
  image: string;
}

const PROD_ORIGIN = 'https://cabidebom.com.br';

function resolveSiteOrigin(): string {
  const host = window.location.hostname;
  if (host === 'cabidebom.com.br' || host === 'www.cabidebom.com.br') {
    return PROD_ORIGIN;
  }
  return window.location.origin;
}

function toAbsoluteUrl(origin: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${origin}${path.startsWith('/') ? path : `/${path}`}`;
}

function upsertMeta(attr: 'name' | 'property', key: string, content: string): void {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonical(href: string): void {
  let el = document.head.querySelector('link[rel="canonical"]');
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

function getRouteMeta(
  section: string,
  selectedProductId: 'veludo' | 'madeira' | 'plastico' | 'infantil',
  origin: string
): RouteMeta {
  const veludoImg = toAbsoluteUrl(origin, '/assets/cabide/cabide-hero.png');
  const madeiraImg = toAbsoluteUrl(origin, '/assets/cabide/cabide-madeira.png');
  const plasticoImg = toAbsoluteUrl(origin, '/assets/cabide/cabide-plastico.png');
  const infantilImg = toAbsoluteUrl(
    origin,
    '/assets/cabide/cabide-infantil-rosa.png'
  );
  const isMadeira = selectedProductId === 'madeira';
  const isPlastico = selectedProductId === 'plastico';
  const isInfantil = selectedProductId === 'infantil';
  void infantilImg;
  void isInfantil;

  switch (section) {
    case '#colecao':
      return {
        title: 'Cabides de Veludo, Madeira e Plástico Preto — CABIDE BOM',
        description:
          'Compare nossos três modelos de cabides organizadores: veludo preto slim, madeira natural maciça e plástico preto leve e prático. Escolha o kit ideal.',
        ogType: 'website',
        image: veludoImg,
      };
    case '#detalhes':
      return isPlastico
        ? {
            title: 'Detalhes do Cabide de Plástico Preto — CABIDE BOM',
            description:
              'Cabide de plástico preto leve e prático, com acabamento fosco, gancho curvo, barra inferior reta para calças e saias e encaixes laterais para alças.',
            ogType: 'product',
            image: plasticoImg,
          }
        : isMadeira
        ? {
            title: 'Detalhes do Cabide de Madeira Natural — CABIDE BOM',
            description:
              'Veja de perto o gancho cromado giratório, cavas esculpidas, madeira maciça envernizada e barra inferior do cabide organizador CABIDE BOM.',
            ogType: 'product',
            image: madeiraImg,
          }
        : {
            title: 'Detalhes do Cabide de Veludo Preto Slim — CABIDE BOM',
            description:
              'Conheça o gancho cromado, cavas para alças, acabamento aveludado antideslizante e perfil slim ultrafino do cabide organizador CABIDE BOM.',
            ogType: 'product',
            image: veludoImg,
          };
    case '#comparativo':
      return {
        title: 'Cabide Slim vs Cabide Comum — CABIDE BOM',
        description:
          'Compare o espaço ocupado no varão entre o cabide slim antideslizante de veludo CABIDE BOM (0,5 cm) e um cabide comum. Organize mais roupas no mesmo espaço.',
        ogType: 'website',
        image: veludoImg,
      };
    case '#video':
      return isPlastico
        ? {
            title: 'Cabide de Plástico Preto — CABIDE BOM',
            description:
              'Conheça o cabide de plástico preto fosco: leve e prático, indicado para roupas leves como camisas e camisetas, com barra reta e encaixes para alças.',
            ogType: 'product',
            image: plasticoImg,
          }
        : isMadeira
        ? {
            title: 'Cabide de Madeira Natural 360° — CABIDE BOM',
            description:
              'Explore o cabide de madeira natural maciça em todos os ângulos: corpo estruturado para blazers e casacos com barra inferior firme para calças.',
            ogType: 'product',
            image: madeiraImg,
          }
        : {
            title: 'Vídeo do Cabide de Veludo Antideslizante — CABIDE BOM',
            description:
              'Assista à apresentação do cabide de veludo preto slim com gancho giratório cromado, cavas para alças e barra reta para calças.',
            ogType: 'product',
            image: veludoImg,
          };
    case '#kits':
      return isPlastico
        ? {
            title: 'Kit Cabide de Plástico Preto (10 a 100 un) — CABIDE BOM',
            description:
              'Escolha seu kit de cabides de plástico preto fosco com 10, 20, 30, 50 ou 100 unidades. Leve e prático para camisas, camisetas e roupas leves.',
            ogType: 'product',
            image: plasticoImg,
          }
        : isMadeira
        ? {
            title: 'Kit Cabide de Madeira Natural (6 a 50 un) — CABIDE BOM',
            description:
              'Monte seu kit de cabides de madeira maciça natural com 6, 12, 24 ou 50 unidades. Ideal para casacos, blazers, ternos e calças sociais.',
            ogType: 'product',
            image: madeiraImg,
          }
        : {
            title: 'Kit Cabide de Veludo Preto Slim (10 a 100 un) — CABIDE BOM',
            description:
              'Escolha seu kit de cabides de veludo preto antideslizante slim com 10, 20, 50 ou 100 unidades para organizar camisas, vestidos e calças.',
            ogType: 'product',
            image: veludoImg,
          };
    case '#avaliacoes':
      return {
        title: 'Avaliações de Clientes — CABIDE BOM',
        description:
          'Confira avaliações publicadas por clientes reais sobre os kits de cabides organizadores de veludo preto, madeira natural e plástico preto da CABIDE BOM.',
        ogType: 'website',
        image: veludoImg,
      };
    case '#rastreio-envio':
      return {
        title: 'Envio e Rastreio de Pedidos — CABIDE BOM',
        description:
          'Entenda como funciona a preparação, o envio e o acompanhamento em tempo real dos seus kits de cabides organizadores CABIDE BOM.',
        ogType: 'website',
        image: veludoImg,
      };
    default:
      return {
        title: 'CABIDE BOM — Cabides de Veludo, Madeira e Plástico Preto',
        description:
          'Organize seu guarda-roupa com kits de cabides CABIDE BOM: veludo preto slim, madeira natural maciça e plástico preto leve e prático. Compre direto no site.',
        ogType: 'website',
        image: veludoImg,
      };
  }
}

export default function SeoHead({
  activeSection,
  selectedProductId,
  products,
}: SeoHeadProps) {
  useEffect(() => {
    const origin = resolveSiteOrigin();
    const canonicalUrl = `${origin}${window.location.pathname}`;
    const meta = getRouteMeta(activeSection, selectedProductId, origin);

    document.title = meta.title;
    upsertMeta('name', 'description', meta.description);
    upsertCanonical(canonicalUrl);

    upsertMeta('property', 'og:type', meta.ogType);
    upsertMeta('property', 'og:site_name', 'CABIDE BOM');
    upsertMeta('property', 'og:locale', 'pt_BR');
    upsertMeta('property', 'og:url', activeSection ? `${canonicalUrl}${activeSection}` : canonicalUrl);
    upsertMeta('property', 'og:title', meta.title);
    upsertMeta('property', 'og:description', meta.description);
    upsertMeta('property', 'og:image', meta.image);

    upsertMeta('name', 'twitter:card', 'summary_large_image');
    upsertMeta('name', 'twitter:title', meta.title);
    upsertMeta('name', 'twitter:description', meta.description);
    upsertMeta('name', 'twitter:image', meta.image);
  }, [activeSection, selectedProductId]);

  useEffect(() => {
    const origin = resolveSiteOrigin();
    const baseUrl = `${origin}${window.location.pathname}`;

    const graph = products.map((product) => {
      const prices = product.kits
        .map((k) => Number(k.price))
        .filter((p) => Number.isFinite(p) && p > 0);
      const lowPrice = prices.length > 0 ? Math.min(...prices) : undefined;
      const highPrice = prices.length > 0 ? Math.max(...prices) : undefined;

      const offers = product.kits.map((kit) => ({
        '@type': 'Offer',
        name: `${product.name} — ${kit.label}`,
        sku: kit.id,
        url: `${baseUrl}#kits`,
        priceCurrency: 'BRL',
        price: Number(kit.price).toFixed(2),
        availability: 'https://schema.org/InStock',
        seller: {
          '@type': 'Organization',
          name: 'CABIDE BOM',
        },
      }));

      return {
        '@type': 'Product',
        '@id': `${baseUrl}#product-${product.id}`,
        name: product.name,
        description: product.description,
        image: toAbsoluteUrl(origin, product.image),
        category:
          product.id === 'veludo'
            ? 'Cabide organizador antideslizante slim'
            : product.id === 'madeira'
            ? 'Cabide organizador de madeira maciça'
            : 'Cabide de plástico preto leve e prático',
        brand: {
          '@type': 'Brand',
          name: 'CABIDE BOM',
        },
        offers:
          offers.length > 1 && lowPrice !== undefined && highPrice !== undefined
            ? {
                '@type': 'AggregateOffer',
                priceCurrency: 'BRL',
                lowPrice: lowPrice.toFixed(2),
                highPrice: highPrice.toFixed(2),
                offerCount: offers.length,
                availability: 'https://schema.org/InStock',
                offers,
              }
            : offers[0],
      };
    });

    const jsonLd = {
      '@context': 'https://schema.org',
      '@graph': graph,
    };

    const scriptId = 'seo-products-jsonld';
    let scriptEl = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (!scriptEl) {
      scriptEl = document.createElement('script');
      scriptEl.id = scriptId;
      scriptEl.type = 'application/ld+json';
      document.head.appendChild(scriptEl);
    }
    scriptEl.textContent = JSON.stringify(jsonLd);
  }, [products]);

  return null;
}
