import { ApiProperty } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';

export class PublicPlanPriceModel {
  @Expose()
  @ApiProperty({ example: 4999 })
  price!: number;

  @Expose()
  @ApiProperty({ nullable: true, example: 15999, description: 'Crossed-out list price; null when none' })
  listPrice!: number | null;

  @Expose()
  @ApiProperty({ example: 'INR' })
  currency!: string;
}

/** Current plan prices for the public website and apps (no sign-in). Changes as soon as an admin edits a plan. */
export class PublicPricingResponseModel {
  @Expose()
  @ApiProperty({ example: 7 })
  trialDays!: number;

  @Expose()
  @Type(() => PublicPlanPriceModel)
  @ApiProperty({ type: PublicPlanPriceModel, nullable: true })
  monthly!: PublicPlanPriceModel | null;

  @Expose()
  @Type(() => PublicPlanPriceModel)
  @ApiProperty({ type: PublicPlanPriceModel, nullable: true })
  yearly!: PublicPlanPriceModel | null;
}
