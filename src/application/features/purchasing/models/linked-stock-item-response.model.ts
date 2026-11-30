import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';

export class LinkedStockItemResponseModel {
  @Expose() @ApiProperty() id: string;
  @Expose() @ApiPropertyOptional({ nullable: true }) sku: string | null;
  @Expose() @ApiProperty() itemName: string;
  @Expose() @ApiProperty() stockQuantity: number;
  @Expose() @ApiPropertyOptional({ nullable: true }) status: string | null;
}
