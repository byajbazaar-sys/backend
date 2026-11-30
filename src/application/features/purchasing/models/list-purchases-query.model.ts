import { ApiPropertyOptional } from '@nestjs/swagger';
import { ESortOrder } from '@shared-libs';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import { PURCHASE_SORT_FIELDS } from '../constants';
import { EPurchasePaymentStatus, EPurchaseStatus } from '../enums';
import { toOptionalBoolean } from '../utils';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class ListPurchasesQueryModel {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number = 1;
  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number =
    20;

  @ApiPropertyOptional({ description: 'Purchase number, vendor bill number, vendor name, item description / code' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional() @IsOptional() @IsUUID() vendorId?: string;
  @ApiPropertyOptional({ enum: EPurchaseStatus }) @IsOptional() @IsEnum(EPurchaseStatus) status?: EPurchaseStatus;

  @ApiPropertyOptional({ enum: EPurchasePaymentStatus })
  @IsOptional()
  @IsEnum(EPurchasePaymentStatus)
  paymentStatus?: EPurchasePaymentStatus;

  @ApiPropertyOptional({ description: 'Order date from, YYYY-MM-DD' }) @IsOptional() @Matches(DATE) dateFrom?: string;
  @ApiPropertyOptional({ description: 'Order date to, YYYY-MM-DD' }) @IsOptional() @Matches(DATE) dateTo?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(toOptionalBoolean) @IsBoolean() overdue?: boolean;
  @ApiPropertyOptional() @IsOptional() @Transform(toOptionalBoolean) @IsBoolean() hasBalance?: boolean;

  @ApiPropertyOptional({ enum: PURCHASE_SORT_FIELDS, default: 'orderDate' })
  @IsOptional()
  @IsIn(PURCHASE_SORT_FIELDS)
  sortField?: (typeof PURCHASE_SORT_FIELDS)[number] = 'orderDate';

  @ApiPropertyOptional({ enum: ESortOrder, default: ESortOrder.DESC })
  @IsOptional()
  @IsEnum(ESortOrder)
  sortOrder?: ESortOrder = ESortOrder.DESC;
}
