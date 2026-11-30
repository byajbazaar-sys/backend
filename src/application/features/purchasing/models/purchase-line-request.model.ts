import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

import { EVendorRateBasis } from '../enums';

/**
 * One line of a purchase: from the vendor's catalogue (name, code, rate and link copied from it; rate / making may
 * be changed for this purchase), or a one-off line with its own description and rate.
 */
export class PurchaseLineRequestModel {
  @ApiPropertyOptional() @IsOptional() @IsUUID() catalogueEntryId?: string | null;

  @ApiPropertyOptional({ description: 'Required without a catalogue entry' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  description?: string | null;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) vendorCode?: string | null;
  @ApiPropertyOptional({ enum: EVendorRateBasis }) @IsOptional() @IsEnum(EVendorRateBasis) rateBasis?: EVendorRateBasis;

  @ApiPropertyOptional({ description: 'Defaults to the catalogue rate' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100_000_000)
  rate?: number;

  @ApiProperty({ description: 'Pieces ordered' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  quantity: number;

  @ApiPropertyOptional({ description: 'Total weight in grams (needed when priced per gram)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(10_000_000)
  weightGrams?: number | null;

  @ApiPropertyOptional({
    description: "Total making charges of the line (defaults from the catalogue's per-unit making)",
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100_000_000)
  makingCharges?: number;
}
