import { MCP_RESOURCE_PATH } from '../constants';

/** The parts of an HTTP request the base URL is read from. */
interface RequestLike {
  headers: Record<string, string | string[] | undefined>;
  protocol?: string;
}

const HOST = /^[A-Za-z0-9.-]+(?::\d{1,5})?$/;

const first = (value: string | string[] | undefined): string | undefined =>
  (Array.isArray(value) ? value[0] : value)?.split(',')[0]?.trim() || undefined;

const clamp = (value: number, min: number, max: number, fallback: number) =>
  Number.isFinite(value) && value > 0 ? Math.min(Math.max(value, min), max) : fallback;

/**
 * Settings of ByajBazaar's OAuth 2.1 authorization server, which lets people connect MCP clients (ChatGPT plugin)
 * to their shop:
 *  - MCP_ENABLED=false turns the MCP endpoint and OAuth off (everything else is unaffected);
 *  - MCP_PUBLIC_URL is the public base URL clients use (e.g. https://www.byajbazaar.com when the web app proxies the
 *    API). Unset: the API's own address, read from each request (fine for the API Gateway URL and local runs);
 *  - MCP_ACCESS_TOKEN_MINUTES (default 60) and MCP_REFRESH_TOKEN_DAYS (default 90, renewed on every refresh).
 */
export class OAuthServerOptions {
  /** Authorization codes are single-use and short-lived. */
  readonly codeTtlSeconds = 300;
  /** Time the person has on the consent screen. */
  readonly requestTtlSeconds = 900;

  constructor(
    readonly enabled: boolean,
    readonly publicUrl: string | null,
    readonly accessTokenTtlSeconds: number,
    readonly refreshTokenTtlSeconds: number,
  ) {}

  static fromEnv(env: NodeJS.ProcessEnv = process.env): OAuthServerOptions {
    const raw = env.MCP_PUBLIC_URL?.trim().replace(/\/+$/, '');
    let publicUrl: string | null = null;
    if (raw) {
      try {
        const url = new URL(raw);
        if (url.protocol === 'https:' || url.protocol === 'http:') publicUrl = url.origin;
      } catch {
        publicUrl = null;
      }
    }
    return new OAuthServerOptions(
      env.MCP_ENABLED?.trim().toLowerCase() !== 'false',
      publicUrl,
      clamp(Number(env.MCP_ACCESS_TOKEN_MINUTES), 5, 1440, 60) * 60,
      clamp(Number(env.MCP_REFRESH_TOKEN_DAYS), 1, 365, 90) * 24 * 60 * 60,
    );
  }

  /**
   * The base URL (and OAuth issuer) for a request: MCP_PUBLIC_URL, else the scheme and Host the request came in
   * with. API Gateway sets X-Forwarded-Proto; the Host header is the API's own domain.
   */
  baseUrl(request: RequestLike): string {
    if (this.publicUrl) return this.publicUrl;
    const host = first(request.headers?.host);
    const proto = first(request.headers?.['x-forwarded-proto']) ?? request.protocol ?? 'http';
    const scheme = proto === 'https' ? 'https' : 'http';
    return `${scheme}://${host && HOST.test(host) ? host.toLowerCase() : 'localhost'}`;
  }

  /** The MCP server URL — the resource every access token is minted for. */
  resourceUrl(baseUrl: string): string {
    return `${baseUrl}${MCP_RESOURCE_PATH}`;
  }

  /** RFC 9728 metadata URL of the MCP server (path-inserted well-known URI). */
  resourceMetadataUrl(baseUrl: string): string {
    return `${baseUrl}/.well-known/oauth-protected-resource${MCP_RESOURCE_PATH}`;
  }
}
