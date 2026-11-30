import { EVendorRateBasis } from '../enums';

/** One rate a vendor quoted for a catalogue entry (rate history, newest first). */
export interface VendorCatalogueRate {
  id: string;
  entryId: string;
  rateBasis: EVendorRateBasis;
  rate: number;
  makingCharges: number;
  note: string | null;
  recordedBy: string | null;
  createdAt: Date;
}
