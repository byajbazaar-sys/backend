import { PurchaseHeader } from './purchase-header';
import { PurchaseLine } from './purchase-line';
import { PurchasePayment } from './purchase-payment';
import { PurchaseReceipt } from './purchase-receipt';
import { PurchaseTotals } from './purchase-totals';

export interface Purchase extends PurchaseHeader, PurchaseTotals {
  id: string;
  shopId: string;
  vendorId: string;
  vendorName: string;
  purchaseNumber: string;
  cancelledAt: Date | null;
  cancelReason: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  /** Present on a single purchase; empty in lists. */
  lines: PurchaseLine[];
  receipts: PurchaseReceipt[];
  payments: PurchasePayment[];
}
