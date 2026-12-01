import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { IMAGE_REEL_LIMITS, IMAGE_REEL_MODES, KaggleJobStatusResponseModel } from '../../../shared';
import { CustomerErrorText } from '../../../shared/utils/customer-text';

const L = IMAGE_REEL_LIMITS;

/** A finished marketing photo: a campaign scene image or a photoshoot photo. */
export class ImageReelPhotoRequestModel {
  @ApiProperty({ enum: ['campaign', 'photoshoot'] })
  @IsIn(['campaign', 'photoshoot'])
  sourceType: 'campaign' | 'photoshoot';

  @ApiProperty()
  @IsUUID()
  sourceId: string;

  @ApiProperty({ minimum: 0, maximum: 4 })
  @IsInt()
  @Min(0)
  @Max(4)
  sourceIndex: number;
}

export class CreateImageReelsRequestModel {
  @ApiProperty({ enum: IMAGE_REEL_MODES, description: 'single: one Reel per photo; slideshow: one Reel of all photos' })
  @IsIn(IMAGE_REEL_MODES)
  mode: 'single' | 'slideshow';

  @ApiProperty({ type: [ImageReelPhotoRequestModel], minItems: 1, maxItems: L.slideshowMaxPhotos })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(L.slideshowMaxPhotos)
  @ValidateNested({ each: true })
  @Type(() => ImageReelPhotoRequestModel)
  photos: ImageReelPhotoRequestModel[];

  @ApiProperty({ description: 'A READY audio track of the user' })
  @IsUUID()
  audioTrackId: string;

  @ApiPropertyOptional({ minimum: 0, description: 'Where in the track the audio starts (s)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(L.audioMaxSeconds)
  audioStartSeconds?: number;

  @ApiPropertyOptional({ minimum: L.reelMinSeconds, maximum: L.reelMaxSeconds, description: 'single: Reel length' })
  @IsOptional()
  @IsNumber()
  @Min(L.reelMinSeconds)
  @Max(L.reelMaxSeconds)
  durationSeconds?: number;

  @ApiPropertyOptional({
    minimum: L.slideMinSeconds,
    maximum: L.slideMaxSeconds,
    description: 'slideshow: each photo on screen',
  })
  @IsOptional()
  @IsNumber()
  @Min(L.slideMinSeconds)
  @Max(L.slideMaxSeconds)
  secondsPerPhoto?: number;

  @ApiPropertyOptional({ maxLength: 120, description: 'slideshow: its name' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string;
}

export class ImageReelPhotoResponseModel {
  @Expose() @ApiProperty() sourceType: string;
  @Expose() @ApiProperty() sourceId: string;
  @Expose() @ApiProperty() sourceIndex: number;
  @Expose() @ApiProperty() title: string;
  @Expose() @ApiPropertyOptional() imageUrl?: string;
}

export class ImageReelResponseModel {
  @Expose() @ApiProperty() id: string;
  @Expose() @ApiProperty() batchId: string;
  @Expose() @ApiProperty({ enum: IMAGE_REEL_MODES }) mode: string;
  @Expose() @ApiProperty() title: string;
  @Expose()
  @Type(() => ImageReelPhotoResponseModel)
  @ApiProperty({ type: [ImageReelPhotoResponseModel] })
  photos: ImageReelPhotoResponseModel[];
  @Expose() @ApiPropertyOptional() audioTrackId?: string | null;
  @Expose() @ApiProperty() audioName: string;
  @Expose() @ApiProperty() audioStartSeconds: number;
  @Expose() @ApiProperty() secondsPerPhoto: number;
  @Expose() @ApiProperty() durationSeconds: number;
  @Expose() @ApiProperty({ enum: ['WAITING', 'RENDERING', 'READY', 'FAILED'] }) status: string;
  @Expose() @ApiProperty() progress: number;
  @Expose() @CustomerErrorText() @ApiPropertyOptional() error?: string | null;
  @Expose() @ApiPropertyOptional({ description: 'The MP4 (signed), once ready' }) videoUrl?: string;
  @Expose() @ApiPropertyOptional() thumbnailUrl?: string;
  @Expose() @ApiPropertyOptional() createdAt?: Date;
  @Expose()
  @Type(() => KaggleJobStatusResponseModel)
  @ApiPropertyOptional({ type: KaggleJobStatusResponseModel, description: 'The render it is in, while being made' })
  job?: KaggleJobStatusResponseModel | null;
}
