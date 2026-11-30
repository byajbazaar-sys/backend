import { PartialType } from '@nestjs/swagger';

import { CreateVendorRequestModel } from './create-vendor-request.model';

/** Fields left out stay as they are; null (or "") clears a field. */
export class UpdateVendorRequestModel extends PartialType(CreateVendorRequestModel) {}
