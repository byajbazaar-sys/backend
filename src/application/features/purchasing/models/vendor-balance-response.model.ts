import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';

export class VendorBalanceResponseModel {
  @Expose() @ApiProperty() purchaseCount: number;
  @Expose() @ApiProperty() openPurchaseCount: number;
  @Expose() @ApiProperty() totalPurchased: number;
  @Expose() @ApiProperty() totalPaid: number;
  @Expose() @ApiProperty({ description: 'Still to pay the vendor' }) outstanding: number;
  @Expose() @ApiPropertyOptional({ nullable: true }) lastPurchaseAt: string | null;
}
