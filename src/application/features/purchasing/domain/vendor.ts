import { VendorBalance } from './vendor-balance';
import { VendorFields } from './vendor-fields';

export interface Vendor extends VendorFields {
  id: string;
  shopId: string;
  balance: VendorBalance;
  catalogueCount: number;
  createdAt: Date;
  updatedAt: Date;
}
