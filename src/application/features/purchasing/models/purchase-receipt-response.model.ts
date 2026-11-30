import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';

import { PurchaseReceiptLineResponseModel } from './purchase-receipt-line-response.model';

export class PurchaseReceiptResponseModel {
  @Expose() @ApiProperty() id: string;
  @Expose() @ApiProperty() receivedAt: Date;
  @Expose() @ApiPropertyOptional({ nullable: true }) note: string | null;

  @Expose()
  @Type(() => PurchaseReceiptLineResponseModel)
  @ApiProperty({ type: [PurchaseReceiptLineResponseModel] })
  lines: PurchaseReceiptLineResponseModel[];

  @Expose() @ApiProperty() createdAt: Date;
}
