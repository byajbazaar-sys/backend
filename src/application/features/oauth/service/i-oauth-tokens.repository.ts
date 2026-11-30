import { OAuthToken } from '../domain';

export const OAUTH_TOKENS_REPOSITORY = 'OAUTH_TOKENS_REPOSITORY';

export interface IOAuthTokensRepository {
  createMany(tokens: Pick<OAuthToken, 'tokenHash' | 'kind' | 'grantId' | 'expiresAt'>[]): Promise<void>;
  findByHash(tokenHash: string): Promise<OAuthToken | null>;
  /** Refresh token rotation (compare-and-set): false when it was already rotated or revoked. */
  markRotated(id: string, at: Date): Promise<boolean>;
  revoke(id: string, at: Date): Promise<void>;
  revokeForGrant(grantId: string, at: Date): Promise<void>;
}
