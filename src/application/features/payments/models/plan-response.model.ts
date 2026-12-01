import { ApiProperty } from '@nestjs/swagger';
import { Expose } from 'class-transformer';

export class PlanResponseModel {
  @Expose()
  @ApiProperty()
  id!: string;

  @Expose()
  @ApiProperty()
  name!: string;

  @Expose()
  @ApiProperty()
  price!: number;

  @Expose()
  @ApiProperty({ nullable: true, example: 15999, description: 'Crossed-out list price; null when none' })
  listPrice!: number | null;

  @Expose()
  @ApiProperty()
  currency!: string;

  @Expose()
  @ApiProperty()
  interval!: string;

  @Expose()
  @ApiProperty()
  intervalCount!: number;

  @Expose()
  @ApiProperty()
  providerPlanId!: string;

  @Expose()
  @ApiProperty()
  active!: boolean;

  @Expose()
  @ApiProperty()
  createdAt!: Date;

  @Expose()
  @ApiProperty()
  updatedAt!: Date;
}
