import { Purchase } from './purchase';

/** A purchase as shown: with what is still to pay and whether delivery is late. */
export interface PurchaseView extends Purchase {
  balance: number;
  isOverdue: boolean;
}
