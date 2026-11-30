import { OAuthTokenKind } from './oauth-token-kind';

/** An access or refresh token, stored as a SHA-256 hash only. */
export interface OAuthToken {
  id: string;
  tokenHash: string;
  kind: OAuthTokenKind;
  grantId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  /** Refresh tokens: when it was exchanged for a new pair (refresh token rotation). */
  rotatedAt: Date | null;
  createdAt: Date;
}
