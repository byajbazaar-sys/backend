import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';

export class PurchaseReceiptLineResponseModel {
  @Expose() @ApiProperty() purchaseLineId: string;
  @Expose() @ApiProperty() quantity: number;
  @Expose() @ApiPropertyOptional({ nullable: true }) inventoryItemId: string | null;
  @Expose() @ApiProperty({ description: 'Added to the linked stock item' }) stockApplied: boolean;
}
