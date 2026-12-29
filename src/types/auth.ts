import type { StoredOrderSummary } from './reviews';

export type AuthRole = 'customer' | 'admin' | null;
export type DatabaseMode = 'mysql' | 'json';

export interface CustomerUser {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  phoneRaw: string;
  cpf: string;
  lgpdConsentAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerAddress {
  id: string;
  customerId?: string;
  label: string;
  cep: string;
  street: string;
  number: string;
  complement: string;
  district: string;
  city: string;
  state: string;
  isDefault: boolean;
  createdAt?: string;
}

export interface CustomerOrder extends StoredOrderSummary {
  status?: string;
}

export interface AdminCustomerRow extends CustomerUser {
  defaultAddress: CustomerAddress | null;
  addressCount: number;
  orderCount: number;
  totalSpent: number;
}

export interface AdminCustomerDetail {
  customer: CustomerUser;
  addresses: CustomerAddress[];
  orders: CustomerOrder[];
}

export interface AdminSetupStatus {
  dbMode: DatabaseMode;
  envConfigured: boolean;
  smtpConfigured?: boolean;
  needsBootstrap: boolean;
}

export interface MelhorEnvioSender {
  name: string;
  phone: string;
  email: string;
  document: string;
  address: string;
  number: string;
  complement: string;
  district: string;
  city: string;
  stateAbbr: string;
  postalCode: string;
  updatedAt?: string;
}

export interface AdminMelhorEnvioStatus {
  configured: boolean;
  connected: boolean;
  sandbox: boolean;
  redirectUri: string;
  expiresAt: string | null;
  originConfigured: boolean;
  sender: MelhorEnvioSender | null;
}

export interface AdminOrderPackageEstimate {
  width: number;
  height: number;
  length: number;
  weight: number;
  insuranceValue: number;
  quantity: number;
  missingShippingSpec?: boolean;
  missingError?: string;
}

export interface AdminOrderRow {
  code: string;
  firstName: string;
  city: string;
  items: CustomerOrder['items'];
  total: number;
  status: string;
  deliveryStatus: 'pending' | 'received';
  createdAt: string;
  coraInvoiceId?: string | null;
  paymentMethod?: string | null;
  recipient: MelhorEnvioSender;
  packageEstimate: AdminOrderPackageEstimate;
}

export interface AdminShipmentRecord {
  id: string;
  orderCode: string;
  protocol: string;
  service: number | null;
  status: string;
  price: string | number | null;
  printUrl: string | null;
  createdAt: string;
  updatedAt: string;
  cancelledAt?: string | null;
}

export const BRAZIL_UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
] as const;
