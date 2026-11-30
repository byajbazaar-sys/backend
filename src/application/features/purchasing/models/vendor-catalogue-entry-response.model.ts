import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';

import { EVendorRateBasis } from '../enums';
import { LinkedStockItemResponseModel } from './linked-stock-item-response.model';

export class VendorCatalogueEntryResponseModel {
  @Expose() @ApiProperty() id: string;
  @Expose() @ApiProperty() vendorId: string;
  @Expose() @ApiProperty() name: string;
  @Expose() @ApiPropertyOptional({ nullable: true }) vendorCode: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) description: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) metalType: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) purity: string | null;
  @Expose() @ApiProperty({ enum: EVendorRateBasis }) rateBasis: EVendorRateBasis;
  @Expose() @ApiProperty() rate: number;
  @Expose() @ApiProperty() makingCharges: number;
  @Expose() @ApiPropertyOptional({ nullable: true }) approxWeightGrams: number | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) minOrderQuantity: number | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) leadTimeDays: number | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) inventoryItemId: string | null;

  @Expose()
  @Type(() => LinkedStockItemResponseModel)
  @ApiPropertyOptional({ type: LinkedStockItemResponseModel, nullable: true })
  linkedItem: LinkedStockItemResponseModel | null;

  @Expose() @ApiProperty() isActive: boolean;
  @Expose() @ApiProperty({ type: [String] }) imageUrls: string[];
  @Expose() @ApiProperty({ type: [String] }) imageIds: string[];
  @Expose() @ApiProperty() rateUpdatedAt: Date;
  @Expose() @ApiProperty() createdAt: Date;
  @Expose() @ApiProperty() updatedAt: Date;
}
