export interface PurchaseReceiptLine {
  purchaseLineId: string;
  quantity: number;
  inventoryItemId: string | null;
  /** True when the quantity was added to the linked stock item. */
  stockApplied: boolean;
}
