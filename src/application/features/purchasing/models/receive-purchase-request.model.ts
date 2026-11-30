import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

import { PURCHASING_LIMITS } from '../constants';
import { ReceivePurchaseLineRequestModel } from './receive-purchase-line-request.model';

/** One delivery: the pieces received per line, or everything still pending (`receiveAll`). */
export class ReceivePurchaseRequestModel {
  @ApiPropertyOptional({ type: [ReceivePurchaseLineRequestModel] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PURCHASING_LIMITS.purchaseLines)
  @ValidateNested({ each: true })
  @Type(() => ReceivePurchaseLineRequestModel)
  lines?: ReceivePurchaseLineRequestModel[];

  @ApiPropertyOptional() @IsOptional() @IsBoolean() receiveAll?: boolean;
  @ApiPropertyOptional({ description: 'Default now' }) @IsOptional() @IsDateString() receivedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string | null;
}
