import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { Equals, IsBoolean, IsIn, IsInt, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

import { AUDIO_TRACK_FORMATS, AUDIO_TRACK_MIME_TYPES, IMAGE_REEL_LIMITS } from '../../../shared';

/** Starts an audio upload: the file itself goes straight to storage (signed URL in the answer). */
export class CreateAudioUploadRequestModel {
  @ApiProperty({ maxLength: 255, example: 'shop-jingle.mp3' })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  fileName: string;

  @ApiProperty({ enum: AUDIO_TRACK_MIME_TYPES })
  @IsIn(AUDIO_TRACK_MIME_TYPES)
  mimeType: string;

  @ApiProperty({ maximum: IMAGE_REEL_LIMITS.audioMaxBytes })
  @IsInt()
  @Min(1)
  @Max(IMAGE_REEL_LIMITS.audioMaxBytes)
  bytes: number;

  @ApiProperty({
    description:
      'The user confirms they have the rights to use this audio (their own or licensed to them; not Instagram music)',
  })
  @IsBoolean()
  @Equals(true, { message: 'Confirm that you have the rights to use this audio.' })
  rightsConfirmed: boolean;
}

/** Small files only, when the browser cannot upload to storage directly. */
export class UploadAudioContentRequestModel {
  @ApiProperty({ description: 'The audio file, base64 (a data: URL prefix is fine); at most 4 MB' })
  @IsString()
  @MaxLength(5_600_000)
  base64: string;
}

export class AudioTrackResponseModel {
  @Expose() @ApiProperty() id: string;
  @Expose() @ApiProperty() name: string;
  @Expose() @ApiPropertyOptional({ enum: AUDIO_TRACK_FORMATS }) format?: string | null;
  @Expose() @ApiPropertyOptional() bytes?: number | null;
  @Expose() @ApiPropertyOptional() durationSeconds?: number | null;
  @Expose() @ApiProperty({ enum: ['UPLOADING', 'READY'] }) status: string;
  @Expose() @ApiPropertyOptional({ description: 'Signed URL to play it' }) url?: string;
  @Expose() @ApiPropertyOptional() createdAt?: Date;
  @Expose() @ApiPropertyOptional() lastUsedAt?: Date | null;
}

export class AudioUploadResponseModel {
  @Expose()
  @Type(() => AudioTrackResponseModel)
  @ApiProperty({ type: AudioTrackResponseModel })
  track: AudioTrackResponseModel;
  @Expose() @ApiProperty({ description: 'PUT the file here (valid 7 days), then confirm' }) uploadUrl: string;
  @Expose()
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' }, description: 'Send exactly these headers' })
  uploadHeaders: Record<string, string>;
  @Expose() @ApiProperty({ description: 'Largest file the API fallback (PUT …/content) takes' }) inlineMaxBytes: number;
}
