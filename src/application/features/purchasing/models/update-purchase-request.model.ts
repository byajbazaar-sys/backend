import { OmitType, PartialType } from '@nestjs/swagger';

import { CreatePurchaseRequestModel } from './create-purchase-request.model';

/**
 * Changes a purchase. The header can change any time; `lines` (the whole new list) only until something has been
 * received. The vendor cannot change.
 */
export class UpdatePurchaseRequestModel extends PartialType(
  OmitType(CreatePurchaseRequestModel, ['vendorId', 'receiveAll', 'payment'] as const),
) {}
