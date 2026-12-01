import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

import { CreatePhotoshootRequestModel } from './create-photoshoot-request.model';
import { MAX_BATCH_PRODUCTS, MarketingProductRequestModel, PHOTOSHOOT_METALS } from '../../../shared';

/** One product of a photoshoot batch: its photos and what it is. */
export class PhotoshootProductRequestModel extends MarketingProductRequestModel {
  @ApiPropertyOptional({ description: 'What the piece is (necklace, earrings, ring, bangle, kada, …)' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  pieceType?: string;

  @ApiPropertyOptional({ enum: PHOTOSHOOT_METALS })
  @IsOptional()
  @IsIn(PHOTOSHOOT_METALS)
  metal?: string;
}

/** Several products, one photoshoot each (their photos are never mixed), with the same settings. */
export class CreatePhotoshootBatchRequestModel extends PickType(CreatePhotoshootRequestModel, [
  'setting',
  'model',
  'outfit',
  'aspect',
  'imageMode',
] as const) {
  @ApiProperty({ type: [PhotoshootProductRequestModel], minItems: 1, maxItems: MAX_BATCH_PRODUCTS })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_BATCH_PRODUCTS)
  @ValidateNested({ each: true })
  @Type(() => PhotoshootProductRequestModel)
  products: PhotoshootProductRequestModel[];
}
