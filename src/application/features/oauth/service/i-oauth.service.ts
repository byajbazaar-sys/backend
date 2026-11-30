import {
  OAuthAccess,
  OAuthAuthorizeOutcome,
  OAuthConnection,
  OAuthConsentDetails,
  OAuthTokenResponse,
} from '../domain';

export const OAUTH_SERVICE = 'OAUTH_SERVICE';

/**
 * ByajBazaar's OAuth 2.1 authorization server for MCP clients (the ChatGPT plugin): discovery documents, the
 * authorization-code flow with PKCE (S256), client registration (dynamic registration and Client ID Metadata
 * Documents), refresh token rotation, revocation, and access token checks for the MCP endpoint.
 */
export interface IOAuthService {
  /** RFC 8414 authorization server metadata. */
  authorizationServerMetadata(baseUrl: string): Record<string, unknown>;
  /** RFC 9728 protected resource metadata of the MCP endpoint. */
  protectedResourceMetadata(baseUrl: string): Record<string, unknown>;
  /** GET /oauth/authorize. */
  authorize(baseUrl: string, query: unknown): Promise<OAuthAuthorizeOutcome>;
  /** What the consent screen shows. Throws 400 when the request expired or is not genuine. */
  consentDetails(requestToken: string): Promise<OAuthConsentDetails>;
  /** The person allowed it: returns the client's redirect URL with the authorization code. */
  approve(actorUserId: string, requestToken: string, shopId: string, scopes: string[]): Promise<string>;
  /** The person refused: returns the client's redirect URL with error=access_denied. */
  deny(requestToken: string): Promise<string>;
  /** POST /oauth/token. Throws OAuthError. */
  token(body: unknown, authorization: string | undefined): Promise<OAuthTokenResponse>;
  /** POST /oauth/register (RFC 7591). Throws OAuthError. */
  register(body: unknown): Promise<Record<string, unknown>>;
  /** POST /oauth/revoke (RFC 7009). Throws OAuthError only for client authentication. */
  revoke(body: unknown, authorization: string | undefined): Promise<void>;
  /** For the MCP endpoint: who the bearer token acts for, or null (missing, expired, revoked, other audience). */
  verifyAccessToken(token: string, resource: string): Promise<OAuthAccess | null>;
  listConnections(actorUserId: string): Promise<OAuthConnection[]>;
  /** Ends a connection and every token of it. */
  disconnect(actorUserId: string, grantId: string): Promise<void>;
}
