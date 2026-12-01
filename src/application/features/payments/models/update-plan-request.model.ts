import { ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { IsBoolean, IsNumber, IsOptional, IsString, Min } from 'class-validator';

export class UpdatePlanRequestModel {
  @Expose()
  @ApiPropertyOptional({ example: 'Professional' })
  @IsOptional()
  @IsString()
  name?: string;

  @Expose()
  @ApiPropertyOptional({
    example: 4999,
    description:
      'New price. Saved as a new plan for new checkouts; this plan is switched off, and current subscribers keep their price.',
  })
  @IsOptional()
  @IsNumber()
  @Min(1)
  price?: number;

  @Expose()
  @ApiPropertyOptional({
    example: 15999,
    nullable: true,
    description: 'Crossed-out "was" price shown next to the price on the website and apps. null removes it.',
  })
  @IsOptional()
  @IsNumber()
  @Min(1)
  listPrice?: number | null;

  @Expose()
  @ApiPropertyOptional({ example: 'INR' })
  @IsOptional()
  @IsString()
  currency?: string;

  @Expose()
  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
