/** Limits of the vendors & purchases area. */
export const PURCHASING_LIMITS = {
  /** Photos per catalogue entry (the first is the cover). */
  catalogueImages: 8,
  /** Lines on one purchase. */
  purchaseLines: 100,
  /** Rows per page in lists. */
  pageSize: 100,
} as const;

/** Purchase numbers are per shop: PO-000001, PO-000002 … */
export const PURCHASE_NUMBER_PREFIX = 'PO-';

/** Sort fields of the lists. */
export const VENDOR_SORT_FIELDS = ['name', 'outstanding', 'totalPurchased', 'lastPurchaseAt', 'createdAt'] as const;
export const CATALOGUE_SORT_FIELDS = ['name', 'rate', 'rateUpdatedAt', 'createdAt'] as const;
export const PURCHASE_SORT_FIELDS = ['orderDate', 'expectedDate', 'totalAmount', 'balance', 'createdAt'] as const;
