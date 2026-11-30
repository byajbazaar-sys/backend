import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { Controller, Delete, Get, Inject, Post, RawBodyRequest, Req, Res, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { AiMcpThrottlerGuard } from './mcp-throttler.guard';
import { AI_MCP_ACCESS, IAiMcpAccess } from '../ports/mcp.ports';
import { AiMcpServerFactory } from '../services/mcp-server.factory';

/** Not forwarded to the in-memory web Request (the body is already read; the URL names the host). */
const SKIPPED_HEADERS = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'expect', 'keep-alive']);

const rpcError = (code: number, message: string) => ({ jsonrpc: '2.0', error: { code, message }, id: null });

function sendJson(res: Response, status: number, body: unknown): void {
  res.status(status);
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.send(JSON.stringify(body));
}

/**
 * ByajBazaar's MCP server (the ChatGPT plugin): Streamable HTTP at /api/v1/mcp, stateless with JSON responses — the
 * API runs on Lambda behind API Gateway, which neither keeps sessions nor streams. Every request carries an OAuth
 * access token for this endpoint; without a valid one the answer is 401 with the RFC 9728 challenge that tells the
 * client where to sign in.
 */
@ApiExcludeController()
@UseGuards(AiMcpThrottlerGuard)
@Controller('mcp')
export class AiMcpController {
  constructor(
    @Inject(AI_MCP_ACCESS) private readonly access: IAiMcpAccess,
    private readonly servers: AiMcpServerFactory,
    @InjectPinoLogger(AiMcpController.name) private readonly logger: PinoLogger,
  ) {}

  @Post()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  async post(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    if (!this.access.enabled) return sendJson(res, 404, rpcError(-32601, 'The ByajBazaar MCP server is turned off.'));

    const auth = req.headers.authorization;
    const token = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!token) return this.challenge(req, res, false);
    let principal: Awaited<ReturnType<IAiMcpAccess['authenticate']>>;
    try {
      principal = await this.access.authenticate(token, req);
    } catch (err) {
      this.logger.error({ err }, 'MCP authentication failed');
      return sendJson(res, 500, rpcError(-32603, 'Internal error'));
    }
    if (!principal) return this.challenge(req, res, true);

    const server = this.servers.create(principal, req);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (value === undefined || SKIPPED_HEADERS.has(key)) continue;
        headers.set(key, Array.isArray(value) ? value.join(', ') : String(value));
      }
      const raw = req.rawBody?.length ? req.rawBody.toString('utf8') : JSON.stringify(req.body ?? null);
      const webRequest = new Request(this.access.endpoints(req).resource, { method: 'POST', headers, body: raw });
      const parsedBody = req.body && typeof req.body === 'object' ? (req.body as unknown) : undefined;
      const response = await transport.handleRequest(webRequest, parsedBody === undefined ? {} : { parsedBody });

      res.status(response.status);
      response.headers.forEach((value, key) => {
        if (key !== 'content-length') res.setHeader(key, value);
      });
      res.setHeader('Cache-Control', 'no-store');
      const body = response.body ? Buffer.from(await response.arrayBuffer()) : null;
      if (body?.length) res.end(body);
      else res.end();
    } catch (err) {
      this.logger.error({ err }, 'MCP request failed');
      if (!res.headersSent) sendJson(res, 500, rpcError(-32603, 'Internal error'));
    } finally {
      await transport.close().catch(() => undefined);
      await server.close().catch(() => undefined);
    }
  }

  /** No server-initiated stream (stateless; API Gateway can't hold it open): spec-compliant 405. */
  @Get()
  get(@Res() res: Response): void {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, rpcError(-32000, 'Method not allowed: send MCP messages with POST.'));
  }

  /** No sessions to end (stateless). */
  @Delete()
  remove(@Res() res: Response): void {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, rpcError(-32000, 'Method not allowed: this server keeps no sessions.'));
  }

  /** RFC 6750 / RFC 9728: where to find the authorization server, and every scope (the consent screen lets the person choose). */
  private challenge(req: Request, res: Response, invalidToken: boolean): void {
    const { resourceMetadata } = this.access.endpoints(req);
    const parts = [`resource_metadata="${resourceMetadata}"`, `scope="${this.access.scopes().join(' ')}"`];
    if (invalidToken) {
      parts.push('error="invalid_token"', 'error_description="The access token is missing, expired or was revoked."');
    }
    res.setHeader('WWW-Authenticate', `Bearer ${parts.join(', ')}`);
    sendJson(res, 401, rpcError(-32001, 'Sign in to ByajBazaar to use this server.'));
  }
}
