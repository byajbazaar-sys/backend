import { ESortOrder } from '@shared-libs';

import { EVendorRateBasis } from '../enums';

export interface VendorCatalogueFilterOptions {
  shopId: string;
  vendorId: string;
  page: number;
  limit: number;
  search?: string;
  /** linked = tied to a stock item, standalone = not. */
  link?: 'linked' | 'standalone';
  isActive?: boolean;
  metalType?: string;
  rateBasis?: EVendorRateBasis;
  sortField: 'name' | 'rate' | 'rateUpdatedAt' | 'createdAt';
  sortOrder: ESortOrder;
}
