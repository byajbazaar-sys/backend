import { ApiProperty } from '@nestjs/swagger';
import { Expose } from 'class-transformer';

export class PurchasingPagedMetaResponseModel {
  @Expose() @ApiProperty() page: number;
  @Expose() @ApiProperty() limit: number;
  @Expose() @ApiProperty() totalItems: number;
  @Expose() @ApiProperty() totalPages: number;
}
