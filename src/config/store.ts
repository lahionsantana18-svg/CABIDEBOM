export type PixKeyType = 'cpf' | 'cnpj' | 'email' | 'phone' | 'evp';

export interface StorePaymentConfig {
  pixKeyType: PixKeyType;
  pixKey: string;
  merchantName: string;
  merchantCity: string;
  whatsapp: string;
  cardPaymentUrl: string;
}

export const DEFAULT_WHATSAPP_DIGITS = '5511932343284';
export const DEFAULT_WHATSAPP_DISPLAY = '(11) 93234-3284';

/**
 * Dados oficiais da loja.
 * Os pedidos são finalizados diretamente pelo WhatsApp oficial (11) 93234-3284.
 */
export const DEFAULT_STORE_CONFIG: StorePaymentConfig = {
  pixKeyType: 'cnpj',
  pixKey: '66.336.797/0001-00',
  merchantName: 'CABIDE BOM',
  merchantCity: 'SAO PAULO',
  whatsapp: DEFAULT_WHATSAPP_DIGITS,
  cardPaymentUrl: '',
};

const STORAGE_KEY = 'cabide_bom_payment_config_v1';

export function loadStoreConfig(): StorePaymentConfig {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STORE_CONFIG };
    const parsed = JSON.parse(raw) as Partial<StorePaymentConfig>;
    return {
      pixKeyType: parsed.pixKeyType ?? DEFAULT_STORE_CONFIG.pixKeyType,
      pixKey:
        typeof parsed.pixKey === 'string' && parsed.pixKey.trim()
          ? parsed.pixKey
          : DEFAULT_STORE_CONFIG.pixKey,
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
      cardPaymentUrl:
        typeof parsed.cardPaymentUrl === 'string'
          ? parsed.cardPaymentUrl
          : DEFAULT_STORE_CONFIG.cardPaymentUrl,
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
    const validTypes: PixKeyType[] = ['cpf', 'cnpj', 'email', 'phone', 'evp'];
    const pixKeyType =
      data.pixKeyType && validTypes.includes(data.pixKeyType)
        ? data.pixKeyType
        : DEFAULT_STORE_CONFIG.pixKeyType;
    const cardUrl =
      typeof data.cardPaymentUrl === 'string' && isValidPaymentUrl(data.cardPaymentUrl)
        ? data.cardPaymentUrl.trim()
        : '';

    return {
      pixKeyType,
      pixKey:
        typeof data.pixKey === 'string' && data.pixKey.trim()
          ? data.pixKey.trim()
          : DEFAULT_STORE_CONFIG.pixKey,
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
      cardPaymentUrl: cardUrl,
    };
  } catch {
    return null;
  }
}

export function isValidPaymentUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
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

export function formatDisplayPixKey(key: string, type: PixKeyType): string {
  const digits = key.replace(/\D/g, '');
  if (type === 'cnpj' && digits.length === 14) {
    return digits.replace(
      /^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,
      '$1.$2.$3/$4-$5'
    );
  }
  if (type === 'cpf' && digits.length === 11) {
    return digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  }
  return key.trim();
}
