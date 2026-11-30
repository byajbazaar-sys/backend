import { EVendorRateBasis } from '../enums';

/** One line of a purchase. Name, code and rate are copied from the catalogue when the purchase is made. */
export interface PurchaseLine {
  id: string;
  position: number;
  catalogueEntryId: string | null;
  inventoryItemId: string | null;
  description: string;
  vendorCode: string | null;
  rateBasis: EVendorRateBasis;
  rate: number;
  quantity: number;
  /** Total weight of the line (grams) — required when priced per gram. */
  weightGrams: number | null;
  /** Total making charges of the line. */
  makingCharges: number;
  amount: number;
  receivedQuantity: number;
}
