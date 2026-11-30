import { Purchase, PurchaseView } from '../domain';
import { EPurchaseStatus } from '../enums';
import { roundMoney } from './money.util';

/** `today` is the India date (YYYY-MM-DD). */
export function purchaseViewOf(purchase: Purchase, today: string): PurchaseView {
  const open = purchase.status === EPurchaseStatus.Ordered || purchase.status === EPurchaseStatus.PartiallyReceived;
  return {
    ...purchase,
    balance: purchase.status === EPurchaseStatus.Cancelled ? 0 : roundMoney(purchase.totalAmount - purchase.paidAmount),
    isOverdue: open && !!purchase.expectedDate && purchase.expectedDate < today,
  };
}
