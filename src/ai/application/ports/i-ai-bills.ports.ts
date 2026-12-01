/**
 * Sales bills for ByajBazaar AI (MCP / ChatGPT plugin): find and read bills, create bills from stock items and edit
 * them — through the billing service the POS uses (same numbering, GST, stock deduction and bill history).
 * Implemented by infrastructure/adapters/byajbazaar-bills.adapter.ts.
 */
export const AI_BILLS_GATEWAY = 'AI_BILLS_GATEWAY';

export type AiBillDocumentType = 'NORMAL_BILL' | 'INFORMAL_BILL';
export type AiBillPaymentMode = 'CASH' | 'UPI' | 'CARD' | 'BANK_TRANSFER' | 'OTHER';
export type AiMakingChargeMode = 'FIXED' | 'PERCENT' | 'PER_PC' | 'PER_GRAM';

/** A stock item with what billing needs (its stored price, weights and making charge). */
export interface AiBillStockItem {
  id: string;
  itemName: string;
  sku: string;
  barcode: string | null;
  metalType: string;
  purity: string | null;
  grossWeight: number | null;
  netWeight: number | null;
  lessWeight: number | null;
  huid: string | null;
  makingCharges: number;
  makingChargeMode: AiMakingChargeMode;
  /** The tag price stored on the item (0 when none). */
  sellingPrice: number;
  stockQuantity: number;
  status: string | null;
}

export interface AiBillTotals {
  subtotal: number;
  discount: number;
  cgstAmount: number;
  sgstAmount: number;
  taxAmount: number;
  roundOff: number;
  grandTotal: number;
}

export interface AiBillLine {
  id: string;
  inventoryItemId: string | null;
  itemName: string;
  sku: string;
  metalType: string | null;
  purity: string | null;
  netWeight: number | null;
  quantity: number;
  /** Price of one unit (metal value + making). */
  sellingPrice: number;
  makingCharges: number;
  lineTotal: number;
}

export interface AiBill {
  id: string;
  billNumber: string;
  documentType: AiBillDocumentType;
  status: string;
  issuedAt: string | null;
  customerName: string;
  /** Partly hidden (last 4 digits). */
  customerMobile: string | null;
  customerId: string | null;
  paymentMode: string;
  amountReceived: number | null;
  totals: AiBillTotals;
  lines: AiBillLine[];
}

/** One line of a new bill, priced exactly as the POS would. */
export interface AiNewBillLine {
  inventoryItemId: string;
  itemName: string;
  sku: string;
  barcode?: string;
  metalType?: string;
  purity?: string;
  grossWeight?: number;
  netWeight?: number;
  lessWeight?: number;
  huid?: string;
  makingCharges: number;
  sellingPrice: number;
  quantity: number;
  ratePerGram?: number;
}

export interface AiNewBill {
  documentType: AiBillDocumentType;
  customerId?: string;
  customerName?: string;
  customerMobile?: string;
  customerAddress?: string;
  customerGstin?: string;
  paymentMode: AiBillPaymentMode;
  discount?: number;
  amountReceived?: number;
  lines: AiNewBillLine[];
}

export interface AiBillPatch {
  customerName?: string;
  customerMobile?: string;
  customerAddress?: string;
  customerGstin?: string;
  paymentMode?: AiBillPaymentMode;
  discount?: number;
  amountReceived?: number;
  lines?: { id: string; sellingPrice?: number; makingCharges?: number; quantity?: number }[];
}

export interface IAiBillsGateway {
  /** A stock item of this shop by id or exact SKU / barcode; null when not found. */
  stockItem(shopId: string, ref: { itemId?: string; sku?: string }): Promise<AiBillStockItem | null>;
  /** The bill totals the billing service will compute (GST 1.5% + 1.5% on normal bills, rounded to the rupee). */
  totals(documentType: AiBillDocumentType, subtotal: number, discount: number): AiBillTotals;
  /** Line total as billing computes it (price × quantity, in paise precision). */
  lineTotal(sellingPrice: number, quantity: number): number;
  search(
    shopId: string,
    query: { text?: string; customerId?: string; from?: string; to?: string; limit: number },
  ): Promise<{ total: number; bills: AiBill[] }>;
  /** By id or bill number (e.g. INV-2026-12-0007); null when not in this shop. */
  get(shopId: string, idOrNumber: string): Promise<AiBill | null>;
  create(shopId: string, actorUserId: string, bill: AiNewBill): Promise<AiBill>;
  update(shopId: string, actorUserId: string, id: string, patch: AiBillPatch): Promise<AiBill>;
}
