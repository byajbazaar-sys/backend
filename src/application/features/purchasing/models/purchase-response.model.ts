import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';

import { EPurchasePaymentStatus, EPurchaseStatus } from '../enums';
import { PurchaseLineResponseModel } from './purchase-line-response.model';
import { PurchasePaymentResponseModel } from './purchase-payment-response.model';
import { PurchaseReceiptResponseModel } from './purchase-receipt-response.model';

export class PurchaseResponseModel {
  @Expose() @ApiProperty() id: string;
  @Expose() @ApiProperty() purchaseNumber: string;
  @Expose() @ApiProperty() vendorId: string;
  @Expose() @ApiProperty() vendorName: string;
  @Expose() @ApiProperty({ enum: EPurchaseStatus }) status: EPurchaseStatus;
  @Expose() @ApiProperty({ enum: EPurchasePaymentStatus }) paymentStatus: EPurchasePaymentStatus;
  @Expose() @ApiProperty({ example: '2026-11-30' }) orderDate: string;
  @Expose() @ApiPropertyOptional({ nullable: true }) expectedDate: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) vendorReference: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) notes: string | null;
  @Expose() @ApiProperty() subtotal: number;
  @Expose() @ApiProperty() discountAmount: number;
  @Expose() @ApiProperty() taxAmount: number;
  @Expose() @ApiProperty() otherCharges: number;
  @Expose() @ApiProperty() totalAmount: number;
  @Expose() @ApiProperty() paidAmount: number;
  @Expose() @ApiProperty({ description: 'Still to pay' }) balance: number;
  @Expose() @ApiProperty() totalQuantity: number;
  @Expose() @ApiProperty() receivedQuantity: number;
  @Expose() @ApiProperty({ description: 'Expected date passed and not fully received' }) isOverdue: boolean;
  @Expose() @ApiPropertyOptional({ nullable: true }) cancelledAt: Date | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) cancelReason: string | null;

  @Expose()
  @Type(() => PurchaseLineResponseModel)
  @ApiProperty({ type: [PurchaseLineResponseModel], description: 'Empty in lists' })
  lines: PurchaseLineResponseModel[];

  @Expose()
  @Type(() => PurchaseReceiptResponseModel)
  @ApiProperty({ type: [PurchaseReceiptResponseModel], description: 'Empty in lists' })
  receipts: PurchaseReceiptResponseModel[];

  @Expose()
  @Type(() => PurchasePaymentResponseModel)
  @ApiProperty({ type: [PurchasePaymentResponseModel], description: 'Empty in lists' })
  payments: PurchasePaymentResponseModel[];

  @Expose() @ApiProperty() createdAt: Date;
  @Expose() @ApiProperty() updatedAt: Date;
}
