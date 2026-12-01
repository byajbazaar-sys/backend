import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

import { ReelMotionRequestModel } from './reel-motion-request.model';

export class SaveReelMotionRequestModel extends ReelMotionRequestModel {
  @ApiProperty({ maxLength: 60, example: 'Slow diya circle' })
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;
}
