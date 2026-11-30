import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';

import { EPurchasePaymentMethod } from '../enums';

export class PurchasePaymentResponseModel {
  @Expose() @ApiProperty() id: string;
  @Expose() @ApiProperty() amount: number;
  @Expose() @ApiProperty() paidAt: Date;
  @Expose() @ApiProperty({ enum: EPurchasePaymentMethod }) method: EPurchasePaymentMethod;
  @Expose() @ApiPropertyOptional({ nullable: true }) reference: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) note: string | null;
  @Expose() @ApiProperty() createdAt: Date;
}
