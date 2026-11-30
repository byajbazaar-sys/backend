import { EPurchasePaymentStatus, EPurchaseStatus } from '../enums';

/** Figures kept on the purchase row so lists can filter and sort on them. */
export interface PurchaseTotals {
  subtotal: number;
  totalAmount: number;
  paidAmount: number;
  totalQuantity: number;
  receivedQuantity: number;
  status: EPurchaseStatus;
  paymentStatus: EPurchasePaymentStatus;
}
