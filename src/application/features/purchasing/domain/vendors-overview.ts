/** Totals across the shop's vendors and purchases, plus the values the vendor filters offer. */
export interface VendorsOverview {
  totalVendors: number;
  activeVendors: number;
  outstanding: number;
  openPurchases: number;
  overduePurchases: number;
  purchasedThisMonth: number;
  paidThisMonth: number;
  tags: string[];
  cities: string[];
}
