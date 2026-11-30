import { PurchaseHeader, PurchaseLine, PurchaseTotals } from '../domain';
import { EPurchasePaymentStatus, EPurchaseStatus, EVendorRateBasis } from '../enums';
import { roundMoney, sumMoney } from './money.util';

/** Line amount: rate × quantity (per piece) or rate × weight (per gram), plus the line's making charges. */
export function purchaseLineAmount(
  line: Pick<PurchaseLine, 'rateBasis' | 'rate' | 'quantity' | 'weightGrams' | 'makingCharges'>,
): number {
  const base =
    line.rateBasis === EVendorRateBasis.Gram ? (line.weightGrams ?? 0) * line.rate : line.quantity * line.rate;
  return roundMoney(base + (line.makingCharges || 0));
}

export function purchaseStatusOf(totalQuantity: number, receivedQuantity: number, cancelled: boolean): EPurchaseStatus {
  if (cancelled) return EPurchaseStatus.Cancelled;
  if (totalQuantity > 0 && receivedQuantity >= totalQuantity) return EPurchaseStatus.Received;
  if (receivedQuantity > 0) return EPurchaseStatus.PartiallyReceived;
  return EPurchaseStatus.Ordered;
}

export function paymentStatusOf(totalAmount: number, paidAmount: number): EPurchasePaymentStatus {
  if (paidAmount > 0 && paidAmount >= totalAmount) return EPurchasePaymentStatus.Paid;
  if (paidAmount > 0) return EPurchasePaymentStatus.Partial;
  return EPurchasePaymentStatus.Unpaid;
}

/** All the stored figures of a purchase from its lines, header and payments. */
export function purchaseTotalsOf(
  lines: Pick<PurchaseLine, 'amount' | 'quantity' | 'receivedQuantity'>[],
  header: Pick<PurchaseHeader, 'discountAmount' | 'taxAmount' | 'otherCharges'>,
  paidAmount: number,
  cancelled: boolean,
): PurchaseTotals {
  const subtotal = sumMoney(lines.map((l) => l.amount));
  const totalAmount = roundMoney(subtotal - header.discountAmount + header.taxAmount + header.otherCharges);
  const totalQuantity = lines.reduce((sum, l) => sum + l.quantity, 0);
  const receivedQuantity = lines.reduce((sum, l) => sum + Math.min(l.receivedQuantity, l.quantity), 0);
  const paid = roundMoney(paidAmount);
  return {
    subtotal,
    totalAmount,
    paidAmount: paid,
    totalQuantity,
    receivedQuantity,
    status: purchaseStatusOf(totalQuantity, receivedQuantity, cancelled),
    paymentStatus: paymentStatusOf(totalAmount, paid),
  };
}

/** India date (YYYY-MM-DD) of an instant — the shop's calendar day. */
export function indiaDate(at: Date): string {
  return new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}
