import { NewPurchaseLine, Purchase, PurchaseHeader, PurchasePayment, PurchaseReceipt, PurchaseTotals } from '../domain';
import { PurchasesFilterOptions } from '../options';

export const PURCHASES_REPOSITORY = 'PURCHASES_REPOSITORY';

export interface NewPurchase extends PurchaseHeader, PurchaseTotals {
  shopId: string;
  vendorId: string;
  purchaseNumber: string;
  createdBy: string | null;
}

export type PurchasePatch = Partial<PurchaseHeader & PurchaseTotals> & {
  cancelledAt?: Date | null;
  cancelReason?: string | null;
};

/**
 * Purchases with their lines, deliveries (receipts) and payments. Writes join the caller's transaction (unit of
 * work); `findById(…, { lock: true })` locks the purchase row for the rest of it.
 */
export interface IPurchasesRepository {
  nextPurchaseNumber(shopId: string): Promise<string>;
  create(purchase: NewPurchase, lines: NewPurchaseLine[]): Promise<string>;
  findById(shopId: string, id: string, options?: { lock?: boolean }): Promise<Purchase | null>;
  update(shopId: string, id: string, patch: PurchasePatch): Promise<void>;
  replaceLines(shopId: string, purchaseId: string, lines: NewPurchaseLine[]): Promise<void>;
  setLineReceived(shopId: string, lineId: string, receivedQuantity: number): Promise<void>;
  addReceipt(shopId: string, purchaseId: string, receipt: Omit<PurchaseReceipt, 'id' | 'createdAt'>): Promise<void>;
  addPayment(shopId: string, payment: Omit<PurchasePayment, 'id' | 'createdAt'>): Promise<void>;
  deletePayment(shopId: string, purchaseId: string, paymentId: string): Promise<boolean>;
  list(options: PurchasesFilterOptions): Promise<{ items: Purchase[]; total: number }>;
}
