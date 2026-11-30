import { ApiProperty } from '@nestjs/swagger';
import { Expose } from 'class-transformer';

export class VendorsOverviewResponseModel {
  @Expose() @ApiProperty() totalVendors: number;
  @Expose() @ApiProperty() activeVendors: number;
  @Expose() @ApiProperty({ description: 'Still to pay, all vendors' }) outstanding: number;
  @Expose() @ApiProperty({ description: 'Purchases not fully received' }) openPurchases: number;
  @Expose() @ApiProperty({ description: 'Expected date passed, not fully received' }) overduePurchases: number;
  @Expose() @ApiProperty() purchasedThisMonth: number;
  @Expose() @ApiProperty() paidThisMonth: number;
  @Expose() @ApiProperty({ type: [String] }) tags: string[];
  @Expose() @ApiProperty({ type: [String] }) cities: string[];
}
