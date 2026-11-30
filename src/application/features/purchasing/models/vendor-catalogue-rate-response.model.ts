import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';

import { EVendorRateBasis } from '../enums';

export class VendorCatalogueRateResponseModel {
  @Expose() @ApiProperty() id: string;
  @Expose() @ApiProperty({ enum: EVendorRateBasis }) rateBasis: EVendorRateBasis;
  @Expose() @ApiProperty() rate: number;
  @Expose() @ApiProperty() makingCharges: number;
  @Expose() @ApiPropertyOptional({ nullable: true }) note: string | null;
  @Expose() @ApiProperty() createdAt: Date;
}
