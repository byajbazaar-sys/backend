import { PurchaseReceiptLine } from './purchase-receipt-line';

/** One delivery from the vendor (all or part of a purchase). */
export interface PurchaseReceipt {
  id: string;
  receivedAt: Date;
  note: string | null;
  createdBy: string | null;
  lines: PurchaseReceiptLine[];
  createdAt: Date;
}
