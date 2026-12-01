import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';

import { REEL_CAMERA_MOVES, REEL_MOTION_STRENGTHS } from '../../../shared';

export class ReelMotionResponseModel {
  @Expose() @ApiProperty({ enum: REEL_CAMERA_MOVES }) camera: string;
  @Expose() @ApiProperty({ enum: REEL_MOTION_STRENGTHS }) strength: string;
  @Expose() @ApiPropertyOptional() ambience?: string | null;
}

export class SavedReelMotionResponseModel extends ReelMotionResponseModel {
  @Expose() @ApiProperty() id: string;
  @Expose() @ApiProperty() name: string;
  @Expose() @ApiPropertyOptional() createdAt?: Date;
}
