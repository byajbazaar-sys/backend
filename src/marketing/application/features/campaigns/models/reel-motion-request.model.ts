import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

import { REEL_AMBIENCE_MAX, REEL_CAMERA_MOVES, REEL_MOTION_STRENGTHS } from '../../../shared';

/** A reel camera move chosen by the jeweller (checked again by parseReelMotion: ambience words, no people). */
export class ReelMotionRequestModel {
  @ApiProperty({ enum: REEL_CAMERA_MOVES, description: 'The camera moves; the jewellery always stays still' })
  @IsIn(REEL_CAMERA_MOVES)
  camera: string;

  @ApiPropertyOptional({ enum: REEL_MOTION_STRENGTHS, default: 'normal', description: 'How far the camera travels' })
  @IsOptional()
  @IsIn(REEL_MOTION_STRENGTHS)
  strength?: string;

  @ApiPropertyOptional({ maxLength: REEL_AMBIENCE_MAX, description: 'Gentle movement around the piece (English)' })
  @IsOptional()
  @IsString()
  @MaxLength(REEL_AMBIENCE_MAX)
  ambience?: string | null;
}
