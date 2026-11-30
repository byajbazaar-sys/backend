import { PartialType } from '@nestjs/swagger';

import { CreateVendorCatalogueEntryRequestModel } from './create-vendor-catalogue-entry-request.model';

/** Fields left out stay as they are. A new rate or making charge is added to the rate history. */
export class UpdateVendorCatalogueEntryRequestModel extends PartialType(CreateVendorCatalogueEntryRequestModel) {}
