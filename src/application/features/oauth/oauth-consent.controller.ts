import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { extractRequestToken, Identity, IIdentity, RolesGuard, UserAuthGuard, UsersAuthOptions } from '@shared-libs';
import { Request } from 'express';

import { OAuthConsentApproveRequestModel, OAuthConsentDenyRequestModel, OAuthConsentQueryModel } from './models';
import { IOAuthService, OAUTH_SERVICE } from './service';

/**
 * The consent screen's API (web app: /oauth/consent). Only a real login session may approve a connection — not an
 * API key, and not a checkout-only session — and the person picks the shop and the permissions.
 */
@ApiTags('oauth')
@ApiBearerAuth('user')
@UseGuards(ThrottlerGuard, UserAuthGuard, RolesGuard)
@Controller('oauth/consent')
export class OAuthConsentController {
  constructor(
    private readonly usersAuth: UsersAuthOptions,
    @Inject(OAUTH_SERVICE) private readonly oauth: IOAuthService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'What an app connecting to ByajBazaar asks for (consent screen)' })
  details(@Req() req: Request, @Identity() identity: IIdentity, @Query() query: OAuthConsentQueryModel) {
    this.assertLoginSession(req, identity);
    return this.oauth.consentDetails(query.request);
  }

  @Post('approve')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Allow the app: returns where to send the browser (with the authorization code)' })
  async approve(@Req() req: Request, @Identity() identity: IIdentity, @Body() body: OAuthConsentApproveRequestModel) {
    this.assertLoginSession(req, identity);
    const actorUserId = identity.actorUserId ?? identity.userId;
    return { redirectUrl: await this.oauth.approve(actorUserId, body.request, body.shopId, body.scopes) };
  }

  @Post('deny')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refuse the app: returns where to send the browser' })
  async deny(@Req() req: Request, @Identity() identity: IIdentity, @Body() body: OAuthConsentDenyRequestModel) {
    this.assertLoginSession(req, identity);
    return { redirectUrl: await this.oauth.deny(body.request) };
  }

  private assertLoginSession(req: Request, identity: IIdentity): void {
    const token = extractRequestToken(req, this.usersAuth.queryParamName);
    if (!token?.startsWith('eyJ') || identity.scope === 'payment') {
      throw new ForbiddenException({
        code: 'OAUTH_LOGIN_REQUIRED',
        message: 'Sign in to ByajBazaar to connect an app.',
      });
    }
  }
}
