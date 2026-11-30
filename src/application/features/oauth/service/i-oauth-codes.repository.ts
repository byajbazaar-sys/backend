import { OAuthAuthorizationCode } from '../domain';

export const OAUTH_CODES_REPOSITORY = 'OAUTH_CODES_REPOSITORY';

export interface IOAuthCodesRepository {
  create(
    code: Pick<OAuthAuthorizationCode, 'codeHash' | 'grantId' | 'redirectUri' | 'codeChallenge' | 'expiresAt'>,
  ): Promise<OAuthAuthorizationCode>;
  findByHash(codeHash: string): Promise<OAuthAuthorizationCode | null>;
  /** Compare-and-set: marks the code used only if it was unused. False when another request used it first. */
  consume(id: string, at: Date): Promise<boolean>;
}
