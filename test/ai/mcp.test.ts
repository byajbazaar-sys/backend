/**
 * ByajBazaar's MCP server (the ChatGPT plugin): which tools a connection sees, previews confirmed through
 * confirm_action, OAuth step-up for missing scopes, the shop's role and plan, label links — and real JSON-RPC
 * requests through the controller and the MCP SDK's Streamable HTTP transport (stateless, JSON responses).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assistant, SHOP, silentLogger, STAFF } from './fakes';
import { AiMcpController, AiMcpPrincipal, AiMcpServerFactory, AiMcpToolsService, IAiMcpAccess } from '../../src/ai/mcp';
import { oauthScopeIds, ROLE_PRESETS, scopedPermissions, scopeFor } from '../../src/application';

const RESOURCE = 'https://api.byajbazaar.test/api/v1/mcp';
const METADATA = 'https://api.byajbazaar.test/.well-known/oauth-protected-resource/api/v1/mcp';
const WEB = 'https://www.byajbazaar.test';

class FakeAccess implements IAiMcpAccess {
  enabled = true;
  plan: string | null = null;
  readonly principals = new Map<string, AiMcpPrincipal>();
  endpoints() {
    return { resource: RESOURCE, resourceMetadata: METADATA };
  }
  async authenticate(token: string) {
    return this.principals.get(token) ?? null;
  }
  async planProblem() {
    return this.plan;
  }
  scopeFor(module: string, level: 'view' | 'edit') {
    return scopeFor(module, level);
  }
  scopes() {
    return oauthScopeIds();
  }
  async profile() {
    return { shopName: 'Gupta Jewellers', personName: 'Ravi Gupta', email: 'ravi@example.com' };
  }
  webUrl(path: string) {
    return `${WEB}${path}`;
  }
}

function principal(
  scopes: string[],
  role: Record<string, string> = ROLE_PRESETS.owner,
  actorUserId = SHOP,
): AiMcpPrincipal {
  return {
    grantId: 'grant-1',
    clientName: 'ChatGPT',
    actor: {
      shopId: SHOP,
      actorUserId,
      shopRole: actorUserId === SHOP ? 'owner' : 'viewer',
      permissions: scopedPermissions({ ...role }, scopes),
      channel: 'mcp',
    },
    rolePermissions: { ...role },
    scopes,
  };
}

function world() {
  const a = assistant();
  const access = new FakeAccess();
  const tools = new AiMcpToolsService(a.config, a.registry, a.actionsService, a.actions, a.audit, access, silentLogger);
  const controller = new AiMcpController(access, new AiMcpServerFactory(tools), silentLogger);
  return { a, access, tools, controller };
}

const noRequest = {} as never;
const names = (tools: { name: string }[]) => tools.map((t) => t.name);

describe('MCP — tools a connection sees', () => {
  it('read scope only: reads and labels, no previews, no confirm', () => {
    const { tools } = world();
    const listed = names(tools.list(principal(['inventory:read'])));
    assert.ok(
      listed.includes('inventory_search') && listed.includes('labels_print') && listed.includes('inventory_summary'),
    );
    assert.ok(!listed.includes('inventory_create') && !listed.includes('confirm_action'));
    assert.ok(!listed.includes('customers_search') && !listed.includes('loans_create'));
    assert.ok(listed.includes('account_profile'));
  });

  it('write scope: previews plus confirm / cancel (write includes read)', () => {
    const { tools } = world();
    const listed = names(tools.list(principal(['inventory:write'])));
    for (const name of [
      'inventory_create',
      'inventory_update',
      'inventory_search',
      'confirm_action',
      'cancel_action',
    ]) {
      assert.ok(listed.includes(name), name);
    }
  });

  it('a viewer never sees writes, whatever the scopes say', () => {
    const { tools } = world();
    const listed = names(tools.list(principal(oauthScopeIds(), ROLE_PRESETS.viewer, STAFF)));
    assert.ok(listed.includes('inventory_search') && listed.includes('loans_search'));
    assert.ok(
      !listed.some((n) => /_create$|_record$|deposits_add|inventory_update|confirm_action/.test(n)),
      listed.join(),
    );
  });

  it('descriptors: securitySchemes (top level and _meta), honest annotations, status lines, profile tool', () => {
    const { tools } = world();
    const all = tools.list(principal(oauthScopeIds()));
    const search = all.find((t) => t.name === 'inventory_search')!;
    assert.deepEqual(search.securitySchemes, [{ type: 'oauth2', scopes: ['inventory:read'] }]);
    assert.deepEqual(search._meta.securitySchemes, search.securitySchemes);
    assert.equal(search.annotations.readOnlyHint, true);
    assert.equal(search.inputSchema.type, 'object');
    assert.equal(search.inputSchema.additionalProperties, false);
    assert.ok((search._meta['openai/toolInvocation/invoking'] as string).length <= 64);

    const create = all.find((t) => t.name === 'loans_create')!;
    assert.deepEqual(create.securitySchemes, [{ type: 'oauth2', scopes: ['loans:write'] }]);
    assert.equal(create.annotations.readOnlyHint, true, 'a preview saves nothing');
    assert.match(create.description, /confirm_action/);
    assert.doesNotMatch(create.description, /tap Confirm/);

    const confirm = all.find((t) => t.name === 'confirm_action')!;
    assert.equal(confirm.annotations.readOnlyHint, false, 'the only tool that changes data');
    assert.equal(confirm.annotations.idempotentHint, true);

    const profile = all.find((t) => t.name === 'account_profile')!;
    assert.equal(profile._meta['openai/profile'], true);
    assert.deepEqual(profile.outputSchema?.required, ['id']);
    assert.ok(!all.some((t) => t.name === 'knowledge_search'), 'not offered without a knowledge index');
  });
});

describe('MCP — calling tools', () => {
  it('a preview saves nothing; confirm_action saves it once; confirming again returns the same result', async () => {
    const { a, tools } = world();
    const p = principal(['inventory:write']);
    const preview = await tools.call(
      p,
      'inventory_create',
      { itemName: 'payal', metalType: 'SILVER', grossWeight: 5, purity: '70%' },
      noRequest,
    );
    const body = preview.structuredContent as {
      status: string;
      actionId: string;
      payloadHash: string;
      preview: { title: string };
    };
    assert.equal(body.status, 'awaiting_confirmation');
    assert.match(body.payloadHash, /^[0-9a-f]{64}$/);
    assert.equal(a.inventory.calls.filter((c) => c.method === 'create').length, 0, 'nothing saved before confirm');
    const stored = [...a.actions.rows.values()][0];
    assert.equal(stored.conversationId, null);
    assert.equal(stored.shopId, SHOP);
    assert.deepEqual(JSON.parse(preview.content[0].text), preview.structuredContent, 'same JSON as text');

    const done = await tools.call(
      p,
      'confirm_action',
      { actionId: body.actionId, payloadHash: body.payloadHash },
      noRequest,
    );
    assert.equal((done.structuredContent as { status: string }).status, 'completed', JSON.stringify(done));
    assert.match(
      String((done.structuredContent as { url?: string }).url),
      new RegExp(`^${WEB}/inventory/.+\\?shop=${SHOP}$`),
    );
    const again = await tools.call(
      p,
      'confirm_action',
      { actionId: body.actionId, payloadHash: body.payloadHash },
      noRequest,
    );
    assert.equal((again.structuredContent as { status: string }).status, 'completed');
    assert.equal(a.inventory.calls.filter((c) => c.method === 'create').length, 1, 'saved exactly once');
    assert.ok(
      a.activity.rows.some((r) => r.channel === 'mcp'),
      'the activity log names the MCP channel',
    );
  });

  it('confirm with a hash the user did not see is refused; cancel discards', async () => {
    const { a, tools } = world();
    const p = principal(['inventory:write']);
    const preview = await tools.call(
      p,
      'inventory_create',
      { itemName: 'Kada', metalType: 'GOLD', grossWeight: 9, purity: '22K' },
      noRequest,
    );
    const { actionId } = preview.structuredContent as { actionId: string };
    const bad = await tools.call(p, 'confirm_action', { actionId, payloadHash: 'f'.repeat(64) }, noRequest);
    assert.equal(bad.isError, true);
    assert.equal((bad.structuredContent as { error: string }).error, 'ai_action_changed');
    const cancelled = await tools.call(p, 'cancel_action', { actionId }, noRequest);
    assert.equal((cancelled.structuredContent as { status: string }).status, 'cancelled');
    assert.equal(a.inventory.calls.filter((c) => c.method === 'create').length, 0);
  });

  it('a missing scope answers with an OAuth challenge ChatGPT can act on', async () => {
    const { tools } = world();
    const result = await tools.call(
      principal(['inventory:read']),
      'inventory_create',
      { itemName: 'X', metalType: 'GOLD' },
      noRequest,
    );
    assert.equal(result.isError, true);
    assert.equal((result.structuredContent as { error: string }).error, 'insufficient_scope');
    const [challenge] = result._meta?.['mcp/www_authenticate'] as string[];
    assert.match(
      challenge,
      /^Bearer resource_metadata="[^"]+", error="insufficient_scope", scope="inventory:read inventory:write", error_description="[^"]+"$/,
    );
    assert.ok(challenge.includes(METADATA));
  });

  it('what the role forbids is refused without a challenge (connecting again would not help)', async () => {
    const { tools } = world();
    const result = await tools.call(
      principal(oauthScopeIds(), ROLE_PRESETS.viewer, STAFF),
      'inventory_create',
      { itemName: 'X', metalType: 'GOLD' },
      noRequest,
    );
    assert.equal((result.structuredContent as { error: string }).error, 'permission_denied');
    assert.equal(result._meta, undefined);
  });

  it("the shop's plan: tools explain it instead of working", async () => {
    const { tools, access } = world();
    access.plan = 'This shop’s plan has ended. Ask the shop owner to renew it to continue.';
    const result = await tools.call(principal(['inventory:read']), 'inventory_summary', {}, noRequest);
    assert.equal((result.structuredContent as { error: string }).error, 'plan_required');
  });

  it('labels_print gives an absolute print link that opens in the connected shop', async () => {
    const { a, tools } = world();
    a.inventory.add(SHOP, { itemName: 'Payal', metalType: 'SILVER', sku: 'AB-1' });
    const result = await tools.call(
      principal(['inventory:read']),
      'labels_print',
      { skus: ['AB-1'], copies: 2 },
      noRequest,
    );
    const body = result.structuredContent as { status: string; printUrl: string; instruction: string };
    assert.equal(body.status, 'ok', JSON.stringify(body));
    const url = new URL(body.printUrl);
    assert.equal(`${url.origin}${url.pathname}`, `${WEB}/inventory/label-designer`);
    assert.equal(url.searchParams.get('shop'), SHOP);
    assert.equal(url.searchParams.get('qty'), '2');
    assert.equal(url.searchParams.get('print'), '1');
    assert.match(body.instruction, /printUrl/);
  });

  it('unknown tools, injected shop ids and the profile', async () => {
    const { tools } = world();
    const p = principal(['inventory:read']);
    assert.equal((await tools.call(p, 'drop_tables', {}, noRequest)).isError, true);
    const injected = await tools.call(p, 'inventory_search', { text: 'payal', shopId: 'x' }, noRequest);
    assert.equal((injected.structuredContent as { error: string }).error, 'invalid_input', 'strict input: no shopId');
    const profile = await tools.call(p, 'account_profile', {}, noRequest);
    assert.deepEqual(profile.structuredContent, {
      id: `${SHOP}:${SHOP}`,
      name: 'Gupta Jewellers — Ravi Gupta',
      email: 'ravi@example.com',
      nickname: 'Gupta Jewellers',
    });
  });
});

// ------------------------------------------------------------------ HTTP: the controller + the SDK transport

class MockResponse {
  statusCode = 200;
  readonly headers: Record<string, string> = {};
  private readonly chunks: Buffer[] = [];
  headersSent = false;
  status(code: number) {
    this.statusCode = code;
    return this;
  }
  setHeader(key: string, value: string) {
    this.headers[key.toLowerCase()] = String(value);
    return this;
  }
  send(body: string) {
    this.chunks.push(Buffer.from(body));
    this.headersSent = true;
    return this;
  }
  end(body?: Buffer | string) {
    if (body) this.chunks.push(Buffer.from(body));
    this.headersSent = true;
    return this;
  }
  get text() {
    return Buffer.concat(this.chunks).toString('utf8');
  }
  get json() {
    return JSON.parse(this.text) as Record<string, any>;
  }
}

async function post(controller: AiMcpController, body: unknown, token?: string) {
  const raw = JSON.stringify(body);
  const req = {
    headers: {
      host: 'api.byajbazaar.test',
      'x-forwarded-proto': 'https',
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      'mcp-protocol-version': '2025-11-25',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body,
    rawBody: Buffer.from(raw),
  };
  const res = new MockResponse();
  await controller.post(req as never, res as never);
  return res;
}

const initialize = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test-client', version: '1.0.0' } },
};

describe('MCP — over HTTP', () => {
  it('no token: 401 with the RFC 9728 challenge (where to sign in, which scopes)', async () => {
    const { controller } = world();
    const res = await post(controller, initialize);
    assert.equal(res.statusCode, 401);
    assert.equal(
      res.headers['www-authenticate'],
      `Bearer resource_metadata="${METADATA}", scope="${oauthScopeIds().join(' ')}"`,
    );
    const bad = await post(controller, initialize, 'bba_not-a-token');
    assert.equal(bad.statusCode, 401);
    assert.match(bad.headers['www-authenticate'], /error="invalid_token"/);
  });

  it('initialize, tools/list and tools/call through the real transport (stateless JSON)', async () => {
    const { a, access, controller } = world();
    access.principals.set('bba_good', principal(['inventory:read']));
    a.inventory.add(SHOP, { itemName: 'Payal', metalType: 'SILVER', sku: 'AB-1' });

    const init = await post(controller, initialize, 'bba_good');
    assert.equal(init.statusCode, 200, init.text);
    assert.match(init.headers['content-type'], /application\/json/);
    assert.equal(init.headers['mcp-session-id'], undefined, 'stateless: no session');
    assert.equal(init.json.result.protocolVersion, '2025-11-25');
    assert.equal(init.json.result.serverInfo.name, 'byajbazaar');
    assert.ok(init.json.result.capabilities.tools);
    assert.match(init.json.result.instructions as string, /confirm_action/);

    const initialized = await post(controller, { jsonrpc: '2.0', method: 'notifications/initialized' }, 'bba_good');
    assert.equal(initialized.statusCode, 202);

    const list = await post(controller, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, 'bba_good');
    assert.equal(list.statusCode, 200, list.text);
    const listed = (list.json.result.tools as { name: string; securitySchemes: unknown }[]).map((t) => t.name);
    assert.ok(listed.includes('labels_print') && !listed.includes('inventory_create'));
    assert.ok(
      (list.json.result.tools as { securitySchemes?: unknown }[]).every((t) => Array.isArray(t.securitySchemes)),
    );

    const call = await post(
      controller,
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'labels_print', arguments: { skus: ['AB-1'] } } },
      'bba_good',
    );
    assert.equal(call.statusCode, 200, call.text);
    assert.equal(call.json.result.structuredContent.status, 'ok');
    assert.match(call.json.result.structuredContent.printUrl as string, /label-designer/);
  });

  it('GET and DELETE: 405 (no streams, no sessions)', () => {
    const { controller } = world();
    const res = new MockResponse();
    controller.get(res as never);
    assert.equal(res.statusCode, 405);
    assert.equal(res.headers.allow, 'POST');
  });

  it('MCP_ENABLED=false: the endpoint is off', async () => {
    const { controller, access } = world();
    access.enabled = false;
    assert.equal((await post(controller, initialize, 'bba_good')).statusCode, 404);
  });
});

describe('MCP — app_navigate for ChatGPT', () => {
  it('a precise, ChatGPT-specific description: a link from a fixed list, read-only, no in-app wording', () => {
    const { tools } = world();
    const nav = tools.list(principal(oauthScopeIds())).find((t) => t.name === 'app_navigate')!;
    assert.match(nav.description, /^Returns a link to one screen of the ByajBazaar web app/);
    assert.match(nav.description, /changes nothing/);
    assert.doesNotMatch(nav.description, /button|anything you cannot do/i);
    assert.equal(nav.title, 'Link to a ByajBazaar screen');
    assert.equal(nav.annotations.readOnlyHint, true);
    assert.equal(nav.annotations.destructiveHint, false);
    assert.equal(nav.annotations.openWorldHint, false);
  });
});
