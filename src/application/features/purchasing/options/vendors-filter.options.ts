import { ESortOrder } from '@shared-libs';

export interface VendorsFilterOptions {
  shopId: string;
  page: number;
  limit: number;
  /** Name, contact, phone, GSTIN, city — or anything in the vendor's catalogue (name / code). */
  search?: string;
  isActive?: boolean;
  tag?: string;
  city?: string;
  /** Only vendors the shop still owes money to. */
  hasOutstanding?: boolean;
  sortField: 'name' | 'outstanding' | 'totalPurchased' | 'lastPurchaseAt' | 'createdAt';
  sortOrder: ESortOrder;
}
