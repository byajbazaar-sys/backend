import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { IOAuthClientsRepository, OAuthClient } from '../../../application';
import { OAuthClientEntity } from '../entities';

/** Postgres unique_violation. */
const UNIQUE_VIOLATION = '23505';

const toDomain = (e: OAuthClientEntity): OAuthClient => ({
  id: e.id,
  clientId: e.clientId,
  kind: e.kind === 'cimd' ? 'cimd' : 'dcr',
  clientSecretHash: e.clientSecretHash,
  tokenEndpointAuthMethod: e.tokenEndpointAuthMethod as OAuthClient['tokenEndpointAuthMethod'],
  clientName: e.clientName,
  clientUri: e.clientUri,
  logoUri: e.logoUri,
  redirectUris: Array.isArray(e.redirectUris) ? e.redirectUris : [],
  grantTypes: Array.isArray(e.grantTypes) ? e.grantTypes : [],
  softwareId: e.softwareId,
  softwareVersion: e.softwareVersion,
  metadataExpiresAt: e.metadataExpiresAt,
  lastUsedAt: e.lastUsedAt,
  createdAt: e.createdAt,
});

type NewClient = Omit<OAuthClient, 'id' | 'createdAt' | 'lastUsedAt'>;

@Injectable()
export class OAuthClientsRepository implements IOAuthClientsRepository {
  constructor(@InjectRepository(OAuthClientEntity) private readonly repo: Repository<OAuthClientEntity>) {}

  async findById(id: string): Promise<OAuthClient | null> {
    const e = await this.repo.findOne({ where: { id } });
    return e ? toDomain(e) : null;
  }

  async findByClientId(clientId: string): Promise<OAuthClient | null> {
    const e = await this.repo.findOne({ where: { clientId } });
    return e ? toDomain(e) : null;
  }

  async create(client: NewClient): Promise<OAuthClient> {
    return toDomain(await this.repo.save(this.repo.create({ ...client })));
  }

  /** Two first-time authorizations of the same CIMD client can race: the unique client_id makes one retry as update. */
  async saveMetadataDocument(client: NewClient): Promise<OAuthClient> {
    try {
      return await this.saveDocument(client);
    } catch (err) {
      const e = err as { code?: string; driverError?: { code?: string } };
      if ((e?.code ?? e?.driverError?.code) !== UNIQUE_VIOLATION) throw err;
      return this.saveDocument(client);
    }
  }

  private async saveDocument(client: NewClient): Promise<OAuthClient> {
    const existing = await this.repo.findOne({ where: { clientId: client.clientId } });
    return toDomain(await this.repo.save(this.repo.create({ ...(existing ?? {}), ...client })));
  }

  async touch(id: string, at: Date): Promise<void> {
    await this.repo.update(id, { lastUsedAt: at });
  }
}
