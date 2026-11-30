/** A checked authorization request, carried (signed) to the consent screen and back. */
export interface OAuthAuthorizationRequest {
  /** oauth_clients.id */
  clientRowId: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  /** Scopes the client asked for (known ones only). */
  scopes: string[];
  state: string | null;
  resource: string;
  /** The issuer the client talked to — returned as `iss` with the code (RFC 9207). */
  issuer: string;
  expiresAt: Date;
}
