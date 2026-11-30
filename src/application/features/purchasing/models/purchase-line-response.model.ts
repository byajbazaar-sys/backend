import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';

import { EVendorRateBasis } from '../enums';

export class PurchaseLineResponseModel {
  @Expose() @ApiProperty() id: string;
  @Expose() @ApiProperty() position: number;
  @Expose() @ApiPropertyOptional({ nullable: true }) catalogueEntryId: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) inventoryItemId: string | null;
  @Expose() @ApiProperty() description: string;
  @Expose() @ApiPropertyOptional({ nullable: true }) vendorCode: string | null;
  @Expose() @ApiProperty({ enum: EVendorRateBasis }) rateBasis: EVendorRateBasis;
  @Expose() @ApiProperty() rate: number;
  @Expose() @ApiProperty() quantity: number;
  @Expose() @ApiPropertyOptional({ nullable: true }) weightGrams: number | null;
  @Expose() @ApiProperty() makingCharges: number;
  @Expose() @ApiProperty() amount: number;
  @Expose() @ApiProperty() receivedQuantity: number;
}
