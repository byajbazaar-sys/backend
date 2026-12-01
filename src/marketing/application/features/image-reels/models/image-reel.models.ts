import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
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
import {
  InstagramPostOptionsModel,
  ScheduleMarketingPostItemModel,
} from '../../instagram/models/schedule-marketing-post-request.model';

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
  @ApiProperty({
    enum: ['single', 'slideshow'],
    description: 'single: one Reel per photo; slideshow: one Reel of all photos',
  })
  @IsIn(['single', 'slideshow'])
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
  @Expose() @ApiPropertyOptional({ nullable: true }) sourceIndex: number | null;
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

/** The music added to posts: the track, where it starts, and how long photos stay on screen. */
export class PostMusicRequestModel {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  audioTrackId: string;

  @ApiPropertyOptional({ minimum: 0, maximum: L.audioMaxSeconds, description: 'Where in the track the music starts' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(L.audioMaxSeconds)
  audioStartSeconds?: number;

  @ApiPropertyOptional({
    minimum: L.reelMinSeconds,
    maximum: L.reelMaxSeconds,
    description: 'A one-photo Reel: its length',
  })
  @IsOptional()
  @IsNumber()
  @Min(L.reelMinSeconds)
  @Max(L.reelMaxSeconds)
  reelSeconds?: number;

  @ApiPropertyOptional({
    minimum: L.slideMinSeconds,
    maximum: L.slideMaxSeconds,
    description: 'A slideshow: each photo',
  })
  @IsOptional()
  @IsNumber()
  @Min(L.slideMinSeconds)
  @Max(L.slideMaxSeconds)
  secondsPerPhoto?: number;

  @ApiPropertyOptional({ description: 'Reels: keep their own sound under the music (default true)' })
  @IsOptional()
  @IsBoolean()
  keepOriginalAudio?: boolean;
}

/** One post with music: one photo or Reel, or 2+ photos for a slideshow Reel. */
export class MusicPostRequestModel {
  @ApiProperty({ type: [ScheduleMarketingPostItemModel], minItems: 1, maxItems: L.slideshowMaxPhotos })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(L.slideshowMaxPhotos)
  @ValidateNested({ each: true })
  @Type(() => ScheduleMarketingPostItemModel)
  items: ScheduleMarketingPostItemModel[];

  @ApiProperty({ format: 'date-time' })
  @IsDateString()
  scheduledAt: string;

  @ApiPropertyOptional({ maxLength: 2200, description: 'Defaults to the shared caption' })
  @IsOptional()
  @IsString()
  @MaxLength(2200)
  caption?: string;

  @ApiPropertyOptional({ maxLength: 120, description: 'A slideshow’s name' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string;

  @ApiPropertyOptional({ type: InstagramPostOptionsModel, description: 'Replaces the shared options for this post' })
  @IsOptional()
  @ValidateNested()
  @Type(() => InstagramPostOptionsModel)
  options?: InstagramPostOptionsModel;
}

/** Posts scheduled with music: each becomes a Reel (made by a worker) and goes out at its own time. */
export class ScheduleWithMusicRequestModel {
  @ApiProperty({ type: [MusicPostRequestModel], minItems: 1, maxItems: L.singleMaxPhotos })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(L.singleMaxPhotos)
  @ValidateNested({ each: true })
  @Type(() => MusicPostRequestModel)
  posts: MusicPostRequestModel[];

  @ApiProperty({ type: PostMusicRequestModel })
  @IsObject()
  @ValidateNested()
  @Type(() => PostMusicRequestModel)
  music: PostMusicRequestModel;

  @ApiPropertyOptional({ maxLength: 2200 })
  @IsOptional()
  @IsString()
  @MaxLength(2200)
  caption?: string;

  @ApiPropertyOptional({ type: InstagramPostOptionsModel })
  @IsOptional()
  @ValidateNested()
  @Type(() => InstagramPostOptionsModel)
  options?: InstagramPostOptionsModel;
}
