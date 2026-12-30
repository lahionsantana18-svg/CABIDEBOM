declare global {
  interface Window {
    fbq?: ((...args: unknown[]) => void) & {
      callMethod?: (...args: unknown[]) => void;
      queue?: unknown[];
      loaded?: boolean;
      version?: string;
      push?: (...args: unknown[]) => void;
    };
  }
}

const PURCHASE_DEDUP_PREFIX = 'cabide_bom_meta_purchase_v1:';
const firedPurchasesMemory = new Set<string>();

export function trackMetaPixelEvent(
  eventName: string,
  params?: Record<string, unknown>,
  options?: { eventID?: string }
): void {
  if (typeof window === 'undefined' || !window.fbq) return;
  try {
    if (options?.eventID) {
      window.fbq('track', eventName, params ?? {}, { eventID: options.eventID });
    } else if (params) {
      window.fbq('track', eventName, params);
    } else {
      window.fbq('track', eventName);
    }
  } catch {
    // Never interrupt storefront or checkout flow if Pixel is blocked
  }
}

export function trackMetaPurchaseOnce(
  orderCode: string,
  params: {
    value: number;
    currency: 'BRL';
    content_ids?: string[];
    content_type?: 'product';
    num_items?: number;
  }
): void {
  const cleanCode = String(orderCode || '').trim().toUpperCase();
  if (!cleanCode) return;
  if (firedPurchasesMemory.has(cleanCode)) return;

  const storageKey = `${PURCHASE_DEDUP_PREFIX}${cleanCode}`;
  try {
    if (window.localStorage.getItem(storageKey)) {
      firedPurchasesMemory.add(cleanCode);
      return;
    }
  } catch {
    // Ignore storage access errors (private browsing, etc.)
  }

  if (typeof window === 'undefined' || !window.fbq) return;

  firedPurchasesMemory.add(cleanCode);
  try {
    window.localStorage.setItem(storageKey, String(Date.now()));
  } catch {
    // Keep in-memory guard even if storage is unavailable
  }

  trackMetaPixelEvent('Purchase', params, { eventID: cleanCode });
}
