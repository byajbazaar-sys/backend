import { Vendor, VendorFields, VendorsOverview } from '../domain';
import { VendorsFilterOptions } from '../options';

export const VENDORS_REPOSITORY = 'VENDORS_REPOSITORY';

export interface IVendorsRepository {
  create(shopId: string, fields: VendorFields, createdBy: string | null): Promise<Vendor>;
  findById(shopId: string, id: string): Promise<Vendor | null>;
  update(shopId: string, id: string, patch: Partial<VendorFields>): Promise<Vendor | null>;
  delete(shopId: string, id: string): Promise<void>;
  countPurchases(shopId: string, id: string): Promise<number>;
  list(options: VendorsFilterOptions): Promise<{ items: Vendor[]; total: number }>;
  /** `today` and `monthStart` are India dates (YYYY-MM-DD). */
  overview(shopId: string, today: string, monthStart: string): Promise<VendorsOverview>;
}
