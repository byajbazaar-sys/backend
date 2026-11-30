import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';

import { VendorBalanceResponseModel } from './vendor-balance-response.model';

export class VendorResponseModel {
  @Expose() @ApiProperty() id: string;
  @Expose() @ApiProperty() name: string;
  @Expose() @ApiPropertyOptional({ nullable: true }) contactPerson: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) phone: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) alternatePhone: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) email: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) gstin: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) pan: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) addressLine: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) city: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) state: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) pincode: string | null;
  @Expose() @ApiProperty({ type: [String] }) tags: string[];
  @Expose() @ApiPropertyOptional({ nullable: true }) notes: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) upiId: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) bankAccountName: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) bankAccountNumber: string | null;
  @Expose() @ApiPropertyOptional({ nullable: true }) bankIfsc: string | null;
  @Expose() @ApiProperty() isActive: boolean;
  @Expose() @ApiProperty() catalogueCount: number;

  @Expose()
  @Type(() => VendorBalanceResponseModel)
  @ApiProperty({ type: VendorBalanceResponseModel })
  balance: VendorBalanceResponseModel;

  @Expose() @ApiProperty() createdAt: Date;
  @Expose() @ApiProperty() updatedAt: Date;
}
