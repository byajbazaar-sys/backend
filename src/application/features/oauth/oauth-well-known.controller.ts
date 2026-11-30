import { Controller, Get, Inject, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Request, Response } from 'express';

import { OAuthServerOptions } from './options';
import { IOAuthService, OAUTH_SERVICE } from './service';
import { sendOAuthJson } from './utils';

/** Discovery for MCP clients (ChatGPT): served at the site root, outside the api/v1 prefix (see OAUTH_WELL_KNOWN_ROUTES). */
@ApiExcludeController()
@Controller('.well-known')
export class OAuthWellKnownController {
  constructor(
    private readonly options: OAuthServerOptions,
    @Inject(OAUTH_SERVICE) private readonly oauth: IOAuthService,
  ) {}

  /** RFC 8414 authorization server metadata. */
  @Get('oauth-authorization-server')
  authorizationServer(@Req() req: Request, @Res() res: Response): void {
    this.send(res, () => this.oauth.authorizationServerMetadata(this.options.baseUrl(req)));
  }

  /** RFC 9728 protected resource metadata (root form, for clients that look here first). */
  @Get('oauth-protected-resource')
  protectedResource(@Req() req: Request, @Res() res: Response): void {
    this.send(res, () => this.oauth.protectedResourceMetadata(this.options.baseUrl(req)));
  }

  /** RFC 9728 protected resource metadata of the MCP endpoint (path-inserted form). */
  @Get('oauth-protected-resource/api/v1/mcp')
  mcpResource(@Req() req: Request, @Res() res: Response): void {
    this.send(res, () => this.oauth.protectedResourceMetadata(this.options.baseUrl(req)));
  }

  private send(res: Response, build: () => Record<string, unknown>): void {
    if (!this.options.enabled) return sendOAuthJson(res, 404, { error: 'not_found' });
    sendOAuthJson(res, 200, build(), 'public, max-age=300');
  }
}
