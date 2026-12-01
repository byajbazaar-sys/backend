import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';

import { MarketingSceneResponseModel } from './marketing-scene-response.model';
import { ReelMotionResponseModel } from './reel-motion-response.model';
import { KaggleJobStatusResponseModel } from '../../../shared';
import { CustomerErrorText, CustomerStageText } from '../../../shared/utils/customer-text';

export class MarketingCampaignResponseModel {
  @Expose() @ApiProperty() id: string;
  @Expose() @ApiProperty() title: string;
  @Expose() @ApiProperty() sourceType: string;
  @Expose() @ApiPropertyOptional() inventoryItemId?: string;
  @Expose() @ApiProperty() style: string;
  @Expose() @ApiProperty() quality: string;
  @Expose() @ApiProperty({ enum: ['exact', 'ai'] }) imageMode: string;
  @Expose() @ApiProperty({ enum: ['detailed', 'fast'] }) videoEngine: string;
  @Expose()
  @Type(() => ReelMotionResponseModel)
  @ApiPropertyOptional({ type: ReelMotionResponseModel, nullable: true, description: 'null = the default motion' })
  motion?: ReelMotionResponseModel | null;
  @Expose() @ApiProperty() status: string;
  @Expose() @ApiProperty() progress: number;
  @Expose() @CustomerStageText() @ApiPropertyOptional() stageMessage?: string;
  @Expose() @CustomerErrorText() @ApiPropertyOptional() error?: string;
  @Expose() @ApiPropertyOptional() sourceImageUrl?: string;
  @Expose()
  @ApiPropertyOptional({ type: [String], description: "The product's other photos (references), in order" })
  referenceImageUrls?: string[];
  @Expose() @ApiPropertyOptional() coverImageUrl?: string;
  @Expose() @ApiPropertyOptional() coverSceneIndex?: number;
  @Expose()
  @ApiPropertyOptional({
    description: 'Merged film of campaigns made before every clip became a reel (new campaigns have none)',
  })
  mergedVideoUrl?: string;
  @Expose()
  @Type(() => MarketingSceneResponseModel)
  @ApiPropertyOptional({ type: [MarketingSceneResponseModel] })
  scenes?: MarketingSceneResponseModel[];
  @Expose()
  @Type(() => KaggleJobStatusResponseModel)
  @ApiPropertyOptional({ type: KaggleJobStatusResponseModel, description: 'Latest image generation run' })
  imageJob?: KaggleJobStatusResponseModel;
  @Expose()
  @Type(() => KaggleJobStatusResponseModel)
  @ApiPropertyOptional({ type: KaggleJobStatusResponseModel, description: 'Latest video generation run' })
  videoJob?: KaggleJobStatusResponseModel;
  @Expose() @Type(() => Date) @ApiProperty() createdAt: Date;
  @Expose() @Type(() => Date) @ApiProperty() updatedAt: Date;
  @Expose() @Type(() => Date) @ApiPropertyOptional() completedAt?: Date;
}
