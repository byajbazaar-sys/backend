import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'];
const SHA256 = /^[a-f0-9]{64}$/i;

export class NewBillDocumentModel {
  @ApiProperty() @IsString() @MaxLength(255) fileName: string;
  @ApiProperty({ enum: FILE_TYPES }) @IsIn(FILE_TYPES) contentType: string;
  @ApiProperty({ maximum: 26214400 }) @IsInt() @Min(1) @Max(26214400) sizeBytes: number;
  @ApiProperty({ pattern: SHA256.source }) @Matches(SHA256) sha256: string;
}

export class CreateBillCheckModel {
  @ApiProperty() @IsUUID() vendorId: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID() purchaseId: string | null;
  @ApiProperty({ type: [NewBillDocumentModel], minItems: 1, maxItems: 10 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => NewBillDocumentModel)
  documents: NewBillDocumentModel[];
}

export class BillCheckDocumentsModel {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsUUID('4', { each: true })
  documentIds: string[];
  @ApiProperty() @IsBoolean() startExtraction: boolean;
}

export class BillCheckDocumentIdsModel {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsUUID('4', { each: true })
  documentIds: string[];
}

export class BillCheckReviewModel {
  @ApiProperty({ type: Object }) @IsObject() review: Record<string, unknown>;
  @ApiProperty() @IsInt() @Min(1) revision: number;
}

export class RestartBillReviewModel {
  @ApiProperty({ nullable: true }) @IsOptional() @IsUUID() extractionId: string | null;
}

export class ReopenBillCheckModel {
  @ApiProperty({ maxLength: 1000 }) @IsString() @MaxLength(1000) reason: string;
}

export class UpdateBillCheckDetailsModel {
  @ApiPropertyOptional() @IsOptional() @IsUUID() vendorId?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID() purchaseId?: string | null;
}

export class ListBillChecksModel {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) search?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() vendorId?: string;
  @ApiPropertyOptional({ enum: ['uploaded', 'extracting', 'needs_review', 'verified', 'failed'] })
  @IsOptional()
  @IsIn(['uploaded', 'extracting', 'needs_review', 'verified', 'failed'])
  status?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['true', 'false']) hasDiscrepancy?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) dateFrom?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) dateTo?: string;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
}

export class BillCheckReportQueryModel {
  @ApiPropertyOptional() @IsOptional() @IsUUID() vendorId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) dateFrom?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) dateTo?: string;
}

export class DuplicateBillChecksModel {
  @ApiProperty({ type: [String], maxItems: 10 })
  @IsArray()
  @ArrayMaxSize(10)
  @Matches(SHA256, { each: true })
  sha256: string[];
}
