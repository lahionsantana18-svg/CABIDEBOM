export interface StorePaymentConfig {
  cnpj: string;
  merchantName: string;
  merchantCity: string;
  whatsapp: string;
}

export const DEFAULT_CNPJ = '66.336.797/0001-00';
export const DEFAULT_WHATSAPP_DIGITS = '5511932343284';
export const DEFAULT_WHATSAPP_DISPLAY = '(11) 93234-3284';

/**
 * Dados oficiais da loja.
 * Os pagamentos online do site são processados exclusivamente pela API do Banco Cora (Pix dinâmico e Boleto bancário).
 */
export const DEFAULT_STORE_CONFIG: StorePaymentConfig = {
  cnpj: DEFAULT_CNPJ,
  merchantName: 'CABIDE BOM',
  merchantCity: 'SAO PAULO',
  whatsapp: DEFAULT_WHATSAPP_DIGITS,
};

const STORAGE_KEY = 'cabide_bom_store_config_v2';

export function loadStoreConfig(): StorePaymentConfig {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STORE_CONFIG };
    const parsed = JSON.parse(raw) as Partial<StorePaymentConfig>;
    return {
      cnpj:
        typeof parsed.cnpj === 'string' && parsed.cnpj.trim()
          ? parsed.cnpj.trim()
          : DEFAULT_STORE_CONFIG.cnpj,
      merchantName:
        typeof parsed.merchantName === 'string' && parsed.merchantName.trim()
          ? parsed.merchantName
          : DEFAULT_STORE_CONFIG.merchantName,
      merchantCity:
        typeof parsed.merchantCity === 'string' && parsed.merchantCity.trim()
          ? parsed.merchantCity
          : DEFAULT_STORE_CONFIG.merchantCity,
      whatsapp:
        typeof parsed.whatsapp === 'string' && parsed.whatsapp.trim()
          ? parsed.whatsapp.trim()
          : DEFAULT_STORE_CONFIG.whatsapp,
    };
  } catch {
    return { ...DEFAULT_STORE_CONFIG };
  }
}

export function hasSavedStoreConfig(): boolean {
  try {
    return Boolean(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return false;
  }
}

export function saveStoreConfig(config: StorePaymentConfig): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors in restricted frames
  }
}

export async function fetchPublicStoreConfig(): Promise<StorePaymentConfig | null> {
  try {
    const res = await fetch('/api/config/public', {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<StorePaymentConfig>;

    return {
      cnpj:
        typeof data.cnpj === 'string' && data.cnpj.trim()
          ? data.cnpj.trim()
          : DEFAULT_STORE_CONFIG.cnpj,
      merchantName:
        typeof data.merchantName === 'string' && data.merchantName.trim()
          ? data.merchantName.trim()
          : DEFAULT_STORE_CONFIG.merchantName,
      merchantCity:
        typeof data.merchantCity === 'string' && data.merchantCity.trim()
          ? data.merchantCity.trim()
          : DEFAULT_STORE_CONFIG.merchantCity,
      whatsapp:
        typeof data.whatsapp === 'string' && data.whatsapp.trim()
          ? data.whatsapp.trim()
          : DEFAULT_STORE_CONFIG.whatsapp,
    };
  } catch {
    return null;
  }
}

export function formatWhatsAppDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  return digits;
}

export function formatDisplayWhatsApp(raw?: string): string {
  const digits = formatWhatsAppDigits(raw || DEFAULT_WHATSAPP_DIGITS);
  const local = digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits;
  if (local.length === 11) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  }
  if (local.length === 10) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  }
  return DEFAULT_WHATSAPP_DISPLAY;
}

export function buildWhatsAppOrderUrl(message: string, rawPhone?: string): string {
  const digits =
    formatWhatsAppDigits(rawPhone || DEFAULT_WHATSAPP_DIGITS) || DEFAULT_WHATSAPP_DIGITS;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
