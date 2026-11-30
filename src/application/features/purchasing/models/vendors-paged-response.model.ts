import { ApiProperty } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';

import { PurchasingPagedMetaResponseModel } from './purchasing-paged-meta-response.model';
import { VendorResponseModel } from './vendor-response.model';

export class VendorsPagedResponseModel {
  @Expose() @Type(() => VendorResponseModel) @ApiProperty({ type: [VendorResponseModel] }) items: VendorResponseModel[];
  @Expose() @Type(() => PurchasingPagedMetaResponseModel) @ApiProperty() meta: PurchasingPagedMetaResponseModel;
}
