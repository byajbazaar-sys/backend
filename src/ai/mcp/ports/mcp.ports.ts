import type { Request } from 'express';

import type { AiActor } from '../../application/domain';

/**
 * Who an MCP request acts for — resolved from its OAuth access token on every request, never from the client or
 * the model.
 */
export interface AiMcpPrincipal {
  /** The connection (OAuth grant). */
  grantId: string;
  clientName: string | null;
  /** The shop and person; permissions = the person's role in the shop, narrowed to the granted scopes. */
  actor: AiActor;
  /** The role's own permissions — tells "connect again and allow it" apart from "your role doesn't allow it". */
  rolePermissions: Record<string, string>;
  scopes: string[];
}

export interface AiMcpEndpoints {
  /** The MCP server URL: the resource identifier every token is minted for. */
  resource: string;
  /** RFC 9728 metadata URL, sent in WWW-Authenticate challenges. */
  resourceMetadata: string;
}

/**
 * What the MCP channel needs from ByajBazaar: OAuth access tokens, the person's current shop access, the shop's plan,
 * names for the profile tool, and web app links. Implemented by infrastructure/adapters (the only files that import
 * ByajBazaar code).
 */
export const AI_MCP_ACCESS = 'AI_MCP_ACCESS';
export interface IAiMcpAccess {
  /** MCP_ENABLED=false turns the endpoint off. */
  readonly enabled: boolean;
  endpoints(request: Request): AiMcpEndpoints;
  /** null: no / invalid / expired / revoked token, a token for another server, or no access to the shop any more. */
  authenticate(token: string, request: Request): Promise<AiMcpPrincipal | null>;
  /** Why the shop can't use ByajBazaar right now (its plan ended), or null when it can. */
  planProblem(principal: AiMcpPrincipal, request: Request): Promise<string | null>;
  /** The scope that grants `level` on a shop module (null when no scope can). */
  scopeFor(module: string, level: 'view' | 'edit'): string | null;
  /** Every scope, in order (asked for in the first challenge, so the consent screen offers them all). */
  scopes(): string[];
  profile(
    principal: AiMcpPrincipal,
  ): Promise<{ shopName: string | null; personName: string | null; email: string | null }>;
  /** Absolute web app URL of an in-app path (`/customers/…`). */
  webUrl(path: string): string;
}
