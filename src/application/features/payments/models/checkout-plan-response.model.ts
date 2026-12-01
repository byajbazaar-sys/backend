import { ApiProperty } from '@nestjs/swagger';
import { Expose } from 'class-transformer';

export class CheckoutPlanResponseModel {
  @Expose()
  @ApiProperty()
  id!: string;

  @Expose()
  @ApiProperty({ example: 'Monthly' })
  name!: string;

  @Expose()
  @ApiProperty({ example: 499 })
  price!: number;

  @Expose()
  @ApiProperty({ nullable: true, example: 1499, description: 'Crossed-out list price; null when none' })
  listPrice!: number | null;

  @Expose()
  @ApiProperty({ example: 'INR' })
  currency!: string;

  @Expose()
  @ApiProperty({ example: 'monthly', enum: ['monthly', 'yearly'] })
  interval!: string;

  @Expose()
  @ApiProperty({ example: 1 })
  intervalCount!: number;
}
