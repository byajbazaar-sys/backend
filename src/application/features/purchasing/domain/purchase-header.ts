/** The editable header of a purchase. */
export interface PurchaseHeader {
  orderDate: string;
  expectedDate: string | null;
  vendorReference: string | null;
  notes: string | null;
  discountAmount: number;
  taxAmount: number;
  otherCharges: number;
}
