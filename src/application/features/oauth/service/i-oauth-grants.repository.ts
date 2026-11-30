import { OAuthGrant } from '../domain';

export const OAUTH_GRANTS_REPOSITORY = 'OAUTH_GRANTS_REPOSITORY';

export interface IOAuthGrantsRepository {
  create(
    grant: Pick<OAuthGrant, 'clientRowId' | 'clientName' | 'actorUserId' | 'shopId' | 'scopes' | 'resource'>,
  ): Promise<OAuthGrant>;
  findById(id: string): Promise<OAuthGrant | null>;
  /** Connections of this person that issued a token and were not revoked, newest first. */
  listActiveForActor(actorUserId: string): Promise<OAuthGrant[]>;
  /** False when it was already revoked. */
  revoke(id: string, at: Date): Promise<boolean>;
  /** Records use (and activation, the first time a token is issued). */
  touch(id: string, at: Date): Promise<void>;
}
