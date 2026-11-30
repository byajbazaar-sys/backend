/** In-memory stand-ins for the OAuth repositories, so the authorization server runs end to end without a database. */
import { JwtService } from '@nestjs/jwt';
import { UsersAuthOptions } from '@shared-libs';
import { randomUUID } from 'node:crypto';

import {
  IOAuthClientMetadataFetcher,
  IOAuthClientsRepository,
  IOAuthCodesRepository,
  IOAuthGrantsRepository,
  IOAuthTokensRepository,
  OAuthAuthorizationCode,
  OAuthClient,
  OAuthClientsService,
  OAuthGrant,
  OAuthServerOptions,
  OAuthService,
  OAuthToken,
  ROLE_PRESETS,
  ShopAccessService,
  WebAppOptions,
} from '../../src/application';
import { silentLogger } from '../ai/fakes';

export const BASE = 'https://api.byajbazaar.test';
export const RESOURCE = `${BASE}/api/v1/mcp`;
export const WEB = 'https://www.byajbazaar.test';
export const CHATGPT = 'https://chatgpt.com/oauth/client.json';
export const CHATGPT_REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect';
export const OWNER = '11111111-1111-4111-8111-111111111111';
export const STAFF = '33333333-3333-4333-8333-333333333333';
export const OTHER = '22222222-2222-4222-8222-222222222222';

/** ChatGPT's Client ID Metadata Document, as the OpenAI docs describe it. */
export const chatgptDocument = (): Record<string, unknown> => ({
  client_id: CHATGPT,
  client_name: 'ChatGPT',
  client_uri: 'https://chatgpt.com',
  redirect_uris: [CHATGPT_REDIRECT],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
  token_endpoint_auth_method: 'private_key_jwt',
});

export class MemoryClients implements IOAuthClientsRepository {
  readonly rows = new Map<string, OAuthClient>();
  async findById(id: string) {
    return this.rows.get(id) ?? null;
  }
  async findByClientId(clientId: string) {
    return [...this.rows.values()].find((c) => c.clientId === clientId) ?? null;
  }
  async create(client: Omit<OAuthClient, 'id' | 'createdAt' | 'lastUsedAt'>) {
    const row: OAuthClient = { ...client, id: randomUUID(), createdAt: new Date(), lastUsedAt: null };
    this.rows.set(row.id, row);
    return row;
  }
  async saveMetadataDocument(client: Omit<OAuthClient, 'id' | 'createdAt' | 'lastUsedAt'>) {
    const existing = await this.findByClientId(client.clientId);
    if (!existing) return this.create(client);
    Object.assign(existing, client);
    return existing;
  }
  async touch(id: string, at: Date) {
    const row = this.rows.get(id);
    if (row) row.lastUsedAt = at;
  }
}

export class MemoryGrants implements IOAuthGrantsRepository {
  readonly rows = new Map<string, OAuthGrant>();
  async create(
    grant: Pick<OAuthGrant, 'clientRowId' | 'clientName' | 'actorUserId' | 'shopId' | 'scopes' | 'resource'>,
  ) {
    const row: OAuthGrant = {
      ...grant,
      id: randomUUID(),
      activatedAt: null,
      lastUsedAt: null,
      revokedAt: null,
      createdAt: new Date(),
    };
    this.rows.set(row.id, row);
    return { ...row };
  }
  async findById(id: string) {
    const row = this.rows.get(id);
    return row ? { ...row } : null;
  }
  async listActiveForActor(actorUserId: string) {
    return [...this.rows.values()].filter((g) => g.actorUserId === actorUserId && !g.revokedAt && g.activatedAt);
  }
  async revoke(id: string, at: Date) {
    const row = this.rows.get(id);
    if (!row || row.revokedAt) return false;
    row.revokedAt = at;
    return true;
  }
  async touch(id: string, at: Date) {
    const row = this.rows.get(id);
    if (!row) return;
    row.lastUsedAt = at;
    row.activatedAt ??= at;
  }
}

export class MemoryCodes implements IOAuthCodesRepository {
  readonly rows = new Map<string, OAuthAuthorizationCode>();
  async create(
    code: Pick<OAuthAuthorizationCode, 'codeHash' | 'grantId' | 'redirectUri' | 'codeChallenge' | 'expiresAt'>,
  ) {
    const row: OAuthAuthorizationCode = { ...code, id: randomUUID(), consumedAt: null, createdAt: new Date() };
    this.rows.set(row.id, row);
    return { ...row };
  }
  async findByHash(codeHash: string) {
    const row = [...this.rows.values()].find((c) => c.codeHash === codeHash);
    return row ? { ...row } : null;
  }
  async consume(id: string, at: Date) {
    const row = this.rows.get(id);
    if (!row || row.consumedAt) return false;
    row.consumedAt = at;
    return true;
  }
}

export class MemoryTokens implements IOAuthTokensRepository {
  readonly rows = new Map<string, OAuthToken>();
  async createMany(tokens: Pick<OAuthToken, 'tokenHash' | 'kind' | 'grantId' | 'expiresAt'>[]) {
    for (const t of tokens) {
      const row: OAuthToken = { ...t, id: randomUUID(), revokedAt: null, rotatedAt: null, createdAt: new Date() };
      this.rows.set(row.id, row);
    }
  }
  async findByHash(tokenHash: string) {
    const row = [...this.rows.values()].find((t) => t.tokenHash === tokenHash);
    return row ? { ...row } : null;
  }
  async markRotated(id: string, at: Date) {
    const row = this.rows.get(id);
    if (!row || row.rotatedAt || row.revokedAt) return false;
    row.rotatedAt = at;
    return true;
  }
  async revoke(id: string, at: Date) {
    const row = this.rows.get(id);
    if (row && !row.revokedAt) row.revokedAt = at;
  }
  async revokeForGrant(grantId: string, at: Date) {
    for (const row of this.rows.values()) if (row.grantId === grantId && !row.revokedAt) row.revokedAt = at;
  }
}

/** Serves metadata documents from a map (a missing URL fails like an unreachable site). */
export class FakeFetcher implements IOAuthClientMetadataFetcher {
  readonly documents = new Map<string, Record<string, unknown>>([[CHATGPT, chatgptDocument()]]);
  fetched = 0;
  async fetch(url: string) {
    this.fetched++;
    const document = this.documents.get(url);
    if (!document) throw new Error('unreachable');
    return { document: structuredClone(document), maxAgeSeconds: 3600 };
  }
}

/** OWNER owns their shop; STAFF is a viewer in OWNER's shop and has no access to OTHER. */
export const shopAccess = {
  accessFor: async (actorUserId: string, shopId: string) => {
    if (actorUserId === shopId) return { role: 'owner', permissions: ROLE_PRESETS.owner, isOwner: true };
    if (actorUserId === STAFF && shopId === OWNER)
      return { role: 'viewer', permissions: ROLE_PRESETS.viewer, isOwner: false };
    return null;
  },
} as unknown as ShopAccessService;

export function oauthWorld(options: Partial<{ enabled: boolean }> = {}) {
  const clients = new MemoryClients();
  const grants = new MemoryGrants();
  const codes = new MemoryCodes();
  const tokens = new MemoryTokens();
  const fetcher = new FakeFetcher();
  const serverOptions = new OAuthServerOptions(options.enabled ?? true, null, 3600, 90 * 24 * 3600);
  const clientsService = new OAuthClientsService(clients, fetcher, silentLogger);
  const users = { findById: async (id: string) => ({ id, businessName: id === OWNER ? 'Gupta Jewellers' : 'Other' }) };
  const oauth = new OAuthService(
    serverOptions,
    new WebAppOptions(WEB),
    new UsersAuthOptions('test-login-secret'),
    new JwtService(),
    clientsService,
    shopAccess,
    clients,
    grants,
    codes,
    tokens,
    users as never,
    silentLogger,
  );
  return { oauth, clients, grants, codes, tokens, fetcher, serverOptions };
}
