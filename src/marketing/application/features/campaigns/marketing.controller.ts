import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ThrottlerGuard } from '@nestjs/throttler';
import { EUserType, Identity, IIdentity, RolesGuard, UserAuthGuard } from '@shared-libs';
import { plainToInstance } from 'class-transformer';

import {
  CreateCampaignBatchRequestModel,
  CreateCampaignRequestModel,
  MarketingBrandResponseModel,
  MarketingCampaignResponseModel,
  MarketingCapacityResponseModel,
  RegenerateBrandRequestModel,
  RegenerateSceneRequestModel,
  SavedReelMotionResponseModel,
  SaveReelMotionRequestModel,
} from './models';
import { MarketingCampaignsService, MarketingReelMotionsService } from './service';
import { MARKETING_ADMIN_GROUP } from '../../shared/utils/customer-text';
import { UpdateBrandSettingsRequestModel } from '../branding/models/branded-image-query.model';
/** Admins also get the raw render details (pipeline wording, render account, notebook); customers get neutral text. */
const groupsFor = (identity?: IIdentity): string[] =>
  identity?.userType === EUserType.Admin ? [MARKETING_ADMIN_GROUP] : [];
const out = <T>(cls: new () => T, value: unknown, identity?: IIdentity): T =>
  plainToInstance(cls, value, { excludeExtraneousValues: true, groups: groupsFor(identity) });

@ApiTags('marketing')
@ApiBearerAuth('user')
@UseGuards(ThrottlerGuard, UserAuthGuard, RolesGuard)
@Controller('marketing')
export class MarketingController {
  constructor(
    private readonly campaigns: MarketingCampaignsService,
    private readonly motions: MarketingReelMotionsService,
  ) {}

  @Post('campaigns')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Start a campaign: 5 scene images + 5 videos (5 s each, every clip a reel)' })
  async create(@Identity() identity: IIdentity, @Body() body: CreateCampaignRequestModel) {
    return out(MarketingCampaignResponseModel, await this.campaigns.create(identity.userId, body), identity);
  }

  @Post('campaigns/batch')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Several products at once: one campaign per product, each from its own photos (never mixed)',
  })
  async createMany(@Identity() identity: IIdentity, @Body() body: CreateCampaignBatchRequestModel) {
    return (await this.campaigns.createMany(identity.userId, body)).map((c) =>
      out(MarketingCampaignResponseModel, c, identity),
    );
  }

  @Get('campaigns')
  async list(@Identity() identity: IIdentity) {
    return (await this.campaigns.list(identity.userId)).map((c) => out(MarketingCampaignResponseModel, c, identity));
  }

  @Get('campaigns/:id')
  async get(@Identity() identity: IIdentity, @Param('id', new ParseUUIDPipe()) id: string) {
    return out(MarketingCampaignResponseModel, await this.campaigns.get(identity.userId, id), identity);
  }

  @Delete('campaigns/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Identity() identity: IIdentity, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    await this.campaigns.remove(identity.userId, id);
  }

  @Post('campaigns/:id/scenes/:index/regenerate')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Regenerate a scene image (then its video) or only its video' })
  async regenerateScene(
    @Identity() identity: IIdentity,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('index', ParseIntPipe) index: number,
    @Body() body: RegenerateSceneRequestModel,
  ) {
    return out(
      MarketingCampaignResponseModel,
      await this.campaigns.regenerateScene(identity.userId, id, index, body.target, body.motion),
      identity,
    );
  }

  @Get('motions')
  @ApiOperation({ summary: 'Reel motions the jeweller saved (camera moves that worked well for them)' })
  async motionsList(@Identity() identity: IIdentity) {
    return (await this.motions.list(identity.userId)).map((m) => out(SavedReelMotionResponseModel, m));
  }

  @Post('motions')
  @ApiOperation({ summary: 'Save a reel motion to pick again' })
  async motionSave(@Identity() identity: IIdentity, @Body() body: SaveReelMotionRequestModel) {
    return out(SavedReelMotionResponseModel, await this.motions.save(identity.userId, { ...body }));
  }

  @Put('motions/:id')
  @ApiOperation({ summary: 'Rename or change a saved reel motion' })
  async motionUpdate(
    @Identity() identity: IIdentity,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: SaveReelMotionRequestModel,
  ) {
    return out(SavedReelMotionResponseModel, await this.motions.update(identity.userId, id, { ...body }));
  }

  @Delete('motions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async motionRemove(@Identity() identity: IIdentity, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    await this.motions.remove(identity.userId, id);
  }

  @Get('brand')
  @ApiOperation({ summary: 'Brand kit: logo image + 5 s logo video (reused at the end of every film)' })
  async brand(@Identity() identity: IIdentity) {
    return out(MarketingBrandResponseModel, await this.campaigns.brand(identity.userId));
  }

  @Patch('brand')
  @ApiOperation({ summary: 'Brand kit settings: shop logo on exported photos' })
  async updateBrand(@Identity() identity: IIdentity, @Body() body: UpdateBrandSettingsRequestModel) {
    return out(MarketingBrandResponseModel, await this.campaigns.updateBrandSettings(identity.userId, body));
  }

  @Post('brand/regenerate')
  @HttpCode(HttpStatus.ACCEPTED)
  async regenerateBrand(@Identity() identity: IIdentity, @Body() body: RegenerateBrandRequestModel) {
    return out(MarketingBrandResponseModel, await this.campaigns.regenerateBrand(identity.userId, body.target));
  }

  @Get('capacity')
  async capacity() {
    return out(MarketingCapacityResponseModel, await this.campaigns.capacity());
  }
}
