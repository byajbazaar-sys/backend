import { z } from 'zod';

import { AiBusinessError, AiPreviewField, EAiIntent } from '../../domain';
import {
  AiMarketingMedia,
  AiMarketingMediaRef,
  AiMarketingPost,
  AiPostMusic,
  AiPostOptions,
  AiScheduledPostInput,
  IAiInventoryGateway,
  IAiMarketingGateway,
} from '../../ports';
import { AiReadTool, AiToolContext, AiToolOutcome, AiWriteTool } from '../ai-tool';

/**
 * Marketing for the ChatGPT plugin (MCP only): the shop's finished AI photos and reels, Instagram posts, music
 * tracks and captions; AI photoshoots and reels started from stock items; posts scheduled (optionally with music) and
 * cancelled. Changes are previews until the person confirms them, like every other write.
 */

/** In-app screens these tools link to (fe-byajbazaar: components/marketing/MarketingContent.tsx sections). */
export const MARKETING_PATHS = {
  library: '/marketing?section=library',
  publishing: '/marketing?section=publishing',
} as const;

const MAX_POSTS = 10;
const MAX_ITEMS_PER_POST = 10;
const MAX_CREATE_ITEMS = 5;
/** Instagram's own caption limits (checked again by the schedule API). */
const MAX_CAPTION = 2200;
const MAX_HASHTAGS = 30;
/** A post must be at least this far ahead (the publisher runs every minute; the user needs time to change their mind). */
const MIN_LEAD_MS = 5 * 60 * 1000;
const MAX_AHEAD_MS = 365 * 24 * 60 * 60 * 1000;

const PHOTOSHOOT_SETTINGS = ['showroom', 'studio', 'wedding', 'festive'] as const;
const PHOTOSHOOT_ASPECTS = ['3:4', '1:1', '4:5', '9:16'] as const;
const REEL_STYLES = ['studio', 'festive', 'luxury', 'minimal'] as const;
const CAPTION_LANGUAGES = ['en', 'hi', 'hinglish', 'gu', 'mr', 'pa', 'bn', 'ta', 'te', 'kn', 'ml'] as const;
const CAPTION_TONES = ['elegant', 'festive', 'playful', 'minimal'] as const;

// ------------------------------------------------------------------ shared shapes

const mediaRef = z
  .strictObject({
    sourceType: z.enum(['campaign', 'photoshoot', 'imageReel']),
    sourceId: z.uuid(),
    sourceIndex: z.number().int().min(0).max(4).optional(),
    mediaType: z.enum(['IMAGE', 'REEL']),
  })
  .describe('A finished photo or reel exactly as marketing_library returned it in `ref` (copy it, never invent one).');

const mediaOut = z.object({
  key: z.string(),
  ref: z.object({
    sourceType: z.string(),
    sourceId: z.string(),
    sourceIndex: z.number().optional(),
    mediaType: z.string(),
  }),
  title: z.string(),
  subtitle: z.string(),
  inventoryItemId: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  videoUrl: z.string().nullable(),
  createdAt: z.string().nullable(),
});

const postOut = z.object({
  id: z.string(),
  status: z.string(),
  mediaType: z.string(),
  title: z.string(),
  caption: z.string(),
  scheduledAt: z.string(),
  publishedAt: z.string().nullable(),
  error: z.string().nullable(),
  warning: z.string().nullable(),
});

const isoDateTime = z
  .string()
  .datetime({ offset: true })
  .describe('When it goes out: ISO 8601 with the time zone, e.g. 2026-12-05T18:30:00+05:30 (India is +05:30).');

const keyOf = (ref: AiMarketingMediaRef) =>
  `${ref.sourceType}:${ref.sourceId}:${ref.mediaType}:${ref.sourceIndex ?? ''}`;

/** "Fri, 5 Dec, 6:30 pm" in India time. */
function indiaTime(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

const shortCaption = (text: string) => (text.length > 160 ? `${text.slice(0, 157)}…` : text) || '(no caption)';

/** What the model sees of a post (captions trimmed to keep results small). */
function postView(post: AiMarketingPost) {
  return {
    id: post.id,
    status: post.status,
    mediaType: post.mediaType,
    title: post.title,
    caption: post.caption.length > 300 ? `${post.caption.slice(0, 297)}…` : post.caption,
    scheduledAt: post.scheduledAt,
    publishedAt: post.publishedAt,
    error: post.error,
    warning: post.warning,
  };
}

// ------------------------------------------------------------------ marketing.library

const libraryInput = z.strictObject({
  kind: z.enum(['all', 'photo', 'reel']).optional().describe('photo = images only, reel = videos only (default all).'),
  inventoryItemId: z.uuid().optional().describe('Only media made from this stock item.'),
  text: z.string().min(1).max(80).optional().describe('Words in the title, e.g. "bangle".'),
  limit: z.number().int().min(1).max(40).optional().describe('At most this many (default 20), newest first.'),
});

function libraryTool(marketing: IAiMarketingGateway): AiReadTool<z.infer<typeof libraryInput>> {
  return {
    action: 'marketing.library',
    intent: EAiIntent.Search,
    mcpOnly: true,
    confirmation: 'never',
    description:
      "Lists the shop's finished marketing photos and reels (AI photoshoots, AI reel campaigns, reels with music), " +
      'newest first, with the `ref` needed to schedule them or write a caption, plus photoshoots and reels still ' +
      'being made. Use it before marketing_post_schedule or marketing_caption_write.',
    input: libraryInput,
    output: z.object({
      total: z.number(),
      media: z.array(mediaOut),
      inProgress: z.array(
        z.object({
          kind: z.string(),
          id: z.string(),
          title: z.string(),
          status: z.string(),
          progress: z.number().nullable(),
          inventoryItemId: z.string().nullable(),
          error: z.string().nullable(),
        }),
      ),
    }),
    permission: { module: 'marketing', level: 'view' },
    async run(input, ctx: AiToolContext): Promise<AiToolOutcome> {
      const { media, working } = await marketing.library(ctx.actor.shopId);
      const words = input.text?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
      const matching = media.filter(
        (m) =>
          (!input.kind ||
            input.kind === 'all' ||
            (input.kind === 'photo' ? m.ref.mediaType === 'IMAGE' : m.ref.mediaType === 'REEL')) &&
          (!input.inventoryItemId || m.inventoryItemId === input.inventoryItemId) &&
          words.every((w) => `${m.title} ${m.subtitle}`.toLowerCase().includes(w)),
      );
      return {
        kind: 'result',
        data: {
          total: matching.length,
          media: matching.slice(0, input.limit ?? 20),
          inProgress: working
            .filter((w) => !input.inventoryItemId || w.inventoryItemId === input.inventoryItemId)
            .slice(0, 10),
        },
        card: { type: 'navigation', label: 'Marketing library', path: MARKETING_PATHS.library },
      };
    },
  };
}

// ------------------------------------------------------------------ marketing.posts

const postsInput = z.strictObject({
  status: z
    .enum(['upcoming', 'published', 'failed', 'all'])
    .optional()
    .describe('upcoming = scheduled, not posted yet (default); published; failed; all.'),
  limit: z.number().int().min(1).max(30).optional().describe('At most this many (default 15).'),
});

function postsTool(marketing: IAiMarketingGateway): AiReadTool<z.infer<typeof postsInput>> {
  return {
    action: 'marketing.posts',
    intent: EAiIntent.Query,
    mcpOnly: true,
    confirmation: 'never',
    description:
      "The shop's Instagram posts made in ByajBazaar: scheduled (soonest first), published or failed (newest first), " +
      'with their time, caption and any error — and whether Instagram is connected. Use it to answer "what is ' +
      'scheduled this week?" or to find a post to cancel.',
    input: postsInput,
    output: z.object({
      instagram: z.object({ connected: z.boolean(), username: z.string().nullable(), requiresReconnect: z.boolean() }),
      total: z.number(),
      posts: z.array(postOut),
    }),
    permission: { module: 'marketing', level: 'view' },
    async run(input, ctx: AiToolContext): Promise<AiToolOutcome> {
      const [instagram, posts] = await Promise.all([
        marketing.instagram(ctx.actor.shopId),
        marketing.posts(ctx.actor.shopId),
      ]);
      const status = input.status ?? 'upcoming';
      const wanted = posts.filter((p) =>
        status === 'all'
          ? true
          : status === 'upcoming'
            ? p.status === 'SCHEDULED' || p.status === 'PUBLISHING'
            : status === 'published'
              ? p.status === 'PUBLISHED'
              : p.status === 'FAILED',
      );
      const time = (p: AiMarketingPost) => Date.parse(p.scheduledAt);
      wanted.sort((a, b) => (status === 'upcoming' ? time(a) - time(b) : time(b) - time(a)));
      return {
        kind: 'result',
        data: { instagram, total: wanted.length, posts: wanted.slice(0, input.limit ?? 15).map(postView) },
        card: { type: 'navigation', label: 'Publishing calendar', path: MARKETING_PATHS.publishing },
      };
    },
  };
}

// ------------------------------------------------------------------ marketing.music-tracks

const tracksInput = z.strictObject({});

function musicTracksTool(marketing: IAiMarketingGateway): AiReadTool<z.infer<typeof tracksInput>> {
  return {
    action: 'marketing.music-tracks',
    intent: EAiIntent.Query,
    mcpOnly: true,
    confirmation: 'never',
    description:
      'The music tracks the shop uploaded in ByajBazaar (their own audio, or audio they have the rights to), with ' +
      'their length. A track id is needed to schedule posts with music. New tracks can only be uploaded in the app.',
    input: tracksInput,
    output: z.object({
      tracks: z.array(z.object({ id: z.string(), name: z.string(), durationSeconds: z.number().nullable() })),
    }),
    permission: { module: 'marketing', level: 'view' },
    async run(_input, ctx: AiToolContext): Promise<AiToolOutcome> {
      return {
        kind: 'result',
        data: { tracks: await marketing.musicTracks(ctx.actor.shopId) },
        card: { type: 'navigation', label: 'Schedule with music', path: MARKETING_PATHS.publishing },
      };
    },
  };
}

// ------------------------------------------------------------------ marketing.caption-write

const captionInput = z.strictObject({
  items: z.array(mediaRef).min(1).max(MAX_ITEMS_PER_POST).describe('The post’s photos / reels (refs).'),
  language: z
    .enum(CAPTION_LANGUAGES)
    .optional()
    .describe('en (default), hi, hinglish, gu, mr, pa, bn, ta, te, kn or ml.'),
  tone: z.enum(CAPTION_TONES).optional(),
  scheduledAt: isoDateTime.optional().describe('When the post goes out (picks a festival or special day for it).'),
  occasion: z
    .enum(['auto', 'none', 'custom'])
    .optional()
    .describe('auto (default) mentions a special day near the post date; none; custom uses occasionText.'),
  occasionText: z.string().min(1).max(80).optional().describe('With occasion=custom, e.g. "Akshaya Tritiya sale".'),
});

function captionTool(marketing: IAiMarketingGateway): AiReadTool<z.infer<typeof captionInput>> {
  return {
    action: 'marketing.caption-write',
    intent: EAiIntent.Explain,
    mcpOnly: true,
    confirmation: 'never',
    description:
      'Writes an Instagram caption with hashtags for finished marketing photos / reels, from the real stock item ' +
      'details (metal, purity, type) — nothing is saved or posted. Show it to the user to edit or approve before ' +
      'scheduling.',
    input: captionInput,
    output: z.object({ caption: z.string(), occasion: z.string().nullable(), source: z.string() }),
    permission: { module: 'marketing', level: 'view' },
    async run(input, ctx: AiToolContext): Promise<AiToolOutcome> {
      if (input.occasion === 'custom' && !input.occasionText) {
        return {
          kind: 'needs_input',
          missing: [{ field: 'occasionText', question: 'Which occasion should the caption mention?' }],
          known: {},
        };
      }
      const caption = await marketing.caption(ctx.actor.shopId, { ...input, language: input.language ?? 'en' });
      return { kind: 'result', data: { caption: caption.text, occasion: caption.occasion, source: caption.source } };
    },
  };
}

// ------------------------------------------------------------------ stock items for create tools

const stockItems = z
  .array(
    z
      .strictObject({
        itemId: z.uuid().optional().describe('Stock item id from earlier results.'),
        sku: z.string().min(1).max(30).optional().describe('SKU / barcode the user gave.'),
      })
      .refine((i) => !!i.itemId !== !!i.sku, 'Give either itemId or sku.'),
  )
  .min(1)
  .max(MAX_CREATE_ITEMS)
  .describe(`1–${MAX_CREATE_ITEMS} stock items; each becomes its own photoshoot / reel (they need a photo).`);

/** The stock items, found in this shop (by id or exact SKU). */
async function resolveItems(
  inventory: IAiInventoryGateway,
  shopId: string,
  wanted: { itemId?: string; sku?: string }[],
): Promise<{ id: string; label: string }[] | string> {
  const found: { id: string; label: string }[] = [];
  for (const w of wanted) {
    let item = w.itemId ? await inventory.get(shopId, w.itemId) : null;
    if (!item && w.sku) {
      const { items } = await inventory.search(shopId, { search: w.sku, limit: 10 });
      item = items.find((i) => i.sku?.toLowerCase() === w.sku.toLowerCase()) ?? null;
    }
    if (!item) return `No stock item ${w.sku ? `with SKU ${w.sku}` : 'with that id'} in this shop.`;
    if (found.some((f) => f.id === item.id)) continue;
    found.push({ id: item.id, label: `${item.itemName}${item.sku ? ` (${item.sku})` : ''}` });
  }
  return found;
}

// ------------------------------------------------------------------ marketing.photoshoot-create

const photoshootInput = z.strictObject({
  items: stockItems,
  setting: z
    .enum(PHOTOSHOOT_SETTINGS)
    .optional()
    .describe('Backdrop look: showroom, studio (default), wedding or festive.'),
  aspect: z.enum(PHOTOSHOOT_ASPECTS).optional().describe('Photo shape: 3:4, 1:1, 4:5 (default, Instagram) or 9:16.'),
});
const photoshootParams = z.strictObject({
  inventoryItemIds: z.array(z.uuid()).min(1).max(MAX_CREATE_ITEMS),
  setting: z.enum(PHOTOSHOOT_SETTINGS).optional(),
  aspect: z.enum(PHOTOSHOOT_ASPECTS).optional(),
});

function photoshootCreateTool(
  marketing: IAiMarketingGateway,
  inventory: IAiInventoryGateway,
): AiWriteTool<z.infer<typeof photoshootInput>, z.infer<typeof photoshootParams>> {
  return {
    action: 'marketing.photoshoot-create',
    intent: EAiIntent.Create,
    mcpOnly: true,
    confirmation: 'required',
    description:
      'Starts an AI photoshoot for stock items: 4 catalogue photos of each piece (gift box, close-up, display, flat ' +
      'lay), the jewellery only, made from the item’s own photo. Takes a few minutes; the photos then appear in ' +
      'marketing_library and can be scheduled.',
    input: photoshootInput,
    parameters: photoshootParams,
    output: z.object({ photoshoots: z.array(z.object({ id: z.string(), title: z.string() })) }),
    permission: { module: 'marketing', level: 'edit' },
    async prepare(input, ctx: AiToolContext): Promise<AiToolOutcome> {
      const items = await resolveItems(inventory, ctx.actor.shopId, input.items);
      if (typeof items === 'string') return { kind: 'rejected', message: items };
      const fields: AiPreviewField[] = [
        {
          key: 'items',
          label: items.length > 1 ? 'Stock items' : 'Stock item',
          value: items.map((i) => i.label).join(', '),
        },
        { key: 'setting', label: 'Setting', value: input.setting ?? 'studio' },
        { key: 'aspect', label: 'Photo shape', value: input.aspect ?? '4:5' },
        { key: 'photos', label: 'Photos', value: `${items.length * 4} (4 per item)` },
      ];
      return {
        kind: 'proposal',
        parameters: { inventoryItemIds: items.map((i) => i.id), setting: input.setting, aspect: input.aspect },
        preview: {
          entity: 'marketing',
          mode: 'create',
          title: items.length > 1 ? `${items.length} AI photoshoots` : 'AI photoshoot',
          summary: `Make 4 AI catalogue photos of ${items.map((i) => i.label).join(', ')}.`,
          fields,
          warnings: ['Made in the background (usually a few minutes). Items without a photo can’t be used.'],
        },
      };
    },
    async execute(parameters, ctx: AiToolContext) {
      const made = await marketing.createPhotoshoots(ctx.actor.shopId, parameters);
      return {
        summary: `Started ${made.length} AI photoshoot${made.length > 1 ? 's' : ''}: ${made.map((m) => m.title).join(', ')}.`,
        data: { photoshoots: made },
        card: { type: 'navigation', label: 'Marketing library', path: MARKETING_PATHS.library },
        entityType: 'marketing_photoshoot',
        entityId: made[0]?.id ?? null,
      };
    },
  };
}

// ------------------------------------------------------------------ marketing.reel-create

const reelInput = z.strictObject({
  items: stockItems.describe(`1–${MAX_CREATE_ITEMS} stock items; each becomes its own reel campaign.`),
  style: z.enum(REEL_STYLES).optional().describe('studio (default), festive, luxury or minimal.'),
  fast: z.boolean().optional().describe('true = quicker, simpler video; default is the detailed, most faithful video.'),
});
const reelParams = z.strictObject({
  inventoryItemIds: z.array(z.uuid()).min(1).max(MAX_CREATE_ITEMS),
  style: z.enum(REEL_STYLES).optional(),
  fast: z.boolean().optional(),
});

function reelCreateTool(
  marketing: IAiMarketingGateway,
  inventory: IAiInventoryGateway,
): AiWriteTool<z.infer<typeof reelInput>, z.infer<typeof reelParams>> {
  return {
    action: 'marketing.reel-create',
    intent: EAiIntent.Create,
    mcpOnly: true,
    confirmation: 'required',
    description:
      'Starts an AI reel campaign for stock items: 5 advertising scene photos of each piece, each turned into a ' +
      'short 9:16 video (Instagram Reel). Takes 30–90 minutes in the background; finished scenes appear in ' +
      'marketing_library and can be scheduled.',
    input: reelInput,
    parameters: reelParams,
    output: z.object({ reels: z.array(z.object({ id: z.string(), title: z.string() })) }),
    permission: { module: 'marketing', level: 'edit' },
    async prepare(input, ctx: AiToolContext): Promise<AiToolOutcome> {
      const items = await resolveItems(inventory, ctx.actor.shopId, input.items);
      if (typeof items === 'string') return { kind: 'rejected', message: items };
      return {
        kind: 'proposal',
        parameters: { inventoryItemIds: items.map((i) => i.id), style: input.style, fast: input.fast },
        preview: {
          entity: 'marketing',
          mode: 'create',
          title: items.length > 1 ? `${items.length} AI reels` : 'AI reel',
          summary: `Make an AI reel campaign (5 scenes and videos) of ${items.map((i) => i.label).join(', ')}.`,
          fields: [
            {
              key: 'items',
              label: items.length > 1 ? 'Stock items' : 'Stock item',
              value: items.map((i) => i.label).join(', '),
            },
            { key: 'style', label: 'Style', value: input.style ?? 'studio' },
            { key: 'video', label: 'Video', value: input.fast ? 'Fast' : 'Detailed' },
          ],
          warnings: ['Videos take 30–90 minutes. Items without a photo can’t be used.'],
        },
      };
    },
    async execute(parameters, ctx: AiToolContext) {
      const made = await marketing.createReels(ctx.actor.shopId, {
        inventoryItemIds: parameters.inventoryItemIds,
        style: parameters.style,
        videoEngine: parameters.fast ? 'fast' : 'detailed',
      });
      return {
        summary: `Started ${made.length} AI reel${made.length > 1 ? 's' : ''}: ${made.map((m) => m.title).join(', ')}.`,
        data: { reels: made },
        card: { type: 'navigation', label: 'Marketing library', path: MARKETING_PATHS.library },
        entityType: 'marketing_campaign',
        entityId: made[0]?.id ?? null,
      };
    },
  };
}

// ------------------------------------------------------------------ marketing.post-schedule

const music = z
  .strictObject({
    trackId: z.uuid().describe('A track id from marketing_music_tracks.'),
    startSeconds: z.number().min(0).max(600).optional().describe('Where in the track the music starts (default 0).'),
    reelSeconds: z.number().min(3).max(90).optional().describe('A reel made from one photo: its length (default 10).'),
    secondsPerPhoto: z.number().min(1).max(15).optional().describe('A slideshow: each photo on screen (default 3).'),
    keepOriginalSound: z
      .boolean()
      .optional()
      .describe('Reels that have their own sound (voiceover): keep it with the music under it (default true).'),
  })
  .describe(
    'Add the shop’s own music: every post becomes an Instagram Reel — a photo its own reel, several photos one ' +
      'slideshow reel, a reel gets the music added. Made in the background; each post waits for its reel.',
  );

const options = z.strictObject({
  shareToFeed: z.boolean().optional().describe('Reels: also show in the profile grid (default true).'),
  firstComment: z.string().min(1).max(MAX_CAPTION).optional().describe('Posted as the first comment (e.g. hashtags).'),
  commentsDisabled: z.boolean().optional(),
  altText: z.string().min(1).max(1000).optional().describe('Single photo posts: accessibility text.'),
  logoOverlay: z.boolean().optional().describe('Photos: put the shop logo on (default: the brand-kit setting).'),
});

const scheduleInput = z.strictObject({
  posts: z
    .array(
      z.strictObject({
        items: z
          .array(mediaRef)
          .min(1)
          .max(MAX_ITEMS_PER_POST)
          .describe('One photo / reel, or 2–10 for one carousel (with music: one slideshow reel of photos).'),
        scheduledAt: isoDateTime,
        caption: z.string().max(MAX_CAPTION).describe('The caption as the user approved it (may be empty).'),
      }),
    )
    .min(1)
    .max(MAX_POSTS)
    .describe(`1–${MAX_POSTS} separate posts, each at its own time.`),
  music: music.optional(),
  options: options.optional(),
});
type ScheduleInput = z.infer<typeof scheduleInput>;

/** What the schedule needs, as stored for confirmation (the media titles are looked up again on execution). */
const scheduleParams = z.strictObject({
  posts: z
    .array(
      z.strictObject({
        items: z.array(mediaRef).min(1).max(MAX_ITEMS_PER_POST),
        scheduledAt: z.string().datetime({ offset: true }),
        caption: z.string().max(MAX_CAPTION),
      }),
    )
    .min(1)
    .max(MAX_POSTS),
  music: music.optional(),
  options: options.optional(),
});

/** Checks a schedule against the shop's media, tracks and Instagram connection; a message when it can't be done. */
async function checkSchedule(
  marketing: IAiMarketingGateway,
  shopId: string,
  input: ScheduleInput,
  now: Date,
): Promise<{ problem: string } | { titles: Map<string, AiMarketingMedia>; trackName: string | null }> {
  const instagram = await marketing.instagram(shopId);
  if (!instagram.connected) {
    return {
      problem: instagram.requiresReconnect
        ? 'The shop’s Instagram connection has expired. Reconnect Instagram in ByajBazaar → Marketing → Publishing first.'
        : 'Instagram is not connected. Connect it in ByajBazaar → Marketing → Publishing first.',
    };
  }
  const { media } = await marketing.library(shopId);
  const byKey = new Map(media.map((m) => [m.key, m]));
  for (const [i, post] of input.posts.entries()) {
    const n = input.posts.length > 1 ? `Post ${i + 1}: ` : '';
    const at = Date.parse(post.scheduledAt);
    if (at < now.getTime() + MIN_LEAD_MS) return { problem: `${n}choose a time at least 5 minutes from now.` };
    if (at > now.getTime() + MAX_AHEAD_MS) return { problem: `${n}choose a time within a year.` };
    const keys = post.items.map(keyOf);
    if (new Set(keys).size !== keys.length) return { problem: `${n}the same photo or reel is in it twice.` };
    for (const key of keys) {
      if (!byKey.has(key)) {
        return { problem: `${n}a photo or reel was not found among the shop’s finished media. Use marketing_library.` };
      }
    }
    if ((post.caption.match(/#[\p{L}\p{N}_]+/gu)?.length ?? 0) > MAX_HASHTAGS) {
      return { problem: `${n}Instagram allows at most ${MAX_HASHTAGS} hashtags.` };
    }
    if (input.music && post.items.length > 1 && post.items.some((m) => m.mediaType !== 'IMAGE')) {
      return { problem: `${n}a slideshow with music is made from photos only. Post reels on their own.` };
    }
    if (!input.music && post.items.length > 1 && input.posts.length > 1) {
      return { problem: 'Schedule a carousel on its own (one post), not together with other posts.' };
    }
  }
  let trackName: string | null = null;
  if (input.music) {
    const track = (await marketing.musicTracks(shopId)).find((t) => t.id === input.music.trackId);
    if (!track) return { problem: 'That music track was not found. Use marketing_music_tracks.' };
    trackName = track.name;
    const length = track.durationSeconds ?? 0;
    if ((input.music.startSeconds ?? 0) > length - 1) {
      return {
        problem: `Start the music between 0 and ${Math.max(0, Math.floor(length - 1))} s (the track is ${Math.round(length)} s).`,
      };
    }
    for (const [i, post] of input.posts.entries()) {
      const slides = post.items.length > 1 ? post.items.length * (input.music.secondsPerPhoto ?? 3) : 0;
      if (slides > 90) {
        return { problem: `Post ${i + 1}: the slideshow would be ${slides} s — a reel can be at most 90 s.` };
      }
    }
  }
  return { titles: byKey, trackName };
}

function kindOf(items: AiMarketingMediaRef[], withMusic: boolean): string {
  if (withMusic) return items.length > 1 ? `Slideshow reel (${items.length} photos)` : 'Reel with music';
  if (items.length > 1) return `Carousel (${items.length})`;
  return items[0].mediaType === 'REEL' ? 'Reel' : 'Photo';
}

function scheduleTool(marketing: IAiMarketingGateway): AiWriteTool<ScheduleInput, z.infer<typeof scheduleParams>> {
  return {
    action: 'marketing.post-schedule',
    intent: EAiIntent.Create,
    mcpOnly: true,
    confirmation: 'required',
    description:
      'Schedules the shop’s finished marketing photos / reels on its connected Instagram account: one or more ' +
      'separate posts at their own times (or one carousel), optionally with the shop’s own music. Use refs from ' +
      'marketing_library and the caption the user approved (marketing_caption_write can draft one). Posting is ' +
      'public on Instagram.',
    input: scheduleInput,
    parameters: scheduleParams,
    output: z.object({ posts: z.array(postOut) }),
    permission: { module: 'marketing', level: 'edit' },
    async prepare(input, ctx: AiToolContext): Promise<AiToolOutcome> {
      const checked = await checkSchedule(marketing, ctx.actor.shopId, input, ctx.now);
      if ('problem' in checked) return { kind: 'rejected', message: checked.problem };
      const withMusic = !!input.music;
      const fields: AiPreviewField[] = input.posts.map((post, i) => ({
        key: `post${i + 1}`,
        label: input.posts.length > 1 ? `Post ${i + 1}` : 'Post',
        value: [
          indiaTime(post.scheduledAt),
          kindOf(post.items, withMusic),
          post.items
            .map((m) => checked.titles.get(keyOf(m))?.title ?? '')
            .filter(Boolean)
            .slice(0, 3)
            .join(', '),
          `“${shortCaption(post.caption)}”`,
        ].join(' · '),
      }));
      if (checked.trackName) {
        fields.push({
          key: 'music',
          label: 'Music',
          value: `${checked.trackName}${input.music?.startSeconds ? ` from ${input.music.startSeconds} s` : ''}`,
        });
      }
      const warnings = ['Goes out publicly on the shop’s Instagram at the time shown (India time).'];
      if (withMusic) warnings.push('Reels with music are made in the background; a post waits for its reel if needed.');
      return {
        kind: 'proposal',
        parameters: { posts: input.posts, music: input.music, options: input.options },
        preview: {
          entity: 'marketing',
          mode: 'create',
          title:
            input.posts.length > 1
              ? `Schedule ${input.posts.length} Instagram posts`
              : `Schedule an Instagram ${withMusic ? 'reel' : 'post'}`,
          summary:
            input.posts.length > 1
              ? `${input.posts.length} posts from ${indiaTime(input.posts[0].scheduledAt)}.`
              : `${kindOf(input.posts[0].items, withMusic)} on ${indiaTime(input.posts[0].scheduledAt)}.`,
          fields,
          warnings,
        },
      };
    },
    async execute(parameters, ctx: AiToolContext) {
      // Checked again: the media, track or Instagram connection may have changed since the preview.
      const checked = await checkSchedule(marketing, ctx.actor.shopId, parameters, ctx.now);
      if ('problem' in checked) throw new AiBusinessError(checked.problem, 'CONFLICT');
      const posts = await marketing.schedule(ctx.actor.shopId, {
        posts: parameters.posts as AiScheduledPostInput[],
        music: parameters.music as AiPostMusic | undefined,
        options: parameters.options as AiPostOptions | undefined,
      });
      return {
        summary:
          posts.length > 1
            ? `Scheduled ${posts.length} Instagram posts, from ${indiaTime(posts[0].scheduledAt)}.`
            : `Scheduled for ${indiaTime(posts[0].scheduledAt)} on Instagram.`,
        data: { posts: posts.map(postView) },
        card: { type: 'navigation', label: 'Publishing calendar', path: MARKETING_PATHS.publishing },
        entityType: 'marketing_post',
        entityId: posts[0]?.id ?? null,
      };
    },
  };
}

// ------------------------------------------------------------------ marketing.post-cancel

const cancelInput = z.strictObject({ postId: z.uuid().describe('The post id from marketing_posts.') });

function cancelPostTool(
  marketing: IAiMarketingGateway,
): AiWriteTool<z.infer<typeof cancelInput>, z.infer<typeof cancelInput>> {
  return {
    action: 'marketing.post-cancel',
    intent: EAiIntent.Delete,
    mcpOnly: true,
    confirmation: 'required',
    description:
      'Cancels an Instagram post that is scheduled but not posted yet (it will not go out; it can’t be undone — ' +
      'schedule it again instead). Posts already on Instagram can’t be removed here.',
    input: cancelInput,
    parameters: cancelInput,
    output: z.object({ postId: z.string() }),
    permission: { module: 'marketing', level: 'edit' },
    async prepare(input, ctx: AiToolContext): Promise<AiToolOutcome> {
      const post = (await marketing.posts(ctx.actor.shopId)).find((p) => p.id === input.postId);
      if (!post) return { kind: 'rejected', message: 'That post was not found in this shop.' };
      if (post.status !== 'SCHEDULED') {
        return {
          kind: 'rejected',
          message: `That post is ${post.status.toLowerCase()}; only scheduled posts can be cancelled.`,
        };
      }
      return {
        kind: 'proposal',
        parameters: { postId: post.id },
        preview: {
          entity: 'marketing',
          mode: 'delete',
          title: 'Cancel a scheduled Instagram post',
          summary: `${post.title} — ${indiaTime(post.scheduledAt)} will not be posted.`,
          fields: [
            { key: 'when', label: 'Was scheduled for', value: indiaTime(post.scheduledAt) },
            { key: 'caption', label: 'Caption', value: shortCaption(post.caption) },
          ],
          warnings: ['This can’t be undone; schedule it again if needed.'],
        },
      };
    },
    async execute(parameters, ctx: AiToolContext) {
      await marketing.cancelPost(ctx.actor.shopId, parameters.postId);
      return {
        summary: 'The scheduled post was cancelled.',
        data: { postId: parameters.postId },
        card: { type: 'navigation', label: 'Publishing calendar', path: MARKETING_PATHS.publishing },
        entityType: 'marketing_post',
        entityId: parameters.postId,
      };
    },
  };
}

/** Every Marketing tool (MCP only). */
export const marketingTools = (marketing: IAiMarketingGateway, inventory: IAiInventoryGateway) => [
  libraryTool(marketing),
  postsTool(marketing),
  musicTracksTool(marketing),
  captionTool(marketing),
  photoshootCreateTool(marketing, inventory),
  reelCreateTool(marketing, inventory),
  scheduleTool(marketing),
  cancelPostTool(marketing),
];
