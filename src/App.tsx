import { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { initHeroCanvas } from './webgl/heroCanvas';
import CustomerAccountModal from './components/CustomerAccountModal';
import AdminPanelModal from './components/AdminPanelModal';
import ReviewModal from './components/ReviewModal';
import BagDrawer, { type BagItem } from './components/BagDrawer';
import CancelOrderModal from './components/CancelOrderModal';
import MyOrdersModal from './components/MyOrdersModal';
import StorefrontHome from './components/StorefrontHome';
import ProductLandingPage from './components/ProductLandingPage';
import SeoHead, { type SeoProductEntry } from './components/SeoHead';
import { trackMetaPixelEvent } from './utils/metaPixel';
import { buildPathWithUtm, captureUtmParams } from './utils/utm';
import {
  PRODUCTS_BY_ID,
  resolveKitById,
  resolveRouteProduct,
  STOREFRONT_PRODUCTS,
  type ActiveProductId,
  type ProductKitOption,
  type ProductPageConfig,
} from './catalog/products';
import type {
  AuthRole,
  CustomerAddress,
  CustomerUser,
} from './types/auth';
import type { PublicReview } from './types/reviews';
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

gsap.registerPlugin(ScrollTrigger);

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

function WhatsAppIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.5 0 .16 5.34.16 11.9c0 2.1.55 4.15 1.59 5.95L0 24l6.33-1.66a11.85 11.85 0 0 0 5.73 1.46h.01c6.55 0 11.89-5.34 11.89-11.9 0-3.18-1.24-6.17-3.44-8.42zM12.07 21.8h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.76.99 1-3.66-.24-.38a9.88 9.88 0 0 1-1.51-5.26c0-5.46 4.44-9.9 9.91-9.9 2.64 0 5.13 1.03 7 2.9a9.83 9.83 0 0 1 2.9 7c0 5.46-4.44 9.9-9.9 9.9zm5.43-7.41c-.3-.15-1.76-.87-2.04-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.22 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.62.71.23 1.36.2 1.87.12.57-.08 1.76-.72 2.01-1.42.25-.7.25-1.29.17-1.42-.07-.12-.27-.2-.57-.35z" />
    </svg>
  );
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );
  const [selectedKitByProduct, setSelectedKitByProduct] = useState<
    Record<ActiveProductId, string>
  >({
    veludo: PRODUCTS_BY_ID.veludo.defaultKitId,
    madeira: PRODUCTS_BY_ID.madeira.defaultKitId,
    plastico: PRODUCTS_BY_ID.plastico.defaultKitId,
  });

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
  const [reviewsLoading, setReviewsLoading] = useState<boolean>(true);
  const [shippingPackages, setShippingPackages] = useState<
    Record<string, ShippingPackageSpec>
  >({});
  const [bagOpen, setBagOpen] = useState<boolean>(false);

  const [bagEntries, setBagEntries] = useState<
    Array<{ productId: ActiveProductId; kitId: string; qty: number }>
  >(() => {
    try {
      const raw = window.localStorage.getItem('cabide_bom_bag_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((it) => {
        if (!it || !Number.isInteger(it.qty) || it.qty <= 0) return false;
        return Boolean(resolveKitById(String(it.productId || ''), String(it.kitId || '')));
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
  const lastViewContentKeyRef = useRef<string>('');

  const activeProductId = resolveRouteProduct(pathname);
  const activeProduct = activeProductId ? PRODUCTS_BY_ID[activeProductId] : null;
  const activeSelectedKit = activeProduct
    ? activeProduct.kits.find((k) => k.id === selectedKitByProduct[activeProduct.id]) ??
      activeProduct.kits[0]
    : null;

  // Capture ad UTM parameters immediately on load
  useEffect(() => {
    captureUtmParams();
  }, []);

  // Browser back/forward navigation
  useEffect(() => {
    const onPopState = () => {
      captureUtmParams();
      setPathname(window.location.pathname || '/');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateTo = (targetPath: string) => {
    const fullUrl = buildPathWithUtm(targetPath);
    if (window.location.pathname + window.location.search !== fullUrl) {
      window.history.pushState({}, '', fullUrl);
    }
    setPathname(targetPath);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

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

  const fetchPublicReviews = () => {
    fetch('/api/reviews')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) {
          setReviews(Array.isArray(data.reviews) ? data.reviews : []);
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
    let lastPackagesFetchAt = Date.now();
    fetchPublicShippingPackages();
    const refreshPackagesThrottled = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastPackagesFetchAt < 5000) return;
      lastPackagesFetchAt = now;
      fetchPublicShippingPackages();
    };
    window.addEventListener('focus', refreshPackagesThrottled);
    document.addEventListener('visibilitychange', refreshPackagesThrottled);
    return () => {
      window.removeEventListener('focus', refreshPackagesThrottled);
      document.removeEventListener('visibilitychange', refreshPackagesThrottled);
    };
  }, []);

  // Track Meta Pixel ViewContent for each product page & selected kit
  useEffect(() => {
    if (!activeProduct || !activeSelectedKit) return;
    const key = `${activeProduct.id}:${activeSelectedKit.id}`;
    if (lastViewContentKeyRef.current === key) return;
    lastViewContentKeyRef.current = key;
    trackMetaPixelEvent('ViewContent', {
      content_name: activeProduct.name,
      content_ids: [activeSelectedKit.id],
      content_type: 'product',
      value: Number(activeSelectedKit.price.toFixed(2)),
      currency: 'BRL',
    });
  }, [activeProduct, activeSelectedKit]);

  // Subtle ambient canvas & smooth Lenis scroll on product pages
  useEffect(() => {
    if (!activeProductId) return;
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
  }, [activeProductId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (reviewOpen) setReviewOpen(false);
        else if (adminOpen) setAdminOpen(false);
        else if (accountOpen) setAccountOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [accountOpen, adminOpen, reviewOpen]);

  const seoProducts: SeoProductEntry[] = useMemo(() => {
    const list = activeProduct ? [activeProduct] : STOREFRONT_PRODUCTS;
    return list.map((p) => ({
      id: p.id,
      name: p.name,
      slug: p.slug,
      description: p.seoDescription,
      image: p.cutoutImage,
      freeShippingAllBr: p.id === 'veludo' || p.id === 'madeira',
      kits: p.kits.map((k) => ({
        id: k.id,
        label: k.label,
        units: k.units,
        price: k.price,
      })),
    }));
  }, [activeProduct]);

  const resolvedBagItems: BagItem[] = useMemo(() => {
    const out: BagItem[] = [];
    for (const entry of bagEntries) {
      const resolved = resolveKitById(entry.productId, entry.kitId);
      if (!resolved) continue;
      out.push({
        productId: resolved.product.id,
        productName: resolved.product.name,
        kitId: resolved.kit.id,
        label: resolved.kit.label,
        units: resolved.kit.units,
        qty: entry.qty,
        image: resolved.product.cutoutImage,
        unitPrice: resolved.kit.price,
      });
    }
    return out;
  }, [bagEntries]);

  const bagItemCount = resolvedBagItems.reduce((sum, it) => sum + it.qty, 0);

  const handleBuyKit = (product: ProductPageConfig, kit: ProductKitOption) => {
    const maxAllowed = 50;
    trackMetaPixelEvent('AddToCart', {
      content_name: product.name,
      content_ids: [kit.id],
      content_type: 'product',
      num_items: 1,
      value: Number(kit.price.toFixed(2)),
      currency: 'BRL',
    });
    setBagEntries((prev) => {
      const idx = prev.findIndex(
        (it) => it.productId === product.id && it.kitId === kit.id
      );
      if (idx >= 0) {
        const next = prev.slice();
        next[idx] = {
          ...next[idx],
          qty: Math.min(maxAllowed, next[idx].qty + 1),
        };
        return next;
      }
      return [...prev, { productId: product.id, kitId: kit.id, qty: 1 }];
    });
    setBagOpen(true);
  };

  const updateBagQty = (
    productId: 'veludo' | 'madeira' | 'plastico' | 'infantil',
    kitId: string,
    delta: number
  ) => {
    const maxAllowed = 50;
    setBagEntries((prev) =>
      prev
        .map((it) =>
          it.productId === productId && it.kitId === kitId
            ? { ...it, qty: Math.min(maxAllowed, it.qty + delta) }
            : it
        )
        .filter((it) => it.qty > 0)
    );
  };

  const removeBagItem = (
    productId: 'veludo' | 'madeira' | 'plastico' | 'infantil',
    kitId: string
  ) => {
    setBagEntries((prev) =>
      prev.filter((it) => !(it.productId === productId && it.kitId === kitId))
    );
  };

  const clearBag = () => setBagEntries([]);

  const displayWhatsApp = formatDisplayWhatsApp(storeConfig.whatsapp);
  const displayCnpj = storeConfig.cnpj || '66.336.797/0001-00';
  const generalWhatsappUrl = buildWhatsAppOrderUrl(
    'Olá! Vim pelo site da CABIDE BOM e preciso de suporte.',
    storeConfig.whatsapp
  );

  const seoTitle = activeProduct
    ? activeProduct.seoTitle
    : 'CABIDE BOM — Cabides de Veludo, Madeira e Plástico';
  const seoDesc = activeProduct
    ? activeProduct.seoDescription
    : 'Escolha seu cabide ideal: Veludo Preto, Madeira Natural ou Plástico Preto. Kits a partir de 20 unidades com pagamento via Pix.';
  const seoImage = activeProduct
    ? activeProduct.cutoutImage
    : '/assets/cabide/cabide-hero.png';

  return (
    <>
      <SeoHead
        title={seoTitle}
        description={seoDesc}
        canonicalPath={activeProduct ? activeProduct.slug : '/'}
        ogType={activeProduct ? 'product' : 'website'}
        image={seoImage}
        products={seoProducts}
      />

      {/* Menu superior enxuto — sem botão de compra */}
      <header className="site-header" id="site-header">
        <div className="container header-inner lp-header-inner">
          <a
            href={buildPathWithUtm('/')}
            className="brand-wordmark"
            onClick={(e) => {
              e.preventDefault();
              navigateTo('/');
            }}
          >
            CABIDE BOM
          </a>

          {activeProduct && (
            <nav className="header-nav" aria-label="Navegação da página">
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
          )}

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
            {activeProduct ? (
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
            ) : (
              <div className="mobile-menu-links">
                {STOREFRONT_PRODUCTS.map((p) => (
                  <a
                    key={p.id}
                    href={buildPathWithUtm(p.slug)}
                    className="mobile-menu-link"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateTo(p.slug);
                    }}
                  >
                    {p.name}
                  </a>
                ))}
              </div>
            )}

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
              {activeProduct && (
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
              )}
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
        {activeProduct && activeSelectedKit ? (
          <ProductLandingPage
            product={activeProduct}
            selectedKit={activeSelectedKit}
            onSelectKit={(kitId) =>
              setSelectedKitByProduct((prev) => ({
                ...prev,
                [activeProduct.id]: kitId,
              }))
            }
            onBuyKit={handleBuyKit}
            reviews={reviews}
            reviewsLoading={reviewsLoading}
            onOpenReview={() => setReviewOpen(true)}
            onOpenMyOrders={() => setMyOrdersOpen(true)}
            whatsappUrl={generalWhatsappUrl}
            displayWhatsApp={displayWhatsApp}
            heroCanvasRef={heroCanvasRef}
          />
        ) : (
          <StorefrontHome
            onNavigateProduct={(product) => navigateTo(product.slug)}
          />
        )}
      </main>

      <footer className={`site-footer${activeProduct ? '' : ' is-vitrine'}`}>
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

      {/* Todos os modais e integrações originais preservados 100% */}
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
        productId={activeProduct?.id ?? 'veludo'}
        productName={activeProduct?.name ?? 'Cabide de Veludo Preto'}
        productImage={activeProduct?.cutoutImage ?? '/assets/cabide/cabide-hero.png'}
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
          // Estrutura com vitrine fixa e páginas por produto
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
