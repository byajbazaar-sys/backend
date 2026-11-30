import { PurchaseLine } from './purchase-line';

export type NewPurchaseLine = Omit<PurchaseLine, 'id' | 'receivedQuantity'>;
