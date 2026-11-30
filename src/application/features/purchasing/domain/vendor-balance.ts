/** A vendor's purchase totals (cancelled purchases left out). */
export interface VendorBalance {
  purchaseCount: number;
  openPurchaseCount: number;
  totalPurchased: number;
  totalPaid: number;
  /** Still to pay the vendor. */
  outstanding: number;
  lastPurchaseAt: string | null;
}
