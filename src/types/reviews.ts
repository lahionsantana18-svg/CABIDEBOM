export type ReviewProductId = 'veludo' | 'madeira' | 'plastico' | 'infantil';

export interface OrderItemSummary {
  productId: ReviewProductId;
  productName: string;
  kitId: string;
  label: string;
  units: number;
  qty: number;
  price: number;
}

export interface StoredOrderSummary {
  code: string;
  firstName: string;
  city: string;
  items: OrderItemSummary[];
  total: number;
  createdAt: string;
  deliveryStatus: 'pending' | 'received';
  receivedAt: string | null;
  reviewedProductIds: ReviewProductId[];
}

export interface PublicReview {
  id: string;
  productId: ReviewProductId;
  productName: string;
  rating: number;
  authorName: string;
  city: string;
  comment: string;
  photoUrl?: string;
  createdAt: string;
  verified: boolean;
}

export type ReviewModerationStatus = 'pending' | 'approved' | 'rejected';

export interface AdminReviewItem {
  id: string;
  productId: ReviewProductId;
  productName: string;
  rating: number;
  authorName: string;
  customerEmail?: string;
  comment: string;
  photoUrl?: string;
  status: ReviewModerationStatus;
  createdAt: string;
  reviewedAt?: string | null;
}

export interface AdminReviewsCounts {
  pending: number;
  approved: number;
  rejected: number;
  total: number;
}

export interface ReviewStats {
  count: number;
  average: number;
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
  byProduct: Record<ReviewProductId, { count: number; average: number }>;
}

export const EMPTY_REVIEW_STATS: ReviewStats = {
  count: 0,
  average: 0,
  distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
  byProduct: {
    veludo: { count: 0, average: 0 },
    madeira: { count: 0, average: 0 },
    plastico: { count: 0, average: 0 },
    infantil: { count: 0, average: 0 },
  },
};

export const ORDERS_STORAGE_KEY = 'cabide_bom_orders_v1';

export function loadLocalOrders(): StoredOrderSummary[] {
  try {
    const raw = window.localStorage.getItem(ORDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalOrders(orders: StoredOrderSummary[]): void {
  try {
    window.localStorage.setItem(
      ORDERS_STORAGE_KEY,
      JSON.stringify(orders.slice(0, 20))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function formatShortDateBR(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}
