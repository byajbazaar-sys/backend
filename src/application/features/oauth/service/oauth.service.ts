import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hashAccessToken, UsersAuthOptions } from '@shared-libs';
import { createHmac } from 'crypto';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { IOAuthClientsRepository, OAUTH_CLIENTS_REPOSITORY } from './i-oauth-clients.repository';
import { IOAuthCodesRepository, OAUTH_CODES_REPOSITORY } from './i-oauth-codes.repository';
import { IOAuthGrantsRepository, OAUTH_GRANTS_REPOSITORY } from './i-oauth-grants.repository';
import { IOAuthTokensRepository, OAUTH_TOKENS_REPOSITORY } from './i-oauth-tokens.repository';
import { IOAuthService } from './i-oauth.service';
import { OAuthClientsService } from './oauth-clients.service';
import { WebAppOptions } from '../../../shared/options/web-app.options';
import { ShopAccessService } from '../../shops/service/shop-access.service';
import { IUsersRepository, USERS_REPOSITORY } from '../../users/service/i-users.repository';
import {
  GRANT_TOUCH_INTERVAL_MS,
  OAUTH_CONSENT_PATH,
  OAUTH_GRANT_TYPES,
  OAUTH_TOKEN_PREFIX,
  REFRESH_REUSE_GRACE_MS,
} from '../constants';
import {
  OAuthAccess,
  OAuthAuthorizationRequest,
  OAuthAuthorizeOutcome,
  OAuthClient,
  OAuthConnection,
  OAuthConsentDetails,
  OAuthError,
  OAuthGrant,
  OAuthTokenResponse,
} from '../domain';
import { OAuthServerOptions } from '../options';
import {
  canonicalUrl,
  hostOf,
  isPkceValue,
  knownScopes,
  oauthScopeIds,
  param,
  parseScopes,
  randomSecret,
  scopeAllowedBy,
  scopesById,
  verifyPkce,
  withQuery,
} from '../utils';

/** Audience of the signed authorization request carried to the consent screen (never a login token). */
const REQUEST_AUDIENCE = 'byajbazaar-oauth-consent';

interface RequestClaims {
  c: string;
  cid: string;
  ru: string;
  cc: string;
  sc: string[];
  st?: string | null;
  res: string;
  iss: string;
  exp: number;
}

const REQUEST_EXPIRED = {
  code: 'OAUTH_REQUEST_EXPIRED',
  message: 'This connection request has expired. Go back to the app (ChatGPT) and connect again.',
};

/**
 * ByajBazaar's OAuth 2.1 authorization server (see IOAuthService). People sign in with their normal ByajBazaar login
 * on the web app's consent screen, choose the shop and the permissions, and the app gets short-lived access tokens
 * for the MCP endpoint only. Only SHA-256 hashes of codes and tokens are stored; refresh tokens rotate on every use
 * and a reused (stolen) one ends the whole connection.
 */
@Injectable()
export class OAuthService implements IOAuthService {
  constructor(
    private readonly options: OAuthServerOptions,
    private readonly webApp: WebAppOptions,
    private readonly usersAuth: UsersAuthOptions,
    private readonly jwt: JwtService,
    private readonly clientsService: OAuthClientsService,
    private readonly shopAccess: ShopAccessService,
    @Inject(OAUTH_CLIENTS_REPOSITORY) private readonly clients: IOAuthClientsRepository,
    @Inject(OAUTH_GRANTS_REPOSITORY) private readonly grants: IOAuthGrantsRepository,
    @Inject(OAUTH_CODES_REPOSITORY) private readonly codes: IOAuthCodesRepository,
    @Inject(OAUTH_TOKENS_REPOSITORY) private readonly tokens: IOAuthTokensRepository,
    @Inject(USERS_REPOSITORY) private readonly users: IUsersRepository,
    @InjectPinoLogger(OAuthService.name) private readonly logger: PinoLogger,
  ) {}

  // ------------------------------------------------------------------ discovery

  authorizationServerMetadata(baseUrl: string): Record<string, unknown> {
    const web = this.webApp.getBaseUrl();
    return {
      issuer: baseUrl,
      authorization_endpoint: `${baseUrl}/api/v1/oauth/authorize`,
      token_endpoint: `${baseUrl}/api/v1/oauth/token`,
      registration_endpoint: `${baseUrl}/api/v1/oauth/register`,
      revocation_endpoint: `${baseUrl}/api/v1/oauth/revoke`,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: [...OAUTH_GRANT_TYPES],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'],
      revocation_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'],
      scopes_supported: oauthScopeIds(),
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      service_documentation: `${web}/account/connected-apps`,
      op_policy_uri: `${web}/privacy-policy`,
      op_tos_uri: `${web}/terms-and-conditions`,
    };
  }

  protectedResourceMetadata(baseUrl: string): Record<string, unknown> {
    const web = this.webApp.getBaseUrl();
    return {
      resource: this.options.resourceUrl(baseUrl),
      authorization_servers: [baseUrl],
      scopes_supported: oauthScopeIds(),
      bearer_methods_supported: ['header'],
      resource_name: 'ByajBazaar',
      resource_documentation: `${web}/account/connected-apps`,
      resource_policy_uri: `${web}/privacy-policy`,
      resource_tos_uri: `${web}/terms-and-conditions`,
    };
  }

  // ------------------------------------------------------------------ authorization (browser)

  async authorize(baseUrl: string, query: unknown): Promise<OAuthAuthorizeOutcome> {
    const page = (message: string) => ({ errorPage: { title: 'This connection can’t be completed', message } });
    if (!this.options.enabled) return page('Connecting apps to ByajBazaar is turned off.');

    const clientId = param(query, 'client_id');
    if (!clientId) return page('The request does not say which app is asking (client_id is missing).');
    let client: OAuthClient | null;
    try {
      client = await this.clientsService.forAuthorization(clientId);
    } catch (err) {
      if (err instanceof OAuthError) return page(err.description);
      throw err;
    }
    if (!client) return page('This app is not registered with ByajBazaar. Remove it in the app and add it again.');

    const requested = param(query, 'redirect_uri');
    const redirectUri = requested ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
    if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
      return page('The address to return to does not match the app’s registration.');
    }

    // From here on the client is known: errors go back to it (with state and iss).
    const state = param(query, 'state') ?? null;
    const fail = (error: string, description: string) => ({
      redirect: withQuery(redirectUri, { error, error_description: description, state, iss: baseUrl }),
    });
    if (state && state.length > 1024) return fail('invalid_request', 'state is too long (1024 characters at most).');
    if (param(query, 'response_type') !== 'code') return fail('unsupported_response_type', 'Use response_type=code.');
    if (param(query, 'request') || param(query, 'request_uri')) {
      return fail('invalid_request', 'Request objects are not supported.');
    }
    const challenge = param(query, 'code_challenge');
    if (param(query, 'code_challenge_method') !== 'S256' || !isPkceValue(challenge)) {
      return fail('invalid_request', 'PKCE is required: send code_challenge with code_challenge_method=S256.');
    }
    const resource = canonicalUrl(this.options.resourceUrl(baseUrl)) ?? this.options.resourceUrl(baseUrl);
    const asked = param(query, 'resource');
    if (asked && canonicalUrl(asked) !== resource) {
      return fail('invalid_target', 'This server only issues tokens for its MCP endpoint.');
    }
    // Unknown scopes are ignored; asking for none (or only unknown ones) offers them all — the person chooses.
    const scopes = parseScopes(param(query, 'scope'));

    const token = this.signRequest({
      clientRowId: client.id,
      clientId: client.clientId,
      redirectUri,
      codeChallenge: challenge,
      scopes: scopes.length ? scopes : oauthScopeIds(),
      state,
      resource,
      issuer: baseUrl,
    });
    return { redirect: `${this.webApp.getBaseUrl()}${OAUTH_CONSENT_PATH}?request=${encodeURIComponent(token)}` };
  }

  // ------------------------------------------------------------------ consent (signed-in person)

  async consentDetails(requestToken: string): Promise<OAuthConsentDetails> {
    const request = this.readRequest(requestToken);
    const client = await this.clientOf(request);
    return {
      client: {
        name: client.clientName ?? hostOf(client.clientUri) ?? hostOf(request.redirectUri) ?? 'An app',
        uri: client.clientUri,
        logoUri: client.logoUri,
        // A CIMD client_id is a URL this server fetched: its host is who is asking. A registered client's name and
        // URI are only what it claims — the screen says so and shows where the code goes (redirectHost).
        verified: client.kind === 'cimd',
        host: client.kind === 'cimd' ? hostOf(client.clientId) : null,
      },
      redirectHost: hostOf(request.redirectUri) ?? request.redirectUri,
      scopes: scopesById(request.scopes),
      expiresAt: request.expiresAt,
    };
  }

  async approve(actorUserId: string, requestToken: string, shopId: string, scopes: string[]): Promise<string> {
    if (!this.options.enabled) throw new ForbiddenException('Connecting apps to ByajBazaar is turned off.');
    const request = this.readRequest(requestToken);
    const client = await this.clientOf(request);

    const access = await this.shopAccess.accessFor(actorUserId, shopId);
    if (!access) {
      throw new ForbiddenException({
        code: 'OAUTH_SHOP_ACCESS_DENIED',
        message: 'You don’t have access to that shop.',
      });
    }
    const requested = new Set(request.scopes);
    const granted = knownScopes(scopes).filter((s) => requested.has(s) && scopeAllowedBy(access.permissions, s));
    if (!granted.length) {
      throw new BadRequestException({
        code: 'OAUTH_NO_SCOPES',
        message: 'Choose at least one permission that your role allows in this shop.',
      });
    }

    const grant = await this.grants.create({
      clientRowId: client.id,
      clientName: client.clientName,
      actorUserId,
      shopId,
      scopes: granted,
      resource: request.resource,
    });
    const code = randomSecret(OAUTH_TOKEN_PREFIX.code);
    await this.codes.create({
      codeHash: hashAccessToken(code),
      grantId: grant.id,
      redirectUri: request.redirectUri,
      codeChallenge: request.codeChallenge,
      expiresAt: new Date(Date.now() + this.options.codeTtlSeconds * 1000),
    });
    this.logger.info(
      { grantId: grant.id, clientId: client.clientId, shopId, actorUserId, scopes: granted },
      'OAuth connection approved',
    );
    return withQuery(request.redirectUri, { code, state: request.state, iss: request.issuer });
  }

  deny(requestToken: string): Promise<string> {
    try {
      const request = this.readRequest(requestToken);
      return Promise.resolve(
        withQuery(request.redirectUri, {
          error: 'access_denied',
          error_description: 'The person did not allow access.',
          state: request.state,
          iss: request.issuer,
        }),
      );
    } catch (err) {
      return Promise.reject(err as Error);
    }
  }

  // ------------------------------------------------------------------ token endpoint (client)

  async token(body: unknown, authorization: string | undefined): Promise<OAuthTokenResponse> {
    if (!this.options.enabled) throw new OAuthError('temporarily_unavailable', 'Connecting apps is turned off.', 503);
    const grantType = param(body, 'grant_type');
    if (!grantType) throw new OAuthError('invalid_request', 'grant_type is required.');
    if (grantType !== 'authorization_code' && grantType !== 'refresh_token') {
      throw new OAuthError('unsupported_grant_type', 'Use authorization_code or refresh_token.');
    }
    const client = await this.clientsService.authenticate(body, authorization);
    if (!client.grantTypes.includes(grantType)) {
      throw new OAuthError('unauthorized_client', `This client is not registered for ${grantType}.`);
    }
    return grantType === 'authorization_code' ? this.exchangeCode(client, body) : this.refresh(client, body);
  }

  private async exchangeCode(client: OAuthClient, body: unknown): Promise<OAuthTokenResponse> {
    const code = param(body, 'code');
    const verifier = param(body, 'code_verifier');
    if (!code || !verifier) throw new OAuthError('invalid_request', 'code and code_verifier are required.');
    const invalid = new OAuthError('invalid_grant', 'The authorization code is invalid, expired or already used.');

    const record = await this.codes.findByHash(hashAccessToken(code));
    if (!record) throw invalid;
    const grant = await this.grants.findById(record.grantId);
    if (!grant || grant.clientRowId !== client.id) throw invalid;
    if (record.consumedAt) {
      // A code used twice: someone may have intercepted it — end what was issued with it (RFC 6749 §4.1.2).
      await this.endGrant(grant.id, 'authorization code replayed');
      throw invalid;
    }
    const now = new Date();
    if (record.expiresAt.getTime() <= now.getTime() || grant.revokedAt) throw invalid;
    const redirectUri = param(body, 'redirect_uri');
    if (redirectUri && redirectUri !== record.redirectUri) throw invalid;
    if (!verifyPkce(verifier, record.codeChallenge)) {
      throw new OAuthError('invalid_grant', 'PKCE verification failed (code_verifier does not match).');
    }
    this.assertResource(body, grant);
    if (!(await this.codes.consume(record.id, now))) {
      await this.endGrant(grant.id, 'authorization code replayed');
      throw invalid;
    }
    const tokens = await this.issueTokens(grant, client, now);
    await this.endOlderConnections(grant);
    return tokens;
  }

  /**
   * A new connection replaces the person's older ones to the same app and shop (connecting again, or allowing one
   * more permission), so no forgotten credentials stay valid.
   */
  private async endOlderConnections(grant: OAuthGrant): Promise<void> {
    const older = (await this.grants.listActiveForActor(grant.actorUserId)).filter(
      (g) => g.id !== grant.id && g.clientRowId === grant.clientRowId && g.shopId === grant.shopId,
    );
    for (const g of older) await this.endGrant(g.id, 'replaced by a new connection', 'info');
  }

  private async refresh(client: OAuthClient, body: unknown): Promise<OAuthTokenResponse> {
    const raw = param(body, 'refresh_token');
    if (!raw) throw new OAuthError('invalid_request', 'refresh_token is required.');
    const invalid = new OAuthError('invalid_grant', 'The refresh token is invalid or expired. Connect again.');

    const token = await this.tokens.findByHash(hashAccessToken(raw));
    if (token?.kind !== 'refresh') throw invalid;
    const grant = await this.grants.findById(token.grantId);
    if (!grant || grant.clientRowId !== client.id || grant.revokedAt || token.revokedAt) throw invalid;
    const now = new Date();
    if (token.expiresAt.getTime() <= now.getTime()) throw invalid;

    const requestedScopes = param(body, 'scope');
    if (requestedScopes && parseScopes(requestedScopes).some((s) => !grant.scopes.includes(s))) {
      throw new OAuthError('invalid_scope', 'A refresh can not add permissions. Connect again to change them.');
    }
    this.assertResource(body, grant);

    const rotated = token.rotatedAt ? false : await this.tokens.markRotated(token.id, now);
    if (!rotated) {
      // Already exchanged. Right after the first exchange this is a retried request; later it means the token was
      // copied — end the connection (OAuth 2.1 §4.3.1, refresh token rotation).
      const latest = token.rotatedAt ? token : await this.tokens.findByHash(token.tokenHash);
      const usedAt = latest?.rotatedAt?.getTime() ?? 0;
      if (latest?.revokedAt || now.getTime() - usedAt > REFRESH_REUSE_GRACE_MS) {
        await this.endGrant(grant.id, 'refresh token reused');
        throw invalid;
      }
    }
    return this.issueTokens(grant, client, now);
  }

  private assertResource(body: unknown, grant: OAuthGrant): void {
    const resource = param(body, 'resource');
    if (resource && canonicalUrl(resource) !== grant.resource) {
      throw new OAuthError('invalid_target', 'The token was not issued for that resource.');
    }
  }

  private async issueTokens(grant: OAuthGrant, client: OAuthClient, now: Date): Promise<OAuthTokenResponse> {
    const accessToken = randomSecret(OAUTH_TOKEN_PREFIX.access);
    const refreshToken = client.grantTypes.includes('refresh_token') ? randomSecret(OAUTH_TOKEN_PREFIX.refresh) : null;
    await this.tokens.createMany([
      {
        tokenHash: hashAccessToken(accessToken),
        kind: 'access',
        grantId: grant.id,
        expiresAt: new Date(now.getTime() + this.options.accessTokenTtlSeconds * 1000),
      },
      ...(refreshToken
        ? [
            {
              tokenHash: hashAccessToken(refreshToken),
              kind: 'refresh' as const,
              grantId: grant.id,
              expiresAt: new Date(now.getTime() + this.options.refreshTokenTtlSeconds * 1000),
            },
          ]
        : []),
    ]);
    await Promise.all([this.grants.touch(grant.id, now), this.clients.touch(client.id, now)]);
    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: this.options.accessTokenTtlSeconds,
      ...(refreshToken ? { refresh_token: refreshToken } : {}),
      scope: grant.scopes.join(' '),
    };
  }

  // ------------------------------------------------------------------ registration and revocation (client)

  register(body: unknown): Promise<Record<string, unknown>> {
    if (!this.options.enabled) {
      return Promise.reject(new OAuthError('temporarily_unavailable', 'Connecting apps is turned off.', 503));
    }
    return this.clientsService.register(body);
  }

  async revoke(body: unknown, authorization: string | undefined): Promise<void> {
    const client = await this.clientsService.authenticate(body, authorization);
    const raw = param(body, 'token');
    if (!raw) throw new OAuthError('invalid_request', 'token is required.');
    const token = await this.tokens.findByHash(hashAccessToken(raw));
    if (!token) return; // RFC 7009 §2.2: unknown tokens are not an error
    const grant = await this.grants.findById(token.grantId);
    if (!grant || grant.clientRowId !== client.id) return;
    if (token.kind === 'refresh') {
      await this.endGrant(grant.id, 'revoked by the client');
    } else {
      await this.tokens.revoke(token.id, new Date());
    }
  }

  // ------------------------------------------------------------------ resource server (MCP endpoint)

  async verifyAccessToken(token: string, resource: string): Promise<OAuthAccess | null> {
    if (!this.options.enabled || !token?.startsWith(OAUTH_TOKEN_PREFIX.access) || token.length > 200) return null;
    const record = await this.tokens.findByHash(hashAccessToken(token));
    const now = Date.now();
    if (record?.kind !== 'access' || record.revokedAt || record.expiresAt.getTime() <= now) return null;
    const grant = await this.grants.findById(record.grantId);
    if (!grant || grant.revokedAt || grant.resource !== canonicalUrl(resource)) return null;
    if (!grant.lastUsedAt || now - grant.lastUsedAt.getTime() > GRANT_TOUCH_INTERVAL_MS) {
      await this.grants.touch(grant.id, new Date(now));
    }
    return {
      grantId: grant.id,
      clientRowId: grant.clientRowId,
      clientName: grant.clientName,
      actorUserId: grant.actorUserId,
      shopId: grant.shopId,
      scopes: knownScopes(grant.scopes),
      resource: grant.resource,
    };
  }

  // ------------------------------------------------------------------ connections (signed-in person)

  async listConnections(actorUserId: string): Promise<OAuthConnection[]> {
    const grants = await this.grants.listActiveForActor(actorUserId);
    const shopNames = new Map<string, string | null>();
    const clientHosts = new Map<string, string | null>();
    await Promise.all([
      ...[...new Set(grants.map((g) => g.shopId))].map(async (id) => {
        shopNames.set(id, (await this.users.findById(id))?.businessName ?? null);
      }),
      ...[...new Set(grants.map((g) => g.clientRowId))].map(async (id) => {
        const client = await this.clients.findById(id);
        clientHosts.set(id, client ? hostOf(client.kind === 'cimd' ? client.clientId : client.redirectUris[0]) : null);
      }),
    ]);
    return grants.map((g) => ({
      id: g.id,
      clientName: g.clientName,
      clientHost: clientHosts.get(g.clientRowId) ?? null,
      shopId: g.shopId,
      shopName: shopNames.get(g.shopId) ?? null,
      scopes: knownScopes(g.scopes),
      createdAt: g.createdAt,
      lastUsedAt: g.lastUsedAt,
    }));
  }

  async disconnect(actorUserId: string, grantId: string): Promise<void> {
    const grant = await this.grants.findById(grantId);
    if (grant?.actorUserId !== actorUserId) throw new NotFoundException('Connection not found');
    await this.endGrant(grant.id, 'disconnected by the person');
  }

  // ------------------------------------------------------------------ helpers

  private async endGrant(grantId: string, reason: string, level: 'info' | 'warn' = 'warn'): Promise<void> {
    const now = new Date();
    await this.grants.revoke(grantId, now);
    await this.tokens.revokeForGrant(grantId, now);
    this.logger[level]({ grantId, reason }, 'OAuth connection ended');
  }

  private async clientOf(request: OAuthAuthorizationRequest): Promise<OAuthClient> {
    const client = await this.clients.findById(request.clientRowId);
    if (!client || client.clientId !== request.clientId || !client.redirectUris.includes(request.redirectUri)) {
      throw new BadRequestException(REQUEST_EXPIRED);
    }
    return client;
  }

  /** The consent screen's request is signed with a key derived from the login secret (a different audience too). */
  private requestKey(): string {
    return createHmac('sha256', this.usersAuth.secret)
      .update('byajbazaar:oauth-authorization-request:v1')
      .digest('base64url');
  }

  private signRequest(request: Omit<OAuthAuthorizationRequest, 'expiresAt'>): string {
    return this.jwt.sign(
      {
        c: request.clientRowId,
        cid: request.clientId,
        ru: request.redirectUri,
        cc: request.codeChallenge,
        sc: request.scopes,
        st: request.state,
        res: request.resource,
      },
      {
        secret: this.requestKey(),
        algorithm: 'HS256',
        audience: REQUEST_AUDIENCE,
        issuer: request.issuer,
        expiresIn: this.options.requestTtlSeconds,
      },
    );
  }

  private readRequest(token: string): OAuthAuthorizationRequest {
    let claims: RequestClaims;
    try {
      claims = this.jwt.verify<RequestClaims>(token, {
        secret: this.requestKey(),
        algorithms: ['HS256'],
        audience: REQUEST_AUDIENCE,
      });
    } catch {
      throw new BadRequestException(REQUEST_EXPIRED);
    }
    if (!claims?.c || !claims.cid || !claims.ru || !claims.cc || !claims.res || !claims.iss) {
      throw new BadRequestException(REQUEST_EXPIRED);
    }
    return {
      clientRowId: claims.c,
      clientId: claims.cid,
      redirectUri: claims.ru,
      codeChallenge: claims.cc,
      scopes: knownScopes(Array.isArray(claims.sc) ? claims.sc : []),
      state: claims.st ?? null,
      resource: claims.res,
      issuer: claims.iss,
      expiresAt: new Date(claims.exp * 1000),
    };
  }
}
