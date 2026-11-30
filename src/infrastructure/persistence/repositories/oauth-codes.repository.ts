import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';

import { IOAuthCodesRepository, OAuthAuthorizationCode } from '../../../application';
import { OAuthAuthorizationCodeEntity } from '../entities';

const toDomain = (e: OAuthAuthorizationCodeEntity): OAuthAuthorizationCode => ({
  id: e.id,
  codeHash: e.codeHash,
  grantId: e.grantId,
  redirectUri: e.redirectUri,
  codeChallenge: e.codeChallenge,
  expiresAt: e.expiresAt,
  consumedAt: e.consumedAt,
  createdAt: e.createdAt,
});

@Injectable()
export class OAuthCodesRepository implements IOAuthCodesRepository {
  constructor(
    @InjectRepository(OAuthAuthorizationCodeEntity) private readonly repo: Repository<OAuthAuthorizationCodeEntity>,
  ) {}

  async create(
    code: Pick<OAuthAuthorizationCode, 'codeHash' | 'grantId' | 'redirectUri' | 'codeChallenge' | 'expiresAt'>,
  ): Promise<OAuthAuthorizationCode> {
    return toDomain(await this.repo.save(this.repo.create({ ...code })));
  }

  async findByHash(codeHash: string): Promise<OAuthAuthorizationCode | null> {
    const e = await this.repo.findOne({ where: { codeHash } });
    return e ? toDomain(e) : null;
  }

  async consume(id: string, at: Date): Promise<boolean> {
    const result = await this.repo.update({ id, consumedAt: IsNull() }, { consumedAt: at });
    return (result.affected ?? 0) === 1;
  }
}
