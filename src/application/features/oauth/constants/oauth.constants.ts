import { RequestMethod } from '@nestjs/common';

/**
 * The MCP endpoint (src/ai/mcp: `@Controller('mcp')` under the api/v1 prefix). Its full URL is the protected
 * resource: every access token is minted for it (RFC 8707 audience) and accepted nowhere else.
 */
export const MCP_RESOURCE_PATH = '/api/v1/mcp';

/** Where the consent screen lives in the web app (fe-byajbazaar: app/oauth/consent). */
export const OAUTH_CONSENT_PATH = '/oauth/consent';

/**
 * Discovery documents served at the site root, outside the api/v1 prefix (RFC 8414 / RFC 9728 well-known URIs).
 * Both bootstraps (main.ts and lambda-handlers/api.ts) exclude these from the global prefix.
 */
export const OAUTH_WELL_KNOWN_ROUTES = [
  { path: '.well-known/oauth-authorization-server', method: RequestMethod.GET },
  { path: '.well-known/oauth-protected-resource', method: RequestMethod.GET },
  { path: `.well-known/oauth-protected-resource${MCP_RESOURCE_PATH}`, method: RequestMethod.GET },
];

/** Prefixes make every secret recognisable (logs, secret scanners). Only SHA-256 hashes are stored. */
export const OAUTH_TOKEN_PREFIX = {
  code: 'bbc_',
  access: 'bba_',
  refresh: 'bbr_',
  clientId: 'bbcl_',
  clientSecret: 'bbs_',
} as const;

/** A refresh token presented again within this window (a retried request) is not treated as stolen. */
export const REFRESH_REUSE_GRACE_MS = 60_000;

/** A connection's last-used time is written at most this often (not on every MCP call). */
export const GRANT_TOUCH_INTERVAL_MS = 5 * 60_000;

/** Grant types this server issues tokens for. */
export const OAUTH_GRANT_TYPES = ['authorization_code', 'refresh_token'] as const;
