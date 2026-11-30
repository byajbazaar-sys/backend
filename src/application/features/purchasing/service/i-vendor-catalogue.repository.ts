import { VendorCatalogueEntry, VendorCatalogueEntryFields, VendorCatalogueRate } from '../domain';
import { VendorCatalogueFilterOptions } from '../options';

export const VENDOR_CATALOGUE_REPOSITORY = 'VENDOR_CATALOGUE_REPOSITORY';

export type VendorCatalogueEntryPatch = Partial<VendorCatalogueEntryFields> & {
  imageRefs?: string[];
  rateUpdatedAt?: Date;
};

export interface IVendorCatalogueRepository {
  create(shopId: string, vendorId: string, fields: VendorCatalogueEntryFields): Promise<VendorCatalogueEntry>;
  findById(shopId: string, id: string): Promise<VendorCatalogueEntry | null>;
  findByIds(shopId: string, ids: string[]): Promise<VendorCatalogueEntry[]>;
  update(shopId: string, id: string, patch: VendorCatalogueEntryPatch): Promise<VendorCatalogueEntry | null>;
  delete(shopId: string, id: string): Promise<void>;
  list(options: VendorCatalogueFilterOptions): Promise<{ items: VendorCatalogueEntry[]; total: number }>;
  addRate(shopId: string, rate: Omit<VendorCatalogueRate, 'id' | 'createdAt'>): Promise<void>;
  listRates(shopId: string, entryId: string, limit: number): Promise<VendorCatalogueRate[]>;
}
