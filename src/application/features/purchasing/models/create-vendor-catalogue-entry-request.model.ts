import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import { EVendorRateBasis } from '../enums';

export class CreateVendorCatalogueEntryRequestModel {
  @ApiProperty({ example: 'Silver payal (heavy)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name: string;

  @ApiPropertyOptional({ description: "The vendor's design / item code" })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  vendorCode?: string | null;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string | null;
  @ApiPropertyOptional({ example: 'SILVER' }) @IsOptional() @IsString() @MaxLength(30) metalType?: string | null;
  @ApiPropertyOptional({ example: '92.5' }) @IsOptional() @IsString() @MaxLength(30) purity?: string | null;

  @ApiPropertyOptional({ enum: EVendorRateBasis, default: EVendorRateBasis.Piece })
  @IsOptional()
  @IsEnum(EVendorRateBasis)
  rateBasis?: EVendorRateBasis;

  @ApiProperty({ description: 'Rate per piece or per gram (see rateBasis)' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100_000_000)
  rate: number;

  @ApiPropertyOptional({ description: 'Making charges per piece or per gram', default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100_000_000)
  makingCharges?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(1_000_000)
  approxWeightGrams?: number | null;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) minOrderQuantity?:
    | number
    | null;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(365) leadTimeDays?: number | null;

  @ApiPropertyOptional({ description: 'Stock item to add received pieces to; null = standalone entry' })
  @IsOptional()
  @IsUUID()
  inventoryItemId?: string | null;

  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;

  @ApiPropertyOptional({ description: 'Note kept with the rate in the rate history' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  rateNote?: string | null;
}
