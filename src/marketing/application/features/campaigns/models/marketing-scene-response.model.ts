import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';

import { ReelMotionResponseModel } from './reel-motion-response.model';
import { CustomerErrorText } from '../../../shared/utils/customer-text';
export class MarketingSceneResponseModel {
  @Expose() @ApiProperty() id: string;
  @Expose() @ApiProperty() index: number;
  @Expose() @ApiProperty() imagePrompt: string;
  @Expose() @ApiProperty() motionPrompt: string;
  @Expose()
  @Type(() => ReelMotionResponseModel)
  @ApiPropertyOptional({ type: ReelMotionResponseModel, nullable: true, description: "This scene's own camera move" })
  motion?: ReelMotionResponseModel | null;
  @Expose() @ApiProperty() imageStatus: string;
  @Expose() @ApiProperty() videoStatus: string;
  @Expose() @ApiPropertyOptional() imageUrl?: string;
  @Expose() @ApiPropertyOptional() videoUrl?: string;
  @Expose() @CustomerErrorText() @ApiPropertyOptional() error?: string;
}
