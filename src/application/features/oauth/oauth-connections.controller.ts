import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ThrottlerGuard } from '@nestjs/throttler';
import { Identity, IIdentity, RolesGuard, UserAuthGuard } from '@shared-libs';
import { Request } from 'express';

import { OAuthServerOptions } from './options';
import { IOAuthService, OAUTH_SERVICE } from './service';

/** "ChatGPT & connected apps": the MCP server address to add in ChatGPT, and the person's connections. */
@ApiTags('oauth')
@ApiBearerAuth('user')
@UseGuards(ThrottlerGuard, UserAuthGuard, RolesGuard)
@Controller('oauth/connections')
export class OAuthConnectionsController {
  constructor(
    private readonly options: OAuthServerOptions,
    @Inject(OAUTH_SERVICE) private readonly oauth: IOAuthService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Your connected apps (all shops) and the MCP server URL to add in ChatGPT' })
  async list(@Req() req: Request, @Identity() identity: IIdentity) {
    return {
      enabled: this.options.enabled,
      serverUrl: this.options.resourceUrl(this.options.baseUrl(req)),
      connections: await this.oauth.listConnections(identity.actorUserId ?? identity.userId),
    };
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Disconnect an app (ends all its access at once)' })
  async disconnect(@Identity() identity: IIdentity, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    await this.oauth.disconnect(identity.actorUserId ?? identity.userId, id);
  }
}
