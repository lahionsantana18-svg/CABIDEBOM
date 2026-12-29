export type WhatsAppClickProduct = 'veludo' | 'madeira' | 'oferta_relampago';

export interface WhatsAppSummaryBucket {
  veludo: number;
  madeira: number;
  oferta_relampago: number;
  total: number;
}

export interface WhatsAppClickSummary {
  today: WhatsAppSummaryBucket;
  last7Days: WhatsAppSummaryBucket;
  last30Days: WhatsAppSummaryBucket;
  updatedAt: string;
}

export interface FlashSaleConfig {
  enabled: boolean;
  active: boolean;
  expired: boolean;
  veludoPrice: number;
  madeiraPrice: number;
  veludoNormalPrice: number;
  madeiraNormalPrice: number;
  endsAt: string | null;
  updatedAt: string | null;
  serverTime?: string;
}

export interface CapybPromoConfig {
  enabled: boolean;
  active: boolean;
  soldOut: boolean;
  promoPrice: number;
  normalPrice: number;
  maxPerOrder: number;
  stockLimit: number | null;
  soldCount: number;
  remainingStock: number | null;
  updatedAt: string | null;
}

