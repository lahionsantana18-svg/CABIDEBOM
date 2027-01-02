import { useEffect } from 'react';

export interface SeoProductKit {
  id: string;
  label: string;
  units: number;
  price: number;
}

export interface SeoProductEntry {
  id: 'veludo';
  name: string;
  description: string;
  image: string;
  kits: SeoProductKit[];
}

interface SeoHeadProps {
  activeSection: string;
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

function getRouteMeta(section: string, origin: string): RouteMeta {
  const veludoImg = toAbsoluteUrl(origin, '/assets/cabide/cabide-hero.png');

  switch (section) {
    case '#detalhes':
      return {
        title: 'Detalhes do Cabide de Veludo Preto — CABIDE BOM',
        description:
          'Veja de perto a textura do veludo antiderrapante, o gancho metálico cromado 360°, as cavas para alças e o perfil slim de 0,5 cm.',
        ogType: 'product',
        image: veludoImg,
      };
    case '#beneficios':
      return {
        title: 'Mais Espaço no Guarda-Roupa — Cabide de Veludo Preto | CABIDE BOM',
        description:
          'Até 2,5× mais peças no mesmo varão com o Cabide de Veludo Preto slim CABIDE BOM. Antideslizante, cavas para alças e barra para calças.',
        ogType: 'website',
        image: veludoImg,
      };
    case '#kits':
      return {
        title: 'Kit 10 Cabides de Veludo Preto — R$ 49,90 e Frete Grátis | CABIDE BOM',
        description:
          'Compre o Kit com 10 cabides de veludo preto antiderrapante por R$ 49,90 com frete grátis para todo o Brasil. Pagamento via Pix ou boleto pelo Banco Cora.',
        ogType: 'product',
        image: veludoImg,
      };
    case '#duvidas':
      return {
        title: 'Dúvidas Frequentes — Cabide de Veludo Preto | CABIDE BOM',
        description:
          'Tire suas dúvidas sobre frete grátis, entrega, pagamento via Banco Cora, garantia de 30 dias e rastreio em Meus pedidos.',
        ogType: 'website',
        image: veludoImg,
      };
    case '#avaliacoes':
      return {
        title: 'Avaliações de Clientes — Cabide de Veludo Preto | CABIDE BOM',
        description:
          'Veja avaliações reais de clientes que compraram o Kit 10 Cabides de Veludo Preto na CABIDE BOM.',
        ogType: 'website',
        image: veludoImg,
      };
    default:
      return {
        title: 'CABIDE BOM — Cabide de Veludo Preto Slim (Kit 10 unidades)',
        description:
          'Cabide de Veludo Preto antiderrapante com perfil ultrafino de 0,5 cm, gancho cromado giratório e barra reta. Kit com 10 unidades por R$ 49,90 e frete grátis para todo o Brasil.',
        ogType: 'product',
        image: veludoImg,
      };
  }
}

export default function SeoHead({ activeSection, products }: SeoHeadProps) {
  useEffect(() => {
    const origin = resolveSiteOrigin();
    const canonicalUrl = `${origin}${window.location.pathname}`;
    const meta = getRouteMeta(activeSection, origin);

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
  }, [activeSection]);

  useEffect(() => {
    const origin = resolveSiteOrigin();
    const baseUrl = `${origin}${window.location.pathname}`;

    const graph = products.map((product) => {
      const kit = product.kits[0];
      return {
        '@type': 'Product',
        '@id': `${baseUrl}#product-veludo`,
        name: product.name,
        description: product.description,
        image: toAbsoluteUrl(origin, product.image),
        category: 'Cabide organizador antideslizante slim',
        brand: {
          '@type': 'Brand',
          name: 'CABIDE BOM',
        },
        offers: {
          '@type': 'Offer',
          name: `${product.name} — ${kit.label}`,
          sku: kit.id,
          url: `${baseUrl}#kits`,
          priceCurrency: 'BRL',
          price: Number(kit.price).toFixed(2),
          availability: 'https://schema.org/InStock',
          shippingDetails: {
            '@type': 'OfferShippingDetails',
            shippingRate: {
              '@type': 'MonetaryAmount',
              value: '0.00',
              currency: 'BRL',
            },
            shippingDestination: {
              '@type': 'DefinedRegion',
              addressCountry: 'BR',
            },
          },
          seller: {
            '@type': 'Organization',
            name: 'CABIDE BOM',
          },
        },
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
