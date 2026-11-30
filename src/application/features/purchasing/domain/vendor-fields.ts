/** What a person fills in for a vendor (supplier / karigar / wholesaler). */
export interface VendorFields {
  name: string;
  contactPerson: string | null;
  phone: string | null;
  alternatePhone: string | null;
  email: string | null;
  gstin: string | null;
  pan: string | null;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  /** What they supply, e.g. "gold", "silver payal", "karigar". */
  tags: string[];
  notes: string | null;
  upiId: string | null;
  bankAccountName: string | null;
  bankAccountNumber: string | null;
  bankIfsc: string | null;
  isActive: boolean;
}
