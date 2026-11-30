import { Controller, Get, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { OAuthError } from './domain';
import { OAuthServerOptions } from './options';
import { IOAuthService, OAUTH_SERVICE } from './service';
import { sendOAuthErrorPage, sendOAuthJson } from './utils';

/**
 * The OAuth 2.1 endpoints MCP clients (the ChatGPT plugin) call. They answer in OAuth's own formats — redirects, and
 * `{ error, error_description }` JSON — so they write the response themselves instead of the API's envelope.
 */
@ApiTags('oauth')
@UseGuards(ThrottlerGuard)
@Controller('oauth')
export class OAuthController {
  constructor(
    private readonly options: OAuthServerOptions,
    @Inject(OAUTH_SERVICE) private readonly oauth: IOAuthService,
    @InjectPinoLogger(OAuthController.name) private readonly logger: PinoLogger,
  ) {}

  @Get('authorize')
  @ApiOperation({ summary: 'OAuth authorization endpoint (opens the ByajBazaar consent screen)' })
  async authorize(@Req() req: Request, @Res() res: Response): Promise<void> {
    try {
      const outcome = await this.oauth.authorize(this.options.baseUrl(req), req.query);
      if ('redirect' in outcome) {
        res.setHeader('Cache-Control', 'no-store');
        res.redirect(302, outcome.redirect);
        return;
      }
      sendOAuthErrorPage(res, outcome.errorPage.title, outcome.errorPage.message);
    } catch (err) {
      this.logger.error({ err }, 'OAuth authorize failed');
      sendOAuthErrorPage(res, 'Something went wrong', 'ByajBazaar could not start the connection. Please try again.');
    }
  }

  @Post('token')
  @Throttle({ default: { limit: 300, ttl: 60_000 } })
  @ApiOperation({ summary: 'OAuth token endpoint (authorization_code with PKCE, refresh_token)' })
  async token(@Req() req: Request, @Res() res: Response): Promise<void> {
    await this.answer(res, req, 200, () => this.oauth.token(req.body, req.headers.authorization));
  }

  @Post('register')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'OAuth dynamic client registration (RFC 7591)' })
  async register(@Req() req: Request, @Res() res: Response): Promise<void> {
    await this.answer(res, req, 201, () => this.oauth.register(req.body));
  }

  @Post('revoke')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'OAuth token revocation (RFC 7009)' })
  async revoke(@Req() req: Request, @Res() res: Response): Promise<void> {
    await this.answer(res, req, 200, async () => {
      await this.oauth.revoke(req.body, req.headers.authorization);
      return {};
    });
  }

  private async answer(res: Response, req: Request, status: number, work: () => Promise<unknown>): Promise<void> {
    try {
      sendOAuthJson(res, status, await work());
    } catch (err) {
      if (err instanceof OAuthError) {
        if (err.status === 401 && req.headers.authorization?.startsWith('Basic ')) {
          res.setHeader('WWW-Authenticate', 'Basic realm="ByajBazaar"');
        }
        sendOAuthJson(res, err.status, err.toJSON());
        return;
      }
      this.logger.error({ err, path: req.path }, 'OAuth endpoint failed');
      sendOAuthJson(res, 500, { error: 'server_error', error_description: 'Something went wrong. Try again.' });
    }
  }
}
