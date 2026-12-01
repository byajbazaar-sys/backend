import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';

import { MarketingImageInputModel } from './marketing-image-input.model';
import { MAX_REFERENCE_UPLOADS } from '../utils/product-photos';

/**
 * One product of a batch: an inventory item (all its stored photos are used) or an uploaded photo, plus optional
 * reference photos of the same product. Each product becomes its own campaign / photoshoot.
 */
export class MarketingProductRequestModel {
  @ApiPropertyOptional({ description: 'This inventory item (all its photos: the first is the main one)' })
  @IsOptional()
  @IsUUID()
  inventoryItemId?: string;

  @ApiPropertyOptional({ type: MarketingImageInputModel, description: 'Or an uploaded photo (no inventory item)' })
  @IsOptional()
  @ValidateNested()
  @Type(() => MarketingImageInputModel)
  image?: MarketingImageInputModel;

  @ApiPropertyOptional({
    type: [MarketingImageInputModel],
    maxItems: MAX_REFERENCE_UPLOADS,
    description: 'Extra photos of this same product (other angles, close-ups)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_REFERENCE_UPLOADS)
  @ValidateNested({ each: true })
  @Type(() => MarketingImageInputModel)
  references?: MarketingImageInputModel[];

  @ApiPropertyOptional({ description: 'Product name (defaults to the item name)' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string;
}
