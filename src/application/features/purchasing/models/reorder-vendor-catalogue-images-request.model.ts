import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsString, MaxLength } from 'class-validator';

export class ReorderVendorCatalogueImagesRequestModel {
  @ApiProperty({ type: [String], description: 'All photo ids of the entry in the new order (the first is the cover)' })
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  imageIds: string[];
}
