import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

import { toUpperText } from '../utils';

export class CreateVendorRequestModel {
  @ApiProperty({ example: 'Shree Ganesh Jewellers' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) contactPerson?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) phone?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) alternatePhone?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => (value === '' ? null : value))
  @IsEmail()
  @MaxLength(200)
  email?: string | null;

  @ApiPropertyOptional({ example: '27ABCDE1234F1Z5' })
  @IsOptional()
  @Transform(toUpperText)
  @Matches(/^$|^[0-9A-Z]{15}$/, { message: 'GSTIN must be 15 letters / digits.' })
  gstin?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toUpperText)
  @Matches(/^$|^[A-Z]{5}[0-9]{4}[A-Z]$/, { message: 'PAN must look like ABCDE1234F.' })
  pan?: string | null;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) addressLine?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) city?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) state?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10) pincode?: string | null;

  @ApiPropertyOptional({ type: [String], example: ['gold', 'payal'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) upiId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) bankAccountName?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(34) bankAccountNumber?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toUpperText)
  @Matches(/^$|^[A-Z]{4}0[A-Z0-9]{6}$/, { message: 'IFSC must look like SBIN0001234.' })
  bankIfsc?: string | null;

  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
}
