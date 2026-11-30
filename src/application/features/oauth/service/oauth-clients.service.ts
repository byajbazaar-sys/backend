import { Inject, Injectable } from '@nestjs/common';
import { hashAccessToken } from '@shared-libs';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { IOAuthClientMetadataFetcher, OAUTH_CLIENT_METADATA_FETCHER } from './i-oauth-client-metadata.fetcher';
import { IOAuthClientsRepository, OAUTH_CLIENTS_REPOSITORY } from './i-oauth-clients.repository';
import { OAUTH_GRANT_TYPES, OAUTH_TOKEN_PREFIX } from '../constants';
import { OAuthClient, OAuthClientAuthMethod, OAuthError } from '../domain';
import {
  basicCredentials,
  canonicalUrl,
  isAllowedRedirectUri,
  isMetadataDocumentClientId,
  param,
  randomSecret,
  safeEqual,
} from '../utils';

const AUTH_METHODS: readonly OAuthClientAuthMethod[] = ['none', 'client_secret_basic', 'client_secret_post'];
/** CIMD documents are cached for their Cache-Control max-age, kept between these bounds (seconds). */
const METADATA_CACHE = { min: 300, max: 86_400, fallback: 3_600 };
/** A cached document is still used for this long when fetching a fresh one fails (the client's site is down). */
const METADATA_STALE_MS = 7 * 24 * 60 * 60_000;

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;

/** An https URL for a client's home page or logo; anything else is dropped. */
const httpsUrl = (value: unknown): string | null => {
  const url = typeof value === 'string' ? canonicalUrl(value) : null;
  return url?.startsWith('https://') && url.length <= 500 ? url : null;
};

/**
 * The apps (OAuth clients) that may ask people for access: registered ones (RFC 7591 dynamic client registration)
 * and ones identified by a Client ID Metadata Document URL — ChatGPT's preferred way. Also authenticates clients at
 * the token and revocation endpoints (RFC 6749 §2.3).
 */
@Injectable()
export class OAuthClientsService {
  constructor(
    @Inject(OAUTH_CLIENTS_REPOSITORY) private readonly clients: IOAuthClientsRepository,
    @Inject(OAUTH_CLIENT_METADATA_FETCHER) private readonly fetcher: IOAuthClientMetadataFetcher,
    @InjectPinoLogger(OAuthClientsService.name) private readonly logger: PinoLogger,
  ) {}

  /**
   * The client of an authorization request, or null when it is unknown. A URL client_id is resolved by fetching its
   * metadata document (cached). Throws OAuthError when a fetched document is not acceptable.
   */
  async forAuthorization(clientId: string): Promise<OAuthClient | null> {
    if (!isMetadataDocumentClientId(clientId)) {
      const client = await this.clients.findByClientId(clientId);
      return client?.kind === 'dcr' ? client : null;
    }
    const cached = await this.clients.findByClientId(clientId);
    const now = Date.now();
    if (cached?.kind === 'cimd' && cached.metadataExpiresAt && cached.metadataExpiresAt.getTime() > now) return cached;

    let fetched: Awaited<ReturnType<IOAuthClientMetadataFetcher['fetch']>>;
    try {
      fetched = await this.fetcher.fetch(clientId);
    } catch (err) {
      this.logger.warn({ clientId, err: (err as Error).message }, 'Client ID metadata document could not be read');
      const stale =
        cached?.kind === 'cimd' &&
        cached.metadataExpiresAt &&
        now - cached.metadataExpiresAt.getTime() < METADATA_STALE_MS;
      if (stale) return cached;
      throw new OAuthError('invalid_client', 'The app’s client metadata document could not be read. Try again later.');
    }
    const metadata = this.parseMetadataDocument(clientId, fetched.document);
    const maxAge = fetched.maxAgeSeconds ?? METADATA_CACHE.fallback;
    const seconds = Math.min(Math.max(maxAge, METADATA_CACHE.min), METADATA_CACHE.max);
    return this.clients.saveMetadataDocument({ ...metadata, metadataExpiresAt: new Date(now + seconds * 1000) });
  }

  /** RFC 7591 dynamic client registration. */
  async register(body: unknown): Promise<Record<string, unknown>> {
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const redirectUris = input.redirect_uris;
    if (
      !Array.isArray(redirectUris) ||
      !redirectUris.length ||
      redirectUris.length > 10 ||
      !redirectUris.every((uri) => isAllowedRedirectUri(uri))
    ) {
      throw new OAuthError(
        'invalid_redirect_uri',
        'redirect_uris must list 1–10 https addresses (http only on localhost) or app-scheme addresses.',
      );
    }
    const method = (input.token_endpoint_auth_method ?? 'client_secret_basic') as OAuthClientAuthMethod;
    if (!AUTH_METHODS.includes(method)) {
      throw new OAuthError(
        'invalid_client_metadata',
        `token_endpoint_auth_method must be one of: ${AUTH_METHODS.join(', ')}.`,
      );
    }
    const grantTypes = input.grant_types ?? [...OAUTH_GRANT_TYPES];
    if (
      !Array.isArray(grantTypes) ||
      !grantTypes.includes('authorization_code') ||
      !grantTypes.every((g) => (OAUTH_GRANT_TYPES as readonly unknown[]).includes(g))
    ) {
      throw new OAuthError('invalid_client_metadata', 'grant_types may only be authorization_code and refresh_token.');
    }
    const responseTypes = input.response_types ?? ['code'];
    if (!Array.isArray(responseTypes) || responseTypes.some((r) => r !== 'code')) {
      throw new OAuthError('invalid_client_metadata', 'response_types may only be code.');
    }

    const clientId = randomSecret(OAUTH_TOKEN_PREFIX.clientId, 16);
    const secret = method === 'none' ? null : randomSecret(OAUTH_TOKEN_PREFIX.clientSecret);
    const client = await this.clients.create({
      clientId,
      kind: 'dcr',
      clientSecretHash: secret ? hashAccessToken(secret) : null,
      tokenEndpointAuthMethod: method,
      clientName: text(input.client_name, 200),
      clientUri: httpsUrl(input.client_uri),
      logoUri: httpsUrl(input.logo_uri),
      redirectUris: [...new Set(redirectUris)],
      grantTypes: grantTypes as string[],
      softwareId: text(input.software_id, 200),
      softwareVersion: text(input.software_version, 100),
      metadataExpiresAt: null,
    });
    this.logger.info({ clientId, name: client.clientName, method }, 'OAuth client registered');

    return {
      client_id: client.clientId,
      client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
      ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
      client_name: client.clientName ?? undefined,
      client_uri: client.clientUri ?? undefined,
      logo_uri: client.logoUri ?? undefined,
      redirect_uris: client.redirectUris,
      grant_types: client.grantTypes,
      response_types: ['code'],
      token_endpoint_auth_method: client.tokenEndpointAuthMethod,
    };
  }

  /**
   * The client of a token / revocation request. Public clients (`none`, every CIMD client) send only their client_id
   * — PKCE protects the code; confidential ones send their secret with HTTP Basic or in the body.
   */
  async authenticate(body: unknown, authorization: string | undefined): Promise<OAuthClient> {
    if (param(body, 'client_assertion') || param(body, 'client_assertion_type')) {
      throw new OAuthError(
        'invalid_client',
        'Client assertions (private_key_jwt) are not supported. Use PKCE without a client secret.',
        401,
      );
    }
    const basic = basicCredentials(authorization);
    const bodyId = param(body, 'client_id');
    const bodySecret = param(body, 'client_secret');
    if (basic && bodySecret) throw new OAuthError('invalid_request', 'Use only one client authentication method.');
    if (basic && bodyId && bodyId !== basic.clientId) {
      throw new OAuthError('invalid_request', 'client_id does not match the client credentials.');
    }
    const clientId = basic?.clientId ?? bodyId;
    const secret = basic?.secret ?? bodySecret;
    const failed = new OAuthError('invalid_client', 'Client authentication failed.', 401);
    if (!clientId) throw failed;

    const client = await this.clients.findByClientId(clientId);
    if (!client) throw failed;
    if (client.tokenEndpointAuthMethod === 'none') {
      if (secret) throw failed;
      return client;
    }
    if (!secret || !client.clientSecretHash || !safeEqual(hashAccessToken(secret), client.clientSecretHash))
      throw failed;
    return client;
  }

  /** Checks a Client ID Metadata Document (draft-ietf-oauth-client-id-metadata-document). */
  private parseMetadataDocument(
    clientId: string,
    doc: Record<string, unknown>,
  ): Omit<OAuthClient, 'id' | 'createdAt' | 'lastUsedAt'> {
    if (doc.client_id !== clientId) {
      throw new OAuthError('invalid_client', 'The client metadata document does not name this client_id.');
    }
    const redirectUris = doc.redirect_uris;
    if (
      !Array.isArray(redirectUris) ||
      !redirectUris.length ||
      redirectUris.length > 20 ||
      !redirectUris.every((uri) => isAllowedRedirectUri(uri))
    ) {
      throw new OAuthError('invalid_client', 'The client metadata document has no usable redirect_uris.');
    }
    // A document lists the methods it can use (plural) and/or its preference (singular). This server accepts public
    // clients only for CIMD (shared secrets are not allowed with CIMD), so the client must be able to use `none`.
    const plural = doc.token_endpoint_auth_methods_supported;
    const singular = doc.token_endpoint_auth_method;
    const methods = Array.isArray(plural) ? plural : typeof singular === 'string' ? [singular] : ['none'];
    if (!methods.includes('none')) {
      throw new OAuthError(
        'invalid_client',
        'This server accepts public clients (PKCE, token_endpoint_auth_method "none") for metadata-document clients.',
      );
    }
    const grantTypes = Array.isArray(doc.grant_types)
      ? doc.grant_types.filter((g) => typeof g === 'string')
      : [...OAUTH_GRANT_TYPES];
    if (!grantTypes.includes('authorization_code')) {
      throw new OAuthError('invalid_client', 'The client metadata document does not use the authorization_code grant.');
    }
    return {
      clientId,
      kind: 'cimd',
      clientSecretHash: null,
      tokenEndpointAuthMethod: 'none',
      clientName: text(doc.client_name, 200),
      clientUri: httpsUrl(doc.client_uri),
      logoUri: httpsUrl(doc.logo_uri),
      redirectUris: [...new Set(redirectUris)],
      grantTypes,
      softwareId: text(doc.software_id, 200),
      softwareVersion: text(doc.software_version, 100),
      metadataExpiresAt: null,
    };
  }
}
