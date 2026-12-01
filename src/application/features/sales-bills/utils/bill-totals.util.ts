import { EDocumentType } from '../enums';

/** GST on jewellery: 1.5% CGST + 1.5% SGST on the amount after discount. */
export const DEFAULT_CGST_RATE = 1.5;
export const DEFAULT_SGST_RATE = 1.5;

export interface BillTotals {
  cgstRate: number;
  sgstRate: number;
  cgstAmount: number;
  sgstAmount: number;
  taxAmount: number;
  roundOff: number;
  grandTotal: number;
}

/** Normal (GST) bill: CGST + SGST on (subtotal − discount), grand total rounded to the rupee. */
export function computeGstTotals(subtotal: number, discount: number): BillTotals {
  const taxable = Math.max(0, subtotal - discount);
  const cgstRate = DEFAULT_CGST_RATE;
  const sgstRate = DEFAULT_SGST_RATE;
  const cgstAmount = Math.round(taxable * (cgstRate / 100) * 100) / 100;
  const sgstAmount = Math.round(taxable * (sgstRate / 100) * 100) / 100;
  const totalWithTax = taxable + cgstAmount + sgstAmount;
  const grandTotal = Math.round(totalWithTax);
  const roundOff = Math.round((grandTotal - totalWithTax) * 100) / 100;
  return { cgstRate, sgstRate, cgstAmount, sgstAmount, taxAmount: cgstAmount + sgstAmount, roundOff, grandTotal };
}

/** Informal (kachha) bill: no tax, rounded to the rupee. */
export function computeInformalTotals(subtotal: number, discount: number): BillTotals {
  const taxable = Math.max(0, subtotal - discount);
  const grandTotal = Math.round(taxable);
  return {
    cgstRate: 0,
    sgstRate: 0,
    cgstAmount: 0,
    sgstAmount: 0,
    taxAmount: 0,
    roundOff: Math.round((grandTotal - taxable) * 100) / 100,
    grandTotal,
  };
}

export function computeBillTotals(documentType: EDocumentType, subtotal: number, discount: number): BillTotals {
  return documentType === EDocumentType.InformalBill
    ? computeInformalTotals(subtotal, discount)
    : computeGstTotals(subtotal, discount);
}
