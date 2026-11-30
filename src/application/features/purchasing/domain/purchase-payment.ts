import { EPurchasePaymentMethod } from '../enums';

export interface PurchasePayment {
  id: string;
  purchaseId: string;
  vendorId: string;
  amount: number;
  paidAt: Date;
  method: EPurchasePaymentMethod;
  reference: string | null;
  note: string | null;
  createdBy: string | null;
  createdAt: Date;
}
