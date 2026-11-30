import { ApiProperty } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';

import { PurchaseResponseModel } from './purchase-response.model';
import { PurchasingPagedMetaResponseModel } from './purchasing-paged-meta-response.model';

export class PurchasesPagedResponseModel {
  @Expose()
  @Type(() => PurchaseResponseModel)
  @ApiProperty({ type: [PurchaseResponseModel] })
  items: PurchaseResponseModel[];
  @Expose() @Type(() => PurchasingPagedMetaResponseModel) @ApiProperty() meta: PurchasingPagedMetaResponseModel;
}
