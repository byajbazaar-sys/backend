import { Repository } from 'typeorm';

import { BillCheckEntity } from '../../../infrastructure/persistence/entities/bill-check.entity';
import { PurchaseEntity } from '../../../infrastructure/persistence/entities/purchase.entity';
import { VendorEntity } from '../../../infrastructure/persistence/entities/vendor.entity';

export const BILL_CHECKS_REPOSITORY = 'BILL_CHECKS_REPOSITORY';
export const BILL_CHECKS_VENDOR_REPOSITORY = 'BILL_CHECKS_VENDOR_REPOSITORY';
export const BILL_CHECKS_PURCHASE_REPOSITORY = 'BILL_CHECKS_PURCHASE_REPOSITORY';

export type IBillChecksRepository = Repository<BillCheckEntity>;
export type IBillChecksVendorRepository = Repository<VendorEntity>;
export type IBillChecksPurchaseRepository = Repository<PurchaseEntity>;
