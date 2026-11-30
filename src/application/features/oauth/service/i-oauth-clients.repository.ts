import { OAuthClient } from '../domain';

export const OAUTH_CLIENTS_REPOSITORY = 'OAUTH_CLIENTS_REPOSITORY';

export interface IOAuthClientsRepository {
  findById(id: string): Promise<OAuthClient | null>;
  findByClientId(clientId: string): Promise<OAuthClient | null>;
  create(client: Omit<OAuthClient, 'id' | 'createdAt' | 'lastUsedAt'>): Promise<OAuthClient>;
  /** CIMD: stores (or refreshes) the metadata document of a client_id URL. */
  saveMetadataDocument(client: Omit<OAuthClient, 'id' | 'createdAt' | 'lastUsedAt'>): Promise<OAuthClient>;
  touch(id: string, at: Date): Promise<void>;
}
