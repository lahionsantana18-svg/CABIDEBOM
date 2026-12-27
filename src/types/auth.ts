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

export const BRAZIL_UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
] as const;
