import { ApiPropertyOptional } from '@nestjs/swagger';
import { ESortOrder } from '@shared-libs';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

import { VENDOR_SORT_FIELDS } from '../constants';
import { toOptionalBoolean } from '../utils';

export class ListVendorsQueryModel {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number = 1;
  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number =
    20;

  @ApiPropertyOptional({ description: 'Name, contact, phone, GSTIN, city, or a catalogue item name / code' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional() @IsOptional() @Transform(toOptionalBoolean) @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) tag?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) city?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(toOptionalBoolean) @IsBoolean() hasOutstanding?: boolean;

  @ApiPropertyOptional({ enum: VENDOR_SORT_FIELDS, default: 'name' })
  @IsOptional()
  @IsIn(VENDOR_SORT_FIELDS)
  sortField?: (typeof VENDOR_SORT_FIELDS)[number] = 'name';

  @ApiPropertyOptional({ enum: ESortOrder, default: ESortOrder.ASC })
  @IsOptional()
  @IsEnum(ESortOrder)
  sortOrder?: ESortOrder = ESortOrder.ASC;
}
