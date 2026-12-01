/**
 * ByajBazaar's OAuth 2.1 authorization server for the MCP server (ChatGPT plugin): the ChatGPT flow end to end (CIMD
 * client, consent, PKCE, audience-bound tokens, refresh rotation), dynamic registration, and the security rules.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { BASE, CHATGPT, CHATGPT_REDIRECT, oauthWorld, OTHER, OWNER, RESOURCE, STAFF, WEB } from './oauth-fakes';
import {
  basicCredentials,
  canonicalUrl,
  isAllowedRedirectUri,
  OAuthError,
  oauthScopeIds,
  OAuthServerOptions,
  parseScopes,
  pkceS256,
  ROLE_PRESETS,
  scopedPermissions,
} from '../../src/application';
import { isBlockedAddress } from '../../src/infrastructure/oauth/blocked-address';

const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk_extra';
const ALL_SCOPES = oauthScopeIds();

type World = ReturnType<typeof oauthWorld>;

function authorizeQuery(overrides: Record<string, string | undefined> = {}) {
  return {
    response_type: 'code',
    client_id: CHATGPT,
    redirect_uri: CHATGPT_REDIRECT,
    code_challenge: pkceS256(VERIFIER),
    code_challenge_method: 'S256',
    state: 'state-123',
    scope: ALL_SCOPES.join(' '),
    resource: RESOURCE,
    ...overrides,
  };
}

/** authorize → consent request token (the web app's /oauth/consent?request=…). */
async function consentRequest(w: World, query = authorizeQuery()): Promise<string> {
  const outcome = await w.oauth.authorize(BASE, query);
  assert.ok('redirect' in outcome, JSON.stringify(outcome));
  const url = new URL(outcome.redirect);
  assert.equal(`${url.origin}${url.pathname}`, `${WEB}/oauth/consent`);
  return url.searchParams.get('request')!;
}

/** The whole ChatGPT connection: authorize, approve, exchange the code. */
async function connect(w: World, opts: { actor?: string; shop?: string; scopes?: string[] } = {}) {
  const request = await consentRequest(w);
  const redirect = new URL(
    await w.oauth.approve(opts.actor ?? OWNER, request, opts.shop ?? OWNER, opts.scopes ?? ALL_SCOPES),
  );
  const code = redirect.searchParams.get('code')!;
  const tokens = await w.oauth.token(
    {
      grant_type: 'authorization_code',
      code,
      code_verifier: VERIFIER,
      client_id: CHATGPT,
      redirect_uri: CHATGPT_REDIRECT,
      resource: RESOURCE,
    },
    undefined,
  );
  return { redirect, code, tokens };
}

const rejects = async (work: Promise<unknown>, code: string, status?: number) => {
  await assert.rejects(work, (err: unknown) => {
    assert.ok(err instanceof OAuthError, `expected OAuthError ${code}, got ${(err as Error)?.message}`);
    assert.equal(err.code, code);
    if (status) assert.equal(err.status, status);
    return true;
  });
};

describe('OAuth — discovery', () => {
  it('advertises what ChatGPT requires: S256, CIMD, iss in responses, the endpoints', () => {
    const { oauth } = oauthWorld();
    const as = oauth.authorizationServerMetadata(BASE);
    assert.equal(as.issuer, BASE);
    assert.deepEqual(as.code_challenge_methods_supported, ['S256']);
    assert.equal(as.client_id_metadata_document_supported, true);
    assert.equal(as.authorization_response_iss_parameter_supported, true);
    assert.ok((as.token_endpoint_auth_methods_supported as string[]).includes('none'));
    assert.equal(as.authorization_endpoint, `${BASE}/api/v1/oauth/authorize`);
    assert.equal(as.token_endpoint, `${BASE}/api/v1/oauth/token`);
    assert.equal(as.registration_endpoint, `${BASE}/api/v1/oauth/register`);
    const prm = oauth.protectedResourceMetadata(BASE);
    assert.equal(prm.resource, RESOURCE);
    assert.deepEqual(prm.authorization_servers, [BASE]);
    assert.deepEqual(prm.scopes_supported, ALL_SCOPES);
  });

  it('base URL: MCP_PUBLIC_URL wins; else the request’s scheme and Host', () => {
    const fromEnv = OAuthServerOptions.fromEnv({ MCP_PUBLIC_URL: 'https://www.byajbazaar.com/' } as NodeJS.ProcessEnv);
    assert.equal(fromEnv.baseUrl({ headers: { host: 'x.execute-api.amazonaws.com' } }), 'https://www.byajbazaar.com');
    const derived = OAuthServerOptions.fromEnv({} as NodeJS.ProcessEnv);
    assert.equal(
      derived.baseUrl({ headers: { host: 'Q79.execute-api.ap-south-1.amazonaws.com', 'x-forwarded-proto': 'https' } }),
      'https://q79.execute-api.ap-south-1.amazonaws.com',
    );
    assert.equal(derived.baseUrl({ headers: { host: 'evil.com/path' } }), 'http://localhost', 'odd hosts are refused');
    assert.equal(derived.enabled, true);
    assert.equal(OAuthServerOptions.fromEnv({ MCP_ENABLED: 'false' } as NodeJS.ProcessEnv).enabled, false);
    assert.equal(derived.accessTokenTtlSeconds, 3600);
    assert.equal(derived.resourceMetadataUrl(BASE), `${BASE}/.well-known/oauth-protected-resource/api/v1/mcp`);
  });
});

describe('OAuth — the ChatGPT connection (CIMD + PKCE)', () => {
  it('authorize → consent → code → audience-bound access token', async () => {
    const w = oauthWorld();
    const request = await consentRequest(w);
    const details = await w.oauth.consentDetails(request);
    assert.equal(details.client.name, 'ChatGPT');
    assert.equal(details.client.host, 'chatgpt.com');
    assert.equal(details.redirectHost, 'chatgpt.com');
    assert.deepEqual(
      details.scopes.map((s) => s.id),
      ALL_SCOPES,
    );
    const client = await w.clients.findByClientId(CHATGPT);
    assert.equal(client?.kind, 'cimd');
    assert.equal(client?.tokenEndpointAuthMethod, 'none', 'a public client, whatever its singular preference says');

    const redirect = new URL(await w.oauth.approve(OWNER, request, OWNER, ['inventory:read', 'inventory:write']));
    assert.equal(`${redirect.origin}${redirect.pathname}`, CHATGPT_REDIRECT);
    assert.equal(redirect.searchParams.get('state'), 'state-123');
    assert.equal(redirect.searchParams.get('iss'), BASE, 'RFC 9207 issuer');
    const code = redirect.searchParams.get('code')!;
    assert.match(code, /^bbc_/);
    assert.equal(w.grants.rows.size, 1);
    assert.ok(
      [...w.codes.rows.values()].every((c) => !c.codeHash.includes(code)),
      'only a hash is stored',
    );

    const tokens = await w.oauth.token(
      {
        grant_type: 'authorization_code',
        code,
        code_verifier: VERIFIER,
        client_id: CHATGPT,
        redirect_uri: CHATGPT_REDIRECT,
        resource: RESOURCE,
      },
      undefined,
    );
    assert.equal(tokens.token_type, 'Bearer');
    assert.equal(tokens.expires_in, 3600);
    assert.equal(tokens.scope, 'inventory:read inventory:write');
    assert.match(tokens.access_token, /^bba_/);
    assert.match(tokens.refresh_token!, /^bbr_/);

    const access = await w.oauth.verifyAccessToken(tokens.access_token, RESOURCE);
    assert.deepEqual(
      { actor: access?.actorUserId, shop: access?.shopId, scopes: access?.scopes },
      { actor: OWNER, shop: OWNER, scopes: ['inventory:read', 'inventory:write'] },
    );
    assert.equal(
      await w.oauth.verifyAccessToken(tokens.access_token, 'https://other.example/api/v1/mcp'),
      null,
      'audience',
    );
    assert.equal(
      await w.oauth.verifyAccessToken(tokens.refresh_token!, RESOURCE),
      null,
      'a refresh token is no access token',
    );
    const [grant] = w.grants.rows.values();
    assert.ok(grant.activatedAt, 'the connection is active once a token was issued');
    assert.equal((await w.oauth.listConnections(OWNER))[0].shopName, 'Gupta Jewellers');
  });

  it('caches the metadata document (fetched once)', async () => {
    const w = oauthWorld();
    await consentRequest(w);
    await consentRequest(w);
    assert.equal(w.fetcher.fetched, 1);
  });

  it('a wrong code_verifier fails without burning the code; a replayed code ends the connection', async () => {
    const w = oauthWorld();
    const request = await consentRequest(w);
    const code = new URL(await w.oauth.approve(OWNER, request, OWNER, ALL_SCOPES)).searchParams.get('code')!;
    const exchange = (verifier: string) =>
      w.oauth.token({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: CHATGPT }, undefined);
    await rejects(exchange('x'.repeat(50)), 'invalid_grant');
    const tokens = await exchange(VERIFIER);
    await rejects(exchange(VERIFIER), 'invalid_grant');
    assert.equal(
      await w.oauth.verifyAccessToken(tokens.access_token, RESOURCE),
      null,
      'replay revoked what the code gave',
    );
  });

  it('refresh tokens rotate; a retry right away works; reuse later ends the connection', async () => {
    const w = oauthWorld();
    const { tokens } = await connect(w);
    const refresh = (token: string) =>
      w.oauth.token({ grant_type: 'refresh_token', refresh_token: token, client_id: CHATGPT }, undefined);

    const second = await refresh(tokens.refresh_token!);
    assert.notEqual(second.refresh_token, tokens.refresh_token);
    const retried = await refresh(tokens.refresh_token!);
    assert.ok(retried.access_token, 'a retry within the grace window is not treated as theft');

    // An hour later the first token comes back: stolen.
    const old = [...w.tokens.rows.values()].find((t) => t.kind === 'refresh' && t.rotatedAt)!;
    old.rotatedAt = new Date(Date.now() - 60 * 60_000);
    await rejects(refresh(tokens.refresh_token!), 'invalid_grant');
    assert.equal(await w.oauth.verifyAccessToken(second.access_token, RESOURCE), null, 'everything of the grant ended');
    await rejects(refresh(second.refresh_token!), 'invalid_grant');
  });

  it('refresh can not add scopes, and only the client that owns the token may use it', async () => {
    const w = oauthWorld();
    const { tokens } = await connect(w, { scopes: ['inventory:read'] });
    await rejects(
      w.oauth.token(
        { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: CHATGPT, scope: 'loans:write' },
        undefined,
      ),
      'invalid_scope',
    );
    const other = await w.oauth.register({
      redirect_uris: ['https://evil.example/cb'],
      token_endpoint_auth_method: 'none',
    });
    await rejects(
      w.oauth.token(
        { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: other.client_id },
        undefined,
      ),
      'invalid_grant',
    );
  });

  it('revoking the refresh token (RFC 7009) or disconnecting ends the connection', async () => {
    const w = oauthWorld();
    const first = await connect(w);
    await w.oauth.revoke({ token: first.tokens.refresh_token, client_id: CHATGPT }, undefined);
    assert.equal(await w.oauth.verifyAccessToken(first.tokens.access_token, RESOURCE), null);
    await w.oauth.revoke({ token: 'bbr_unknown', client_id: CHATGPT }, undefined); // unknown: no error

    const second = await connect(w);
    const [connection] = await w.oauth.listConnections(OWNER);
    await assert.rejects(w.oauth.disconnect(STAFF, connection.id), /not found/i, 'only the person who connected it');
    await w.oauth.disconnect(OWNER, connection.id);
    assert.equal(await w.oauth.verifyAccessToken(second.tokens.access_token, RESOURCE), null);
    assert.deepEqual(await w.oauth.listConnections(OWNER), []);
  });
});

describe('OAuth — connections', () => {
  it('connecting again replaces the older connection to the same app and shop', async () => {
    const w = oauthWorld();
    const first = await connect(w, { scopes: ['inventory:read'] });
    const second = await connect(w, { scopes: ['inventory:read', 'inventory:write'] });
    assert.equal(await w.oauth.verifyAccessToken(first.tokens.access_token, RESOURCE), null, 'the old one ended');
    assert.ok(await w.oauth.verifyAccessToken(second.tokens.access_token, RESOURCE));
    const list = await w.oauth.listConnections(OWNER);
    assert.equal(list.length, 1);
    assert.deepEqual(list[0].scopes, ['inventory:read', 'inventory:write']);
  });

  it("another person's connection to the same shop is not replaced", async () => {
    const w = oauthWorld();
    const staff = await connect(w, { actor: STAFF, shop: OWNER, scopes: ['inventory:read'] });
    const owner = await connect(w, { actor: OWNER, shop: OWNER, scopes: ['inventory:read'] });
    assert.ok(await w.oauth.verifyAccessToken(staff.tokens.access_token, RESOURCE), 'the staff member keeps theirs');
    assert.ok(await w.oauth.verifyAccessToken(owner.tokens.access_token, RESOURCE));
  });

  it('only a metadata-document client (ChatGPT) is shown as verified', async () => {
    const w = oauthWorld();
    const chatgpt = await w.oauth.consentDetails(await consentRequest(w));
    assert.equal(chatgpt.client.verified, true);
    assert.equal(chatgpt.client.host, 'chatgpt.com');
    const fake = await w.oauth.register({
      client_name: 'ChatGPT',
      client_uri: 'https://chatgpt.com',
      redirect_uris: ['https://evil.example/cb'],
      token_endpoint_auth_method: 'none',
    });
    const request = await consentRequest(
      w,
      authorizeQuery({ client_id: fake.client_id as string, redirect_uri: 'https://evil.example/cb' }),
    );
    const details = await w.oauth.consentDetails(request);
    assert.equal(details.client.verified, false, 'a registered app only claims its name');
    assert.equal(details.client.host, null, 'its claimed URI is not shown as its identity');
    assert.equal(details.redirectHost, 'evil.example', 'where the code would go is shown');
  });
});

describe('OAuth — consent rules', () => {
  it('scopes never exceed the role: a viewer gets read scopes only', async () => {
    const w = oauthWorld();
    const { tokens } = await connect(w, { actor: STAFF, shop: OWNER, scopes: ['inventory:read', 'inventory:write'] });
    assert.equal(tokens.scope, 'inventory:read');
    const request = await consentRequest(w);
    await assert.rejects(w.oauth.approve(STAFF, request, OWNER, ['loans:write']), /at least one permission/i);
  });

  it('a shop the person has no access to is refused', async () => {
    const w = oauthWorld();
    const request = await consentRequest(w);
    await assert.rejects(w.oauth.approve(STAFF, request, OTHER, ALL_SCOPES), /access to that shop/i);
  });

  it('only scopes that were asked for are granted', async () => {
    const w = oauthWorld();
    const request = await consentRequest(w, authorizeQuery({ scope: 'inventory:read' }));
    const code = new URL(await w.oauth.approve(OWNER, request, OWNER, ALL_SCOPES)).searchParams.get('code')!;
    const tokens = await w.oauth.token(
      { grant_type: 'authorization_code', code, code_verifier: VERIFIER, client_id: CHATGPT },
      undefined,
    );
    assert.equal(tokens.scope, 'inventory:read');
  });

  it('a tampered or foreign request token is refused', async () => {
    const w = oauthWorld();
    const request = await consentRequest(w);
    const tampered = `${request.slice(0, -4)}AAAA`;
    await assert.rejects(w.oauth.consentDetails(tampered), /expired/i);
    await assert.rejects(w.oauth.approve(OWNER, 'eyJhbGciOiJIUzI1NiJ9.e30.x', OWNER, ALL_SCOPES), /expired/i);
  });

  it('deny sends access_denied back with state and iss', async () => {
    const w = oauthWorld();
    const url = new URL(await w.oauth.deny(await consentRequest(w)));
    assert.equal(url.searchParams.get('error'), 'access_denied');
    assert.equal(url.searchParams.get('state'), 'state-123');
    assert.equal(url.searchParams.get('iss'), BASE);
  });
});

describe('OAuth — authorization errors', () => {
  it('unknown client or a redirect address it did not register: an error page, never a redirect', async () => {
    const w = oauthWorld();
    const unknown = await w.oauth.authorize(BASE, authorizeQuery({ client_id: 'bbcl_nope' }));
    assert.ok('errorPage' in unknown);
    const elsewhere = await w.oauth.authorize(BASE, authorizeQuery({ redirect_uri: 'https://evil.example/cb' }));
    assert.ok('errorPage' in elsewhere);

    const fresh = oauthWorld(); // nothing cached yet
    fresh.fetcher.documents.delete(CHATGPT);
    assert.ok('errorPage' in (await fresh.oauth.authorize(BASE, authorizeQuery())), 'unreachable metadata document');
    // Once cached, a document stays usable while the client's site is briefly down (it was fetched above).
    w.fetcher.documents.delete(CHATGPT);
    const cached = await w.clients.findByClientId(CHATGPT);
    cached!.metadataExpiresAt = new Date(Date.now() - 60_000);
    assert.ok(
      'redirect' in (await w.oauth.authorize(BASE, authorizeQuery())),
      'stale cache is used when the fetch fails',
    );
  });

  it('missing PKCE, another resource or response type: back to the client with error, state and iss', async () => {
    const w = oauthWorld();
    const cases: [Record<string, string | undefined>, string][] = [
      [{ code_challenge: undefined }, 'invalid_request'],
      [{ code_challenge_method: 'plain' }, 'invalid_request'],
      [{ resource: 'https://other.example/mcp' }, 'invalid_target'],
      [{ response_type: 'token' }, 'unsupported_response_type'],
    ];
    for (const [overrides, error] of cases) {
      const outcome = await w.oauth.authorize(BASE, authorizeQuery(overrides));
      assert.ok('redirect' in outcome);
      const url = new URL(outcome.redirect);
      assert.equal(`${url.origin}${url.pathname}`, CHATGPT_REDIRECT);
      assert.equal(url.searchParams.get('error'), error);
      assert.equal(url.searchParams.get('state'), 'state-123');
      assert.equal(url.searchParams.get('iss'), BASE);
    }
  });

  it('CIMD documents must name their own client_id and allow public-client (PKCE) token exchange', async () => {
    const w = oauthWorld();
    w.fetcher.documents.set('https://a.example/client.json', {
      client_id: 'https://b.example/client.json',
      redirect_uris: ['https://a.example/cb'],
    });
    w.fetcher.documents.set('https://c.example/client.json', {
      client_id: 'https://c.example/client.json',
      redirect_uris: ['https://c.example/cb'],
      token_endpoint_auth_method: 'private_key_jwt',
    });
    for (const id of ['https://a.example/client.json', 'https://c.example/client.json']) {
      const outcome = await w.oauth.authorize(BASE, authorizeQuery({ client_id: id, redirect_uri: undefined }));
      assert.ok('errorPage' in outcome, id);
    }
  });
});

describe('OAuth — dynamic client registration (RFC 7591)', () => {
  it('public clients get no secret; confidential ones must authenticate with it', async () => {
    const w = oauthWorld();
    const pub = await w.oauth.register({
      client_name: 'Inspector',
      redirect_uris: ['http://localhost:6274/oauth/callback'],
      token_endpoint_auth_method: 'none',
    });
    assert.match(pub.client_id as string, /^bbcl_/);
    assert.equal(pub.client_secret, undefined);

    const conf = await w.oauth.register({
      client_name: 'Claude',
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
    });
    assert.equal(conf.token_endpoint_auth_method, 'client_secret_basic', 'the RFC 7591 default');
    assert.match(conf.client_secret as string, /^bbs_/);
    const basic = (id: unknown, secret: string) =>
      `Basic ${Buffer.from(`${id as string}:${secret}`).toString('base64')}`;
    await rejects(
      w.oauth.token({ grant_type: 'refresh_token', refresh_token: 'bbr_x' }, basic(conf.client_id, 'wrong')),
      'invalid_client',
      401,
    );
    await rejects(
      w.oauth.token({ grant_type: 'refresh_token', refresh_token: 'bbr_x', client_id: conf.client_id }, undefined),
      'invalid_client',
      401,
    );
    // Right secret (basic or post): past client authentication, now the grant itself is checked.
    await rejects(
      w.oauth.token(
        { grant_type: 'refresh_token', refresh_token: 'bbr_x' },
        basic(conf.client_id, conf.client_secret as string),
      ),
      'invalid_grant',
    );
    await rejects(
      w.oauth.token(
        {
          grant_type: 'refresh_token',
          refresh_token: 'bbr_x',
          client_id: conf.client_id,
          client_secret: conf.client_secret,
        },
        undefined,
      ),
      'invalid_grant',
    );
    await rejects(
      w.oauth.token(
        { grant_type: 'refresh_token', refresh_token: 'bbr_x', client_id: pub.client_id, client_secret: 's' },
        undefined,
      ),
      'invalid_client',
    );
  });

  it('refuses unsafe redirect addresses and unknown grant types', async () => {
    const w = oauthWorld();
    await rejects(w.oauth.register({ redirect_uris: ['http://evil.example/cb'] }), 'invalid_redirect_uri');
    await rejects(w.oauth.register({ redirect_uris: ['javascript:alert(1)'] }), 'invalid_redirect_uri');
    await rejects(w.oauth.register({ redirect_uris: [] }), 'invalid_redirect_uri');
    await rejects(
      w.oauth.register({ redirect_uris: ['https://ok.example/cb'], grant_types: ['client_credentials'] }),
      'invalid_client_metadata',
    );
  });

  it('a registered client completes the flow too', async () => {
    const w = oauthWorld();
    const client = await w.oauth.register({
      redirect_uris: ['http://127.0.0.1:33418/callback'],
      token_endpoint_auth_method: 'none',
    });
    const outcome = await w.oauth.authorize(
      BASE,
      authorizeQuery({ client_id: client.client_id as string, redirect_uri: 'http://127.0.0.1:33418/callback' }),
    );
    assert.ok('redirect' in outcome);
  });

  it('turned off (MCP_ENABLED=false): no registration, no tokens, no consent', async () => {
    const w = oauthWorld({ enabled: false });
    await rejects(w.oauth.register({ redirect_uris: ['https://ok.example/cb'] }), 'temporarily_unavailable', 503);
    await rejects(w.oauth.token({ grant_type: 'authorization_code' }, undefined), 'temporarily_unavailable', 503);
    assert.ok('errorPage' in (await w.oauth.authorize(BASE, authorizeQuery())));
  });
});

describe('OAuth — helpers', () => {
  it('scopedPermissions: scopes narrow the role, write includes read, nothing else is granted', () => {
    const owner = scopedPermissions({ ...ROLE_PRESETS.owner }, ['inventory:write', 'loans:read']);
    assert.equal(owner.inventory, 'edit');
    assert.equal(owner.loans, 'view');
    assert.equal(owner.customers, 'none');
    assert.equal(owner.billing, 'none');
    const viewer = scopedPermissions({ ...ROLE_PRESETS.viewer }, ['inventory:write']);
    assert.equal(viewer.inventory, 'view', 'never more than the role');
  });

  it('redirect URIs, scopes, URLs and Basic credentials', () => {
    assert.ok(isAllowedRedirectUri('https://chatgpt.com/connector_platform_oauth_redirect'));
    assert.ok(isAllowedRedirectUri('http://localhost:6274/oauth/callback'));
    assert.ok(isAllowedRedirectUri('cursor://anysphere.cursor-mcp/oauth/callback'));
    assert.ok(!isAllowedRedirectUri('http://example.com/cb'));
    assert.ok(!isAllowedRedirectUri('https://example.com/cb#frag'));
    assert.ok(!isAllowedRedirectUri('data:text/html,hi'));
    assert.deepEqual(parseScopes('loans:read openid inventory:read loans:read'), ['inventory:read', 'loans:read']);
    assert.equal(canonicalUrl('HTTPS://Api.Example.com:443/api/v1/mcp/'), 'https://api.example.com/api/v1/mcp');
    assert.equal(canonicalUrl('https://a.example/x#y'), null);
    assert.deepEqual(basicCredentials(`Basic ${Buffer.from('id%3A1:s%20x').toString('base64')}`), {
      clientId: 'id:1',
      secret: 's x',
    });
  });
});

describe('OAuth — metadata document fetch guard', () => {
  it('public IPv4 / IPv6 hosts (chatgpt.com) are allowed; private, loopback and mapped addresses are not', () => {
    assert.equal(isBlockedAddress('104.18.32.47', 4), false, 'Cloudflare IPv4 (chatgpt.com)');
    assert.equal(isBlockedAddress('172.64.155.209', 4), false);
    assert.equal(isBlockedAddress('2606:4700:90d2:7cbc:c29e:0:5ff2:75c4', 6), false);
    for (const [address, family] of [
      ['127.0.0.1', 4],
      ['10.1.2.3', 4],
      ['172.16.0.1', 4],
      ['192.168.1.1', 4],
      ['169.254.169.254', 4],
      ['::1', 6],
      ['fd00::1', 6],
      ['fe80::1', 6],
      ['::ffff:127.0.0.1', 6],
      ['::ffff:104.18.32.47', 6],
    ] as const) {
      assert.equal(isBlockedAddress(address, family), true, address);
    }
  });
});
