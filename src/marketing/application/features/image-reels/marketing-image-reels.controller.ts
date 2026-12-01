import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ThrottlerGuard } from '@nestjs/throttler';
import { EUserType, Identity, IIdentity, RolesGuard, UserAuthGuard } from '@shared-libs';
import { ClassConstructor, plainToInstance } from 'class-transformer';

import {
  AudioTrackResponseModel,
  AudioUploadResponseModel,
  CreateAudioUploadRequestModel,
  CreateImageReelsRequestModel,
  ImageReelResponseModel,
  UploadAudioContentRequestModel,
  ScheduleWithMusicRequestModel,
} from './models';
import { MarketingImageReelsService } from './service';
import { MARKETING_ADMIN_GROUP } from '../../shared/utils/customer-text';
import { MarketingScheduledPostResponseModel } from '../instagram/models/marketing-scheduled-post-response.model';

/** Admins also get the raw render details; customers get neutral text. */
function out<T>(type: ClassConstructor<T>, value: unknown, identity: IIdentity): T {
  return plainToInstance(type, value, {
    excludeExtraneousValues: true,
    groups: identity.userType === EUserType.Admin ? [MARKETING_ADMIN_GROUP] : [],
  });
}

/**
 * Audio tracks for Reels made from photos. Upload: POST (signed URL) → PUT the file to that URL → POST …/confirm (the
 * file is checked). PUT …/content is the small-file fallback through the API.
 */
@ApiTags('marketing')
@ApiBearerAuth('user')
@UseGuards(ThrottlerGuard, UserAuthGuard, RolesGuard)
@Controller('marketing/audio-tracks')
export class MarketingAudioTracksController {
  constructor(private readonly reels: MarketingImageReelsService) {}

  @Post()
  @ApiOperation({ summary: 'Start an audio upload (the user confirms their rights to it); returns a signed PUT URL' })
  async create(@Identity() identity: IIdentity, @Body() body: CreateAudioUploadRequestModel) {
    return out(AudioUploadResponseModel, await this.reels.createAudioUpload(identity.userId, body), identity);
  }

  @Put(':id/content')
  @ApiOperation({ summary: 'Upload a small audio file through the API (when the direct upload is blocked)' })
  async content(
    @Identity() identity: IIdentity,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: UploadAudioContentRequestModel,
  ) {
    return out(AudioTrackResponseModel, await this.reels.uploadAudioInline(identity.userId, id, body.base64), identity);
  }

  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'The upload finished: check its format, size and length' })
  async confirm(@Identity() identity: IIdentity, @Param('id', new ParseUUIDPipe()) id: string) {
    return out(AudioTrackResponseModel, await this.reels.confirmAudio(identity.userId, id), identity);
  }

  @Get()
  async list(@Identity() identity: IIdentity) {
    return out(AudioTrackResponseModel, await this.reels.listAudio(identity.userId), identity);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Identity() identity: IIdentity, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    await this.reels.deleteAudio(identity.userId, id);
  }
}

/** Reels made from finished marketing photos + an uploaded audio track (one per photo, or one slideshow). */
@ApiTags('marketing')
@ApiBearerAuth('user')
@UseGuards(ThrottlerGuard, UserAuthGuard, RolesGuard)
@Controller('marketing/image-reels')
export class MarketingImageReelsController {
  constructor(private readonly reels: MarketingImageReelsService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Make Reels from photos + audio (made by a worker; follow their status)' })
  async create(@Identity() identity: IIdentity, @Body() body: CreateImageReelsRequestModel) {
    return out(ImageReelResponseModel, await this.reels.create(identity.userId, body), identity);
  }

  @Get()
  async list(@Identity() identity: IIdentity) {
    return out(ImageReelResponseModel, await this.reels.list(identity.userId), identity);
  }

  @Get(':id')
  async get(@Identity() identity: IIdentity, @Param('id', new ParseUUIDPipe()) id: string) {
    return out(ImageReelResponseModel, await this.reels.get(identity.userId, id), identity);
  }

  @Post(':id/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  async retry(@Identity() identity: IIdentity, @Param('id', new ParseUUIDPipe()) id: string) {
    return out(ImageReelResponseModel, await this.reels.retry(identity.userId, id), identity);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Identity() identity: IIdentity, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    await this.reels.remove(identity.userId, id);
  }
}

/**
 * The schedule dialog's "Add music": photos become Reels (one each, or a slideshow) and Reels get the track added, all
 * made by a worker; the posts are scheduled at once and each waits for its Reel if it is not made by its time.
 */
@ApiTags('marketing')
@ApiBearerAuth('user')
@UseGuards(ThrottlerGuard, UserAuthGuard, RolesGuard)
@Controller('marketing/instagram/posts')
export class MarketingMusicPostsController {
  constructor(private readonly reels: MarketingImageReelsService) {}

  @Post('with-music')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Schedule posts with an uploaded audio track (each becomes a Reel)' })
  async schedule(
    @Identity() identity: IIdentity,
    @Body() body: ScheduleWithMusicRequestModel,
  ): Promise<MarketingScheduledPostResponseModel[]> {
    return plainToInstance(
      MarketingScheduledPostResponseModel,
      await this.reels.scheduleWithMusic(identity.userId, body),
      {
        excludeExtraneousValues: true,
      },
    );
  }
}
