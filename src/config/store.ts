export type PixKeyType = 'cpf' | 'cnpj' | 'email' | 'phone' | 'evp';

export interface StorePaymentConfig {
  pixKeyType: PixKeyType;
  pixKey: string;
  merchantName: string;
  merchantCity: string;
  whatsapp: string;
  cardPaymentUrl: string;
}

/**
 * Dados oficiais de recebimento da loja.
 * O Pix cai diretamente na conta vinculada ao CNPJ 66.336.797/0001-00.
 * Para cartão/boleto na mesma conta, informe um link de pagamento hospedado
 * (ex: Mercado Pago, Asaas, InfinitePay, PagBank ou Stripe) em `cardPaymentUrl`.
 */
export const DEFAULT_STORE_CONFIG: StorePaymentConfig = {
  pixKeyType: 'cnpj',
  pixKey: '66.336.797/0001-00',
  merchantName: 'CABIDE BOM',
  merchantCity: 'SAO PAULO',
  whatsapp: '',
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
        typeof parsed.whatsapp === 'string'
          ? parsed.whatsapp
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

export function saveStoreConfig(config: StorePaymentConfig): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors in restricted frames
  }
}

export function isValidPaymentUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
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
