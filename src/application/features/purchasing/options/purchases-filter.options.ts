import { ESortOrder } from '@shared-libs';

import { EPurchasePaymentStatus, EPurchaseStatus } from '../enums';

export interface PurchasesFilterOptions {
  shopId: string;
  page: number;
  limit: number;
  /** Purchase number, vendor bill number, vendor name or a line's description / code. */
  search?: string;
  vendorId?: string;
  status?: EPurchaseStatus;
  paymentStatus?: EPurchasePaymentStatus;
  /** Order date range (YYYY-MM-DD, inclusive). */
  dateFrom?: string;
  dateTo?: string;
  /** Expected date passed and not fully received. */
  overdue?: boolean;
  /** Only purchases with something still to pay. */
  hasBalance?: boolean;
  today: string;
  sortField: 'orderDate' | 'expectedDate' | 'totalAmount' | 'balance' | 'createdAt';
  sortOrder: ESortOrder;
}
