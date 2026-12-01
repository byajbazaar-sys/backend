import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, ValidateIf, ValidateNested } from 'class-validator';

import { ReelMotionRequestModel } from './reel-motion-request.model';

export class RegenerateSceneRequestModel {
  @ApiProperty({ enum: ['image', 'video'], description: 'image = new image then new video; video = new video only' })
  @IsIn(['image', 'video'])
  target: 'image' | 'video';

  @ApiPropertyOptional({
    type: ReelMotionRequestModel,
    nullable: true,
    description: "This scene's camera move from now on; null = the campaign's; left out = unchanged",
  })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @ValidateNested()
  @Type(() => ReelMotionRequestModel)
  motion?: ReelMotionRequestModel | null;
}
