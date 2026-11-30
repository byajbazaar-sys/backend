import { EVendorRateBasis } from '../enums';

/** What a person fills in for something a vendor supplies. */
export interface VendorCatalogueEntryFields {
  name: string;
  /** The vendor's own design / item code. */
  vendorCode: string | null;
  description: string | null;
  metalType: string | null;
  purity: string | null;
  rateBasis: EVendorRateBasis;
  /** Rate per piece or per gram (see rateBasis). */
  rate: number;
  /** Making charges per piece or per gram (same basis as the rate). */
  makingCharges: number;
  approxWeightGrams: number | null;
  minOrderQuantity: number | null;
  leadTimeDays: number | null;
  /** Optional link to a stock item: receiving this entry adds to that item's stock. Null = standalone. */
  inventoryItemId: string | null;
  isActive: boolean;
}
