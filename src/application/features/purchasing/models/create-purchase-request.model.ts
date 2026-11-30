import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { PURCHASING_LIMITS } from '../constants';
import { PurchaseLineRequestModel } from './purchase-line-request.model';
import { PurchasePaymentRequestModel } from './purchase-payment-request.model';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class CreatePurchaseRequestModel {
  @ApiProperty() @IsUUID() vendorId: string;

  @ApiPropertyOptional({ description: 'YYYY-MM-DD (default today)' })
  @IsOptional()
  @Matches(DATE, { message: 'orderDate must be YYYY-MM-DD.' })
  orderDate?: string;

  @ApiPropertyOptional({ description: 'Expected delivery, YYYY-MM-DD' })
  @IsOptional()
  @Matches(DATE, { message: 'expectedDate must be YYYY-MM-DD.' })
  expectedDate?: string | null;

  @ApiPropertyOptional({ description: "The vendor's bill / invoice number" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  vendorReference?: string | null;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000_000)
  discountAmount?: number;

  @ApiPropertyOptional({ default: 0, description: 'GST and other taxes' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000_000)
  taxAmount?: number;

  @ApiPropertyOptional({ default: 0, description: 'Freight, hallmarking …' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000_000)
  otherCharges?: number;

  @ApiProperty({ type: [PurchaseLineRequestModel] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PURCHASING_LIMITS.purchaseLines)
  @ValidateNested({ each: true })
  @Type(() => PurchaseLineRequestModel)
  lines: PurchaseLineRequestModel[];

  @ApiPropertyOptional({ description: 'Everything was delivered with the purchase (adds linked stock now)' })
  @IsOptional()
  @IsBoolean()
  receiveAll?: boolean;

  @ApiPropertyOptional({ type: PurchasePaymentRequestModel, description: 'A payment made with the purchase' })
  @IsOptional()
  @ValidateNested()
  @Type(() => PurchasePaymentRequestModel)
  payment?: PurchasePaymentRequestModel;
}
