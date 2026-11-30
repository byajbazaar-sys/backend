import { ApiProperty } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';

import { PurchasingPagedMetaResponseModel } from './purchasing-paged-meta-response.model';
import { VendorCatalogueEntryResponseModel } from './vendor-catalogue-entry-response.model';

export class VendorCataloguePagedResponseModel {
  @Expose()
  @Type(() => VendorCatalogueEntryResponseModel)
  @ApiProperty({ type: [VendorCatalogueEntryResponseModel] })
  items: VendorCatalogueEntryResponseModel[];

  @Expose() @Type(() => PurchasingPagedMetaResponseModel) @ApiProperty() meta: PurchasingPagedMetaResponseModel;
}
