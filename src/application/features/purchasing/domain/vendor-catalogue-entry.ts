import { LinkedStockItem } from './linked-stock-item';
import { VendorCatalogueEntryFields } from './vendor-catalogue-entry-fields';

export interface VendorCatalogueEntry extends VendorCatalogueEntryFields {
  id: string;
  shopId: string;
  vendorId: string;
  /** Storage keys (or URLs) of the photos, the cover first. */
  imageRefs: string[];
  rateUpdatedAt: Date;
  createdAt: Date;
  updatedAt: Date;
  /** Filled by the service for responses. */
  imageUrls?: string[];
  imageIds?: string[];
  linkedItem?: LinkedStockItem | null;
}
