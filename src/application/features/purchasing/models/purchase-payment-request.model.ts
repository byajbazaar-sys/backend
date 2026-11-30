import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsEnum, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

import { EPurchasePaymentMethod } from '../enums';

export class PurchasePaymentRequestModel {
  @ApiProperty({ example: 5000 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1_000_000_000)
  amount: number;

  @ApiPropertyOptional({ description: 'When it was paid (default now)' }) @IsOptional() @IsDateString() paidAt?: string;

  @ApiPropertyOptional({ enum: EPurchasePaymentMethod, default: EPurchasePaymentMethod.Cash })
  @IsOptional()
  @IsEnum(EPurchasePaymentMethod)
  method?: EPurchasePaymentMethod;

  @ApiPropertyOptional({ description: 'UTR / cheque number' }) @IsOptional() @IsString() @MaxLength(100) reference?:
    | string
    | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string | null;
}
