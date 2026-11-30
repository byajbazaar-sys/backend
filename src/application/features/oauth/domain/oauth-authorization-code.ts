/** A one-time authorization code (stored as a hash), bound to its grant, redirect URI and PKCE challenge. */
export interface OAuthAuthorizationCode {
  id: string;
  codeHash: string;
  grantId: string;
  redirectUri: string;
  /** S256 code challenge sent with the authorization request. */
  codeChallenge: string;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}
