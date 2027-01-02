import {
  formatBRL,
  STOREFRONT_PRODUCTS,
  type ProductPageConfig,
} from '../catalog/products';
import { buildPathWithUtm } from '../utils/utm';

interface StorefrontHomeProps {
  onNavigateProduct: (product: ProductPageConfig) => void;
}

export default function StorefrontHome({ onNavigateProduct }: StorefrontHomeProps) {
  return (
    <section className="vitrine-section" aria-label="Vitrine de cabides">
      <div className="container">
        <div className="vitrine-head">
          <h1 className="vitrine-title">Escolha seu cabide</h1>
        </div>

        <div className="vitrine-grid">
          {STOREFRONT_PRODUCTS.map((product) => {
            const firstKit = product.kits[0];
            const href = buildPathWithUtm(product.slug);

            return (
              <article key={product.id} className="vitrine-card">
                <a
                  href={href}
                  className="vitrine-media-link"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigateProduct(product);
                  }}
                >
                  <div className="vitrine-media">
                    <img
                      src={product.vitrineImage}
                      alt={product.vitrineAlt}
                      className="vitrine-img"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                </a>

                <div className="vitrine-body">
                  <h2 className="vitrine-name">{product.name}</h2>

                  <div className="vitrine-price-line">
                    <span className="vitrine-price tabular">
                      A partir de {formatBRL(firstKit.price)}
                    </span>
                    <span className="vitrine-meta">
                      {firstKit.shortLabel} · {product.vitrineShippingTag}
                    </span>
                  </div>

                  <a
                    href={href}
                    className="btn btn-primary vitrine-cta"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigateProduct(product);
                    }}
                  >
                    Ver produto
                  </a>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
