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
  slug: string;
  description: string;
  image: string;
  freeShippingAllBr?: boolean;
  kits: SeoProductKit[];
}

interface SeoHeadProps {
  title: string;
  description: string;
  canonicalPath: string;
  ogType: 'website' | 'product';
  image: string;
  products: SeoProductEntry[];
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

export default function SeoHead({
  title,
  description,
  canonicalPath,
  ogType,
  image,
  products,
}: SeoHeadProps) {
  useEffect(() => {
    const origin = resolveSiteOrigin();
    const canonicalUrl = `${origin}${canonicalPath.startsWith('/') ? canonicalPath : `/${canonicalPath}`}`;
    const absImage = toAbsoluteUrl(origin, image);

    document.title = title;
    upsertMeta('name', 'description', description);
    upsertCanonical(canonicalUrl);

    upsertMeta('property', 'og:type', ogType);
    upsertMeta('property', 'og:site_name', 'CABIDE BOM');
    upsertMeta('property', 'og:locale', 'pt_BR');
    upsertMeta('property', 'og:url', canonicalUrl);
    upsertMeta('property', 'og:title', title);
    upsertMeta('property', 'og:description', description);
    upsertMeta('property', 'og:image', absImage);

    upsertMeta('name', 'twitter:card', 'summary_large_image');
    upsertMeta('name', 'twitter:title', title);
    upsertMeta('name', 'twitter:description', description);
    upsertMeta('name', 'twitter:image', absImage);
  }, [title, description, canonicalPath, ogType, image]);

  useEffect(() => {
    const origin = resolveSiteOrigin();

    const graph = products.map((product) => {
      const productUrl = `${origin}${product.slug}`;
      return {
        '@type': 'Product',
        '@id': `${productUrl}#product-${product.id}`,
        name: product.name,
        description: product.description,
        image: toAbsoluteUrl(origin, product.image),
        brand: {
          '@type': 'Brand',
          name: 'CABIDE BOM',
        },
        offers: product.kits.map((kit) => ({
          '@type': 'Offer',
          name: `${product.name} — ${kit.label}`,
          sku: kit.id,
          url: productUrl,
          priceCurrency: 'BRL',
          price: Number(kit.price).toFixed(2),
          availability: 'https://schema.org/InStock',
          ...(product.freeShippingAllBr
            ? {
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
              }
            : {}),
          seller: {
            '@type': 'Organization',
            name: 'CABIDE BOM',
          },
        })),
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
