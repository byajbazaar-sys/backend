import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  CallToolResult,
  ListToolsRequestSchema,
  ListToolsResult,
} from '@modelcontextprotocol/sdk/types.js';
import { Injectable } from '@nestjs/common';
import type { Request } from 'express';

import { AiMcpToolsService } from './mcp-tools.service';
import { MCP_SERVER_INSTRUCTIONS } from '../domain/mcp-tool-catalog';
import { AiMcpPrincipal } from '../ports/mcp.ports';

/** Version of the MCP server reported to clients (bump when tools change shape). */
export const MCP_SERVER_VERSION = '1.0.0';

/**
 * One MCP server per HTTP request (stateless Streamable HTTP: no sessions, so any Lambda can answer any request),
 * bound to the caller resolved from the access token.
 */
@Injectable()
export class AiMcpServerFactory {
  constructor(private readonly tools: AiMcpToolsService) {}

  create(principal: AiMcpPrincipal, request: Request): Server {
    const server = new Server(
      { name: 'byajbazaar', title: 'ByajBazaar', version: MCP_SERVER_VERSION },
      { capabilities: { tools: { listChanged: false } }, instructions: MCP_SERVER_INSTRUCTIONS },
    );
    // Descriptors carry ChatGPT's own keys (securitySchemes, openai/* _meta), hence the casts at this boundary.
    server.setRequestHandler(
      ListToolsRequestSchema,
      () => ({ tools: this.tools.list(principal) }) as unknown as ListToolsResult,
    );
    server.setRequestHandler(
      CallToolRequestSchema,
      async (req) =>
        (await this.tools.call(principal, req.params.name, req.params.arguments, request)) as unknown as CallToolResult,
    );
    return server;
  }
}
