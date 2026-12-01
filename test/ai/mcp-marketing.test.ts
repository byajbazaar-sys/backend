/**
 * Marketing over MCP (the ChatGPT plugin): the shop's finished photos / reels, Instagram posts, music tracks and
 * captions; AI photoshoots and reels started from stock items; posts scheduled (optionally with music) and cancelled —
 * every change a preview until confirm_action. Marketing tools are MCP-only (never offered in the app's assistant),
 * need the marketing scopes, and are checked again when confirmed.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';

import { assistant, SHOP, silentLogger, STAFF } from './fakes';
import {
  AiCaption,
  AiInstagramStatus,
  AiMarketingMedia,
  AiMarketingMediaRef,
  AiMarketingPost,
  AiMarketingWork,
  AiMusicTrack,
  AiPostMusic,
  AiPostOptions,
  AiScheduledPostInput,
  IAiMarketingGateway,
} from '../../src/ai/application';
import { AiMcpPrincipal, AiMcpToolsService, IAiMcpAccess } from '../../src/ai/mcp';
import { oauthScopeIds, ROLE_PRESETS, scopedPermissions, scopeFor } from '../../src/application';

const WEB = 'https://www.byajbazaar.test';
const CAMPAIGN = randomUUID();
const SHOOT = randomUUID();
const MUSIC_REEL = randomUUID();
const ITEM = randomUUID();
const TRACK = randomUUID();

class FakeAccess implements IAiMcpAccess {
  enabled = true;
  endpoints() {
    return { resource: 'https://api.test/api/v1/mcp', resourceMetadata: 'https://api.test/.well-known/x' };
  }
  async authenticate() {
    return null;
  }
  async planProblem() {
    return null;
  }
  scopeFor(module: string, level: 'view' | 'edit') {
    return scopeFor(module, level);
  }
  scopes() {
    return oauthScopeIds();
  }
  async profile() {
    return { shopName: 'Gupta Jewellers', personName: 'Ravi', email: null };
  }
  webUrl(path: string) {
    return `${WEB}${path}`;
  }
}

const ref = (
  sourceType: AiMarketingMediaRef['sourceType'],
  sourceId: string,
  mediaType: 'IMAGE' | 'REEL',
  i?: number,
) => ({ sourceType, sourceId, mediaType, ...(i === undefined ? {} : { sourceIndex: i }) }) as AiMarketingMediaRef;
const keyOf = (r: AiMarketingMediaRef) => `${r.sourceType}:${r.sourceId}:${r.mediaType}:${r.sourceIndex ?? ''}`;

class MemoryMarketing implements IAiMarketingGateway {
  instagramStatus: AiInstagramStatus = { connected: true, username: 'guptajewellers', requiresReconnect: false };
  readonly media: AiMarketingMedia[] = [];
  readonly working: AiMarketingWork[] = [
    {
      kind: 'reel',
      id: randomUUID(),
      title: 'Kundan set',
      status: 'RENDERING',
      progress: 40,
      inventoryItemId: ITEM,
      error: null,
    },
  ];
  readonly tracks: AiMusicTrack[] = [{ id: TRACK, name: 'Shehnai.mp3', durationSeconds: 120 }];
  readonly postsList: AiMarketingPost[] = [];
  readonly calls: { method: string; shopId: string; args: unknown }[] = [];

  constructor() {
    const media = (r: AiMarketingMediaRef, title: string, subtitle: string, item: string | null, at: string) =>
      this.media.push({
        key: keyOf(r),
        ref: r,
        title,
        subtitle,
        inventoryItemId: item,
        thumbnailUrl: 'https://files.test/t.jpg',
        videoUrl: r.mediaType === 'REEL' ? 'https://files.test/v.mp4' : null,
        createdAt: at,
      });
    media(ref('photoshoot', SHOOT, 'IMAGE', 0), 'Gold bangle', 'Photo 1', ITEM, '2026-11-30T10:00:00.000Z');
    media(ref('photoshoot', SHOOT, 'IMAGE', 1), 'Gold bangle', 'Photo 2', ITEM, '2026-11-30T10:00:00.000Z');
    media(ref('campaign', CAMPAIGN, 'REEL', 2), 'Silver payal', 'Reel · scene 3', null, '2026-11-29T10:00:00.000Z');
    media(
      ref('imageReel', MUSIC_REEL, 'REEL'),
      'Bridal slideshow',
      'Slideshow · music',
      null,
      '2026-11-28T10:00:00.000Z',
    );
  }

  async library(shopId: string) {
    this.calls.push({ method: 'library', shopId, args: null });
    return { media: this.media, working: this.working };
  }
  async instagram() {
    return this.instagramStatus;
  }
  async posts(shopId: string) {
    this.calls.push({ method: 'posts', shopId, args: null });
    return this.postsList;
  }
  async musicTracks() {
    return this.tracks;
  }
  async caption(shopId: string, input: unknown): Promise<AiCaption> {
    this.calls.push({ method: 'caption', shopId, args: input });
    return { text: 'Shine bright ✨\n\n#gold #bangle', occasion: null, source: 'ai' };
  }
  async createPhotoshoots(shopId: string, input: { inventoryItemIds: string[] }) {
    this.calls.push({ method: 'createPhotoshoots', shopId, args: input });
    return input.inventoryItemIds.map((id) => ({ id: randomUUID(), title: `Shoot ${id.slice(0, 4)}` }));
  }
  async createReels(shopId: string, input: { inventoryItemIds: string[] }) {
    this.calls.push({ method: 'createReels', shopId, args: input });
    return input.inventoryItemIds.map(() => ({ id: randomUUID(), title: 'Reel' }));
  }
  async schedule(
    shopId: string,
    input: { posts: AiScheduledPostInput[]; options?: AiPostOptions; music?: AiPostMusic },
  ) {
    this.calls.push({ method: 'schedule', shopId, args: input });
    return input.posts.map((p) => {
      const post: AiMarketingPost = {
        id: randomUUID(),
        status: 'SCHEDULED',
        mediaType: input.music || p.items[0].mediaType === 'REEL' ? 'REEL' : p.items.length > 1 ? 'CAROUSEL' : 'IMAGE',
        title: 'Post',
        caption: p.caption,
        scheduledAt: p.scheduledAt,
        publishedAt: null,
        error: null,
        warning: null,
        items: p.items,
      };
      this.postsList.push(post);
      return post;
    });
  }
  async cancelPost(shopId: string, postId: string) {
    this.calls.push({ method: 'cancelPost', shopId, args: postId });
    const post = this.postsList.find((p) => p.id === postId);
    if (post) post.status = 'CANCELLED';
  }
  writes() {
    return this.calls.filter((c) => !['library', 'posts', 'caption'].includes(c.method));
  }
}

function principal(scopes: string[], role: Record<string, string> = ROLE_PRESETS.owner, actor = SHOP): AiMcpPrincipal {
  return {
    grantId: 'grant-1',
    clientName: 'ChatGPT',
    actor: {
      shopId: SHOP,
      actorUserId: actor,
      shopRole: actor === SHOP ? 'owner' : 'viewer',
      permissions: scopedPermissions({ ...role }, scopes),
      channel: 'mcp',
    },
    rolePermissions: { ...role },
    scopes,
  };
}

function world() {
  const marketing = new MemoryMarketing();
  const a = assistant({ marketing });
  const tools = new AiMcpToolsService(
    a.config,
    a.registry,
    a.actionsService,
    a.actions,
    a.audit,
    new FakeAccess(),
    silentLogger,
  );
  return { a, marketing, tools };
}

const noRequest = {} as never;
const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
/** The structured result of a marketing tool call, as these tests read it. */
interface Result {
  status: string;
  error?: string;
  message: string;
  summary: string;
  url?: string;
  actionId?: string;
  payloadHash?: string;
  preview: { title: string; summary: string; fields: { value: string }[]; warnings: string[] };
  data: {
    total: number;
    media: AiMarketingMedia[];
    inProgress: AiMarketingWork[];
    posts: { scheduledAt: string; caption: string }[];
    instagram: AiInstagramStatus;
    caption: string;
  };
}
const sc = (r: { structuredContent: Record<string, unknown> }) => r.structuredContent as unknown as Result;
const WRITE = ['marketing:write'];
const MARKETING_TOOLS = [
  'marketing_library',
  'marketing_posts',
  'marketing_music_tracks',
  'marketing_caption_write',
  'marketing_photoshoot_create',
  'marketing_reel_create',
  'marketing_post_schedule',
  'marketing_post_cancel',
];

async function confirm(tools: AiMcpToolsService, p: AiMcpPrincipal, preview: Result) {
  return sc(
    await tools.call(p, 'confirm_action', { actionId: preview.actionId, payloadHash: preview.payloadHash }, noRequest),
  );
}

describe('MCP marketing — which tools a connection sees', () => {
  it('marketing:read lists the reads; marketing:write adds previews and confirm', () => {
    const { tools } = world();
    const read = tools.list(principal(['marketing:read'])).map((t) => t.name);
    for (const n of MARKETING_TOOLS.slice(0, 4)) assert.ok(read.includes(n), n);
    for (const n of MARKETING_TOOLS.slice(4)) assert.ok(!read.includes(n), n);
    assert.ok(!read.includes('confirm_action'));

    const write = tools.list(principal(WRITE)).map((t) => t.name);
    for (const n of [...MARKETING_TOOLS, 'confirm_action', 'cancel_action']) assert.ok(write.includes(n), n);
    assert.ok(!write.includes('inventory_search'), 'other modules need their own scopes');
  });

  it('descriptors: scopes, honest annotations (confirm can cancel and post publicly), short status lines', () => {
    const { tools } = world();
    const all = tools.list(principal(oauthScopeIds()));
    const schedule = all.find((t) => t.name === 'marketing_post_schedule')!;
    assert.deepEqual(schedule.securitySchemes, [{ type: 'oauth2', scopes: ['marketing:write'] }]);
    assert.equal(schedule.annotations.readOnlyHint, true, 'a preview saves nothing');
    assert.match(schedule.description, /confirm_action/);
    const library = all.find((t) => t.name === 'marketing_library')!;
    assert.deepEqual(library.securitySchemes, [{ type: 'oauth2', scopes: ['marketing:read'] }]);
    for (const t of all) {
      assert.equal(typeof t.annotations.readOnlyHint, 'boolean');
      assert.equal(typeof t.annotations.destructiveHint, 'boolean');
      assert.equal(typeof t.annotations.openWorldHint, 'boolean');
      assert.ok((t._meta['openai/toolInvocation/invoking'] as string).length <= 64, t.name);
      assert.ok(t.description.length > 20, t.name);
    }
    const confirmTool = all.find((t) => t.name === 'confirm_action')!;
    assert.equal(confirmTool.annotations.readOnlyHint, false);
    assert.equal(confirmTool.annotations.destructiveHint, true);
    assert.equal(confirmTool.annotations.openWorldHint, true);
  });

  it('a staff / viewer role without marketing edit never sees the marketing writes', () => {
    const { tools } = world();
    const listed = tools.list(principal(oauthScopeIds(), ROLE_PRESETS.viewer, STAFF)).map((t) => t.name);
    assert.ok(!listed.some((n) => /^marketing_(photoshoot|reel|post_schedule|post_cancel)/.test(n)), listed.join());
  });

  it('marketing tools are never offered to the in-app assistant', () => {
    const { a } = world();
    const actor = principal(oauthScopeIds()).actor;
    const inApp = a.registry.forActor(actor).map((t) => t.action);
    assert.ok(!inApp.some((x) => x.startsWith('marketing.')), inApp.join());
    assert.ok(inApp.includes('inventory.search'));
  });

  it('without the marketing scope, a call answers with an OAuth step-up for it', async () => {
    const { tools } = world();
    const result = await tools.call(principal(['inventory:read']), 'marketing_library', {}, noRequest);
    assert.equal(result.isError, true);
    assert.equal(sc(result).error, 'insufficient_scope');
    assert.match(
      String((result._meta?.['mcp/www_authenticate'] as string[])[0]),
      /scope="inventory:read marketing:read"/,
    );
  });
});

describe('MCP marketing — reading', () => {
  it('library: refs to schedule, filters by kind, item and words, plus work in progress and a link', async () => {
    const { tools } = world();
    const p = principal(['marketing:read']);
    const all = sc(await tools.call(p, 'marketing_library', {}, noRequest));
    assert.equal(all.status, 'ok');
    assert.equal(all.data.total, 4);
    assert.deepEqual(all.data.media[0].ref, {
      sourceType: 'photoshoot',
      sourceId: SHOOT,
      sourceIndex: 0,
      mediaType: 'IMAGE',
    });
    assert.equal(all.data.inProgress[0].status, 'RENDERING');
    assert.equal(all.url, `${WEB}/marketing?section=library&shop=${SHOP}`);

    const reels = sc(await tools.call(p, 'marketing_library', { kind: 'reel' }, noRequest));
    assert.deepEqual(
      reels.data.media.map((m: AiMarketingMedia) => m.ref.sourceType),
      ['campaign', 'imageReel'],
    );
    const forItem = sc(await tools.call(p, 'marketing_library', { inventoryItemId: ITEM, text: 'bangle' }, noRequest));
    assert.equal(forItem.data.total, 2);
  });

  it('posts: upcoming soonest first, with the Instagram connection', async () => {
    const { tools, marketing } = world();
    const post = (hours: number, status: AiMarketingPost['status']): AiMarketingPost => ({
      id: randomUUID(),
      status,
      mediaType: 'IMAGE',
      title: 'Bangle',
      caption: 'x'.repeat(400),
      scheduledAt: at(hours),
      publishedAt: null,
      error: null,
      warning: null,
      items: [ref('photoshoot', SHOOT, 'IMAGE', 0)],
    });
    marketing.postsList.push(post(48, 'SCHEDULED'), post(2, 'SCHEDULED'), post(-5, 'PUBLISHED'));
    const result = sc(await tools.call(principal(['marketing:read']), 'marketing_posts', {}, noRequest));
    assert.equal(result.data.instagram.username, 'guptajewellers');
    assert.equal(result.data.total, 2);
    assert.ok(Date.parse(result.data.posts[0].scheduledAt) < Date.parse(result.data.posts[1].scheduledAt));
    assert.ok(result.data.posts[0].caption.length <= 300, 'captions trimmed');
    const published = sc(
      await tools.call(principal(['marketing:read']), 'marketing_posts', { status: 'published' }, noRequest),
    );
    assert.equal(published.data.total, 1);
  });

  it('caption: written from the media, nothing saved; custom occasion needs its text', async () => {
    const { tools, marketing } = world();
    const p = principal(['marketing:read']);
    const items = [ref('photoshoot', SHOOT, 'IMAGE', 0)];
    const result = sc(await tools.call(p, 'marketing_caption_write', { items, language: 'hinglish' }, noRequest));
    assert.match(result.data.caption, /#gold/);
    assert.deepEqual((marketing.calls.at(-1)!.args as { language: string }).language, 'hinglish');
    const ask = sc(await tools.call(p, 'marketing_caption_write', { items, occasion: 'custom' }, noRequest));
    assert.equal(ask.status, 'needs_input');
    assert.equal(marketing.writes().length, 0);
  });
});

describe('MCP marketing — scheduling (preview → confirm)', () => {
  it('a photo and a reel at their own times: nothing until confirmed, then scheduled once', async () => {
    const { tools, marketing } = world();
    const p = principal(WRITE);
    const posts = [
      { items: [ref('photoshoot', SHOOT, 'IMAGE', 0)], scheduledAt: at(24), caption: 'Gold bangle ✨ #gold' },
      { items: [ref('campaign', CAMPAIGN, 'REEL', 2)], scheduledAt: at(48), caption: '' },
    ];
    const preview = sc(
      await tools.call(p, 'marketing_post_schedule', { posts, options: { shareToFeed: true } }, noRequest),
    );
    assert.equal(preview.status, 'awaiting_confirmation', JSON.stringify(preview));
    assert.equal(preview.preview.title, 'Schedule 2 Instagram posts');
    assert.equal(preview.preview.fields.length, 2);
    assert.match(preview.preview.fields[0].value, /Photo · Gold bangle · “Gold bangle ✨ #gold”/);
    assert.match(preview.preview.warnings[0], /publicly/);
    assert.equal(marketing.writes().length, 0, 'a preview schedules nothing');

    const done = await confirm(tools, p, preview);
    assert.equal(done.status, 'completed', JSON.stringify(done));
    assert.match(done.summary, /Scheduled 2 Instagram posts/);
    assert.equal(done.url, `${WEB}/marketing?section=publishing&shop=${SHOP}`);
    const call = marketing.writes()[0];
    assert.equal(call.method, 'schedule');
    assert.equal(call.shopId, SHOP);
    assert.deepEqual((call.args as { posts: unknown[] }).posts, posts);

    const again = await confirm(tools, p, preview);
    assert.equal(again.status, 'completed');
    assert.equal(marketing.writes().length, 1, 'confirming again does not schedule twice');
  });

  it('with music: photos become a slideshow reel; the track and timing are passed on', async () => {
    const { tools, marketing } = world();
    const p = principal(WRITE);
    const posts = [
      {
        items: [ref('photoshoot', SHOOT, 'IMAGE', 0), ref('photoshoot', SHOOT, 'IMAGE', 1)],
        scheduledAt: at(3),
        caption: 'Bridal ✨',
      },
    ];
    const music = { trackId: TRACK, startSeconds: 12, secondsPerPhoto: 4 };
    const preview = sc(await tools.call(p, 'marketing_post_schedule', { posts, music }, noRequest));
    assert.equal(preview.status, 'awaiting_confirmation', JSON.stringify(preview));
    assert.equal(preview.preview.title, 'Schedule an Instagram reel');
    assert.match(preview.preview.fields[0].value, /Slideshow reel \(2 photos\)/);
    assert.equal(preview.preview.fields[1].value, 'Shehnai.mp3 from 12 s');
    await confirm(tools, p, preview);
    assert.deepEqual((marketing.writes()[0].args as { music: AiPostMusic }).music, music);
  });

  it('refused before any preview: Instagram not connected, unknown media, too soon, bad music combinations', async () => {
    const { tools, marketing } = world();
    const p = principal(WRITE);
    const photo = ref('photoshoot', SHOOT, 'IMAGE', 0);
    const reel = ref('campaign', CAMPAIGN, 'REEL', 2);
    const call = async (args: object) => sc(await tools.call(p, 'marketing_post_schedule', args, noRequest));

    let r = await call({ posts: [{ items: [photo], scheduledAt: at(-1), caption: '' }] });
    assert.equal(r.status, 'rejected');
    assert.match(r.message, /at least 5 minutes from now/);

    r = await call({ posts: [{ items: [ref('photoshoot', SHOOT, 'IMAGE', 3)], scheduledAt: at(2), caption: '' }] });
    assert.match(r.message, /not found among the shop’s finished media/);

    r = await call({ posts: [{ items: [photo, reel], scheduledAt: at(2), caption: '' }], music: { trackId: TRACK } });
    assert.match(r.message, /slideshow with music is made from photos only/);

    r = await call({ posts: [{ items: [photo], scheduledAt: at(2), caption: '' }], music: { trackId: randomUUID() } });
    assert.match(r.message, /music track was not found/);

    r = await call({
      posts: [
        { items: [photo, reel], scheduledAt: at(2), caption: '' },
        { items: [photo], scheduledAt: at(3), caption: '' },
      ],
    });
    assert.match(r.message, /carousel on its own/);

    r = await call({ posts: [{ items: [photo], scheduledAt: at(2), caption: Array(31).fill('#gold').join(' ') }] });
    assert.match(r.message, /at most 30 hashtags/);

    marketing.instagramStatus = { connected: false, username: null, requiresReconnect: true };
    r = await call({ posts: [{ items: [photo], scheduledAt: at(2), caption: '' }] });
    assert.match(r.message, /Instagram connection has expired/);

    const invalid = await tools.call(p, 'marketing_post_schedule', { posts: [{ items: [photo] }] }, noRequest);
    assert.equal(sc(invalid).error, 'invalid_input');
    assert.equal(marketing.writes().length, 0);
    assert.equal((await tools.call(p, 'marketing_post_schedule', { posts: [] }, noRequest)).isError, true);
  });

  it('checked again on confirm: if Instagram was disconnected meanwhile, nothing is scheduled', async () => {
    const { tools, marketing } = world();
    const p = principal(WRITE);
    const preview = sc(
      await tools.call(
        p,
        'marketing_post_schedule',
        { posts: [{ items: [ref('photoshoot', SHOOT, 'IMAGE', 0)], scheduledAt: at(2), caption: 'Hi' }] },
        noRequest,
      ),
    );
    marketing.instagramStatus = { connected: false, username: null, requiresReconnect: false };
    const done = await confirm(tools, p, preview);
    assert.equal(done.status, 'error', JSON.stringify(done));
    assert.match(String(done.message), /Instagram is not connected/);
    assert.equal(marketing.writes().length, 0);
  });

  it('cancel: only a scheduled post, after confirmation', async () => {
    const { tools, marketing } = world();
    const p = principal(WRITE);
    const [post] = await marketing.schedule(SHOP, {
      posts: [{ items: [ref('photoshoot', SHOOT, 'IMAGE', 0)], scheduledAt: at(5), caption: 'Hi' }],
    });
    marketing.calls.length = 0;
    const preview = sc(await tools.call(p, 'marketing_post_cancel', { postId: post.id }, noRequest));
    assert.equal(preview.preview.title, 'Cancel a scheduled Instagram post');
    assert.match(preview.preview.warnings[0], /can’t be undone/);
    assert.equal(marketing.writes().length, 0);
    await confirm(tools, p, preview);
    assert.deepEqual(marketing.writes()[0], { method: 'cancelPost', shopId: SHOP, args: post.id });

    const again = sc(await tools.call(p, 'marketing_post_cancel', { postId: post.id }, noRequest));
    assert.equal(again.status, 'rejected');
    assert.match(again.message, /cancelled; only scheduled posts/);
    const missing = sc(await tools.call(p, 'marketing_post_cancel', { postId: randomUUID() }, noRequest));
    assert.match(missing.message, /not found/);
  });
});

describe('MCP marketing — photoshoots and reels from stock', () => {
  it('a photoshoot for items by SKU and id: preview names them, confirm starts one each', async () => {
    const { tools, marketing, a } = world();
    const p = principal([...WRITE, 'inventory:read']);
    const bangle = a.inventory.add(SHOP, { itemName: 'Gold Bangle', metalType: 'GOLD', sku: 'AB-0012' });
    const payal = a.inventory.add(SHOP, { itemName: 'Silver Payal', metalType: 'SILVER' });
    const preview = sc(
      await tools.call(
        p,
        'marketing_photoshoot_create',
        { items: [{ sku: 'ab-0012' }, { itemId: payal.id }], setting: 'wedding' },
        noRequest,
      ),
    );
    assert.equal(preview.status, 'awaiting_confirmation', JSON.stringify(preview));
    assert.equal(preview.preview.title, '2 AI photoshoots');
    assert.match(preview.preview.summary, /Gold Bangle \(AB-0012\), Silver Payal/);
    assert.equal(marketing.writes().length, 0);
    const done = await confirm(tools, p, preview);
    assert.match(done.summary, /Started 2 AI photoshoots/);
    assert.deepEqual(marketing.writes()[0].args, {
      inventoryItemIds: [bangle.id, payal.id],
      setting: 'wedding',
    });
  });

  it('a reel: unknown SKU or another shop’s item is refused; fast video is passed on', async () => {
    const { tools, marketing, a } = world();
    const p = principal(WRITE);
    const other = a.inventory.add(randomUUID(), { itemName: 'Not ours', metalType: 'GOLD' });
    let r = sc(await tools.call(p, 'marketing_reel_create', { items: [{ sku: 'NOPE-1' }] }, noRequest));
    assert.match(r.message, /No stock item with SKU NOPE-1/);
    r = sc(await tools.call(p, 'marketing_reel_create', { items: [{ itemId: other.id }] }, noRequest));
    assert.equal(r.status, 'rejected');
    const bad = await tools.call(p, 'marketing_reel_create', { items: [{ itemId: other.id, sku: 'X' }] }, noRequest);
    assert.equal(sc(bad).error, 'invalid_input');

    const ring = a.inventory.add(SHOP, { itemName: 'Ruby Ring', metalType: 'GOLD' });
    const preview = sc(
      await tools.call(
        p,
        'marketing_reel_create',
        { items: [{ itemId: ring.id }], style: 'luxury', fast: true },
        noRequest,
      ),
    );
    assert.match(preview.preview.warnings[0], /30–90 minutes/);
    await confirm(tools, p, preview);
    assert.deepEqual(marketing.writes()[0].args, { inventoryItemIds: [ring.id], style: 'luxury', videoEngine: 'fast' });
  });
});
