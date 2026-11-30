import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';

import { IOAuthTokensRepository, OAuthToken } from '../../../application';
import { OAuthTokenEntity } from '../entities';

const toDomain = (e: OAuthTokenEntity): OAuthToken => ({
  id: e.id,
  tokenHash: e.tokenHash,
  kind: e.kind === 'refresh' ? 'refresh' : 'access',
  grantId: e.grantId,
  expiresAt: e.expiresAt,
  revokedAt: e.revokedAt,
  rotatedAt: e.rotatedAt,
  createdAt: e.createdAt,
});

@Injectable()
export class OAuthTokensRepository implements IOAuthTokensRepository {
  constructor(@InjectRepository(OAuthTokenEntity) private readonly repo: Repository<OAuthTokenEntity>) {}

  async createMany(tokens: Pick<OAuthToken, 'tokenHash' | 'kind' | 'grantId' | 'expiresAt'>[]): Promise<void> {
    if (tokens.length) await this.repo.insert(tokens.map((t) => ({ ...t })));
  }

  async findByHash(tokenHash: string): Promise<OAuthToken | null> {
    const e = await this.repo.findOne({ where: { tokenHash } });
    return e ? toDomain(e) : null;
  }

  async markRotated(id: string, at: Date): Promise<boolean> {
    const result = await this.repo.update({ id, rotatedAt: IsNull(), revokedAt: IsNull() }, { rotatedAt: at });
    return (result.affected ?? 0) === 1;
  }

  async revoke(id: string, at: Date): Promise<void> {
    await this.repo.update({ id, revokedAt: IsNull() }, { revokedAt: at });
  }

  async revokeForGrant(grantId: string, at: Date): Promise<void> {
    await this.repo.update({ grantId, revokedAt: IsNull() }, { revokedAt: at });
  }
}
