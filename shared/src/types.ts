import type { Permission, Role } from './roles.js';

export type LocationType = 'warehouse' | 'store' | 'fulfillment' | 'transit' | 'other';

export type MovementType =
  | 'receive'
  | 'issue'
  | 'transfer_out'
  | 'transfer_in'
  | 'adjust'
  | 'reserve'
  | 'release'
  | 'sale'
  | 'return'
  | 'count_reconciliation';

export type TransferStatus = 'pending' | 'completed' | 'cancelled';
export type PurchaseOrderStatus =
  | 'draft'
  | 'submitted'
  | 'partially_received'
  | 'received'
  | 'cancelled';
export type SaleStatus = 'pending' | 'fulfilled' | 'partially_returned' | 'returned' | 'cancelled';

export type AlertType =
  | 'low_stock'
  | 'out_of_stock'
  | 'expiring_soon'
  | 'expired'
  | 'unusual_movement'
  | 'purchase_order'
  | 'transfer';

export type AlertSeverity = 'info' | 'warning' | 'critical';

export interface AuthUserDTO {
  id: string;
  email: string;
  name: string;
  jobTitle?: string;
  mfaEnabled: boolean;
  emailVerified: boolean;
}

export interface OrganizationSummaryDTO {
  id: string;
  name: string;
  slug: string;
  currency: string;
  timezone: string;
  role: Role;
  permissions: Permission[];
  allowNegativeStock: boolean;
  lowStockThresholdDays: number;
  expiryWarningDays: number;
  plan: 'starter' | 'growth' | 'enterprise';
  billingStatus: 'trialing' | 'active' | 'past_due';
  onboardingCompleted: boolean;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface ApiSuccess<T> {
  ok: true;
  data: T;
  meta?: Record<string, unknown>;
}

export interface ApiError {
  ok: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface AIStatusDTO {
  configured: boolean;
  provider: 'none' | 'openai' | 'gemini' | 'anthropic';
  model: string | null;
  dailyLimit: number;
  usedToday: number;
  remainingToday: number;
}

