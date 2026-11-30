import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';

import { IOAuthGrantsRepository, OAuthGrant } from '../../../application';
import { OAuthGrantEntity } from '../entities';

const toDomain = (e: OAuthGrantEntity): OAuthGrant => ({
  id: e.id,
  clientRowId: e.oauthClientId,
  clientName: e.clientName,
  actorUserId: e.actorUserId,
  shopId: e.shopId,
  scopes: Array.isArray(e.scopes) ? e.scopes : [],
  resource: e.resource,
  activatedAt: e.activatedAt,
  lastUsedAt: e.lastUsedAt,
  revokedAt: e.revokedAt,
  createdAt: e.createdAt,
});

@Injectable()
export class OAuthGrantsRepository implements IOAuthGrantsRepository {
  constructor(@InjectRepository(OAuthGrantEntity) private readonly repo: Repository<OAuthGrantEntity>) {}

  async create(
    grant: Pick<OAuthGrant, 'clientRowId' | 'clientName' | 'actorUserId' | 'shopId' | 'scopes' | 'resource'>,
  ): Promise<OAuthGrant> {
    const saved = await this.repo.save(
      this.repo.create({
        oauthClientId: grant.clientRowId,
        clientName: grant.clientName,
        actorUserId: grant.actorUserId,
        shopId: grant.shopId,
        scopes: grant.scopes,
        resource: grant.resource,
      }),
    );
    return toDomain(saved);
  }

  async findById(id: string): Promise<OAuthGrant | null> {
    const e = await this.repo.findOne({ where: { id } });
    return e ? toDomain(e) : null;
  }

  async listActiveForActor(actorUserId: string): Promise<OAuthGrant[]> {
    const rows = await this.repo.find({
      where: { actorUserId, revokedAt: IsNull(), activatedAt: Not(IsNull()) },
      order: { createdAt: 'DESC' },
      take: 100,
    });
    return rows.map(toDomain);
  }

  async revoke(id: string, at: Date): Promise<boolean> {
    const result = await this.repo.update({ id, revokedAt: IsNull() }, { revokedAt: at });
    return (result.affected ?? 0) > 0;
  }

  async touch(id: string, at: Date): Promise<void> {
    await this.repo.query(
      `UPDATE "oauth_grants" SET "last_used_at" = $2, "activated_at" = COALESCE("activated_at", $2) WHERE "id" = $1`,
      [id, at],
    );
  }
}
