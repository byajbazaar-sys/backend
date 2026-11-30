import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsUUID, Max, Min } from 'class-validator';

export class ReceivePurchaseLineRequestModel {
  @ApiProperty() @IsUUID() lineId: string;
  @ApiProperty({ description: 'Pieces received now' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  quantity: number;
}
