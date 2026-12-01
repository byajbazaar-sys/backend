import { ApiProperty, PickType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, ValidateNested } from 'class-validator';

import { CreateCampaignRequestModel } from './create-campaign-request.model';
import { MAX_BATCH_PRODUCTS, MarketingProductRequestModel } from '../../../shared';

/** Several products, one campaign each (their photos are never mixed), with the same settings. */
export class CreateCampaignBatchRequestModel extends PickType(CreateCampaignRequestModel, [
  'style',
  'quality',
  'imageMode',
  'videoEngine',
  'motion',
] as const) {
  @ApiProperty({ type: [MarketingProductRequestModel], minItems: 1, maxItems: MAX_BATCH_PRODUCTS })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_BATCH_PRODUCTS)
  @ValidateNested({ each: true })
  @Type(() => MarketingProductRequestModel)
  products: MarketingProductRequestModel[];
}
