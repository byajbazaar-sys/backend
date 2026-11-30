import { ApiPropertyOptional } from '@nestjs/swagger';
import { ESortOrder } from '@shared-libs';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

import { CATALOGUE_SORT_FIELDS } from '../constants';
import { EVendorRateBasis } from '../enums';
import { toOptionalBoolean } from '../utils';

export class ListVendorCatalogueQueryModel {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number = 1;
  @ApiPropertyOptional({ default: 50 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number =
    50;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) search?: string;

  @ApiPropertyOptional({ enum: ['linked', 'standalone'] })
  @IsOptional()
  @IsIn(['linked', 'standalone'])
  link?: 'linked' | 'standalone';

  @ApiPropertyOptional() @IsOptional() @Transform(toOptionalBoolean) @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) metalType?: string;
  @ApiPropertyOptional({ enum: EVendorRateBasis }) @IsOptional() @IsEnum(EVendorRateBasis) rateBasis?: EVendorRateBasis;

  @ApiPropertyOptional({ enum: CATALOGUE_SORT_FIELDS, default: 'name' })
  @IsOptional()
  @IsIn(CATALOGUE_SORT_FIELDS)
  sortField?: (typeof CATALOGUE_SORT_FIELDS)[number] = 'name';

  @ApiPropertyOptional({ enum: ESortOrder, default: ESortOrder.ASC })
  @IsOptional()
  @IsEnum(ESortOrder)
  sortOrder?: ESortOrder = ESortOrder.ASC;
}
