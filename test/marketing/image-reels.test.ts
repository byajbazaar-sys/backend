/**
 * Photos + audio → Reels: the uploaded track is checked from its own bytes (format, size, length) and belongs to its
 * owner; one Reel per photo or one slideshow, the audio cut to the Reel's length; a worker makes them (ffmpeg) and
 * reports each Reel on its own; the Reels are scheduled one by one at their own times and published like any Reel —
 * while single photos, campaign Reels and carousels schedule exactly as before. Failed and unfinished files are removed.
 */
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';

import {
  CreateAudioUploadRequestModel,
  CreateImageReelsRequestModel,
  ScheduleWithMusicRequestModel,
} from '../../src/marketing/application/features/image-reels/models';
import { MarketingImageReelsService } from '../../src/marketing/application/features/image-reels/service/marketing-image-reels.service';
import { ScheduleMarketingPostsBatchRequestModel } from '../../src/marketing/application/features/instagram/models';
import { MarketingPublishingService } from '../../src/marketing/application/features/instagram/service/marketing-publishing.service';
import { MarketingRenderService } from '../../src/marketing/application/features/kaggle/service/marketing-render.service';
import {
  CELL_IMAGE_REELS,
  ImageReelNotebookJob,
  buildImageReelNotebook,
  signMarketingWorkerToken,
} from '../../src/marketing/application/features/kaggle/utils';
import {
  EAssetStatus,
  EAudioTrackStatus,
  EImageReelStatus,
  ERenderJobKind,
  ERenderJobStatus,
  IMAGE_REEL_LIMITS,
  MarketingAudioTrack,
  MarketingImageReel,
  MarketingScheduledPost,
  RenderJob,
  probeAudio,
} from '../../src/marketing/application/shared';

process.env.MARKETING_WORKER_SECRET = 'test-secret';

const FIXTURES = join(__dirname, 'fixtures', 'audio');
const fixture = (name: string) => readFileSync(join(FIXTURES, name));
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const CAMPAIGN = '33333333-3333-4333-8333-333333333333';
const SHOOT = '44444444-4444-4444-8444-444444444444';
let ids = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`;
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined } as never;

/** A WAV header + silence (the length is what the header says). */
function wav(seconds: number, rate = 8000): Buffer {
  const bytes = Math.round(seconds * rate);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(36 + bytes, 4);
  head.write('WAVEfmt ', 8, 'latin1');
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate, 28); // byte rate: 8-bit mono
  head.writeUInt16LE(1, 32);
  head.writeUInt16LE(8, 34);
  head.write('data', 36, 'latin1');
  head.writeUInt32LE(bytes, 40);
  return Buffer.concat([head, Buffer.alloc(bytes, 128)]);
}

// ---------------------------------------------------------------- in-memory fakes

class MemoryStorage {
  files = new Map<string, Buffer>();
  removed: string[] = [];
  existsAsync(key: string) {
    return Promise.resolve(this.files.has(key));
  }
  readAsync(key: string) {
    return Promise.resolve(this.files.get(key) ?? null);
  }
  writeAsync(key: string, data: Buffer) {
    this.files.set(key, data);
    return Promise.resolve(key);
  }
  removeAsync(key: string) {
    this.removed.push(key);
    return Promise.resolve(this.files.delete(key));
  }
  getUrlAsync(key: string) {
    return Promise.resolve(this.files.has(key) ? `https://files.test/${key}` : null);
  }
  generateUploadUrlAsync(key: string, mime: string) {
    return Promise.resolve(`https://upload.test/${key}?type=${encodeURIComponent(mime)}`);
  }
  sizeAsync(key: string) {
    return Promise.resolve(this.files.get(key)?.length ?? null);
  }
}

class Tracks {
  rows: MarketingAudioTrack[] = [];
  create(t: Omit<MarketingAudioTrack, 'id'>) {
    const row = { ...t, id: uuid(), createdAt: new Date() } as MarketingAudioTrack;
    this.rows.push(row);
    return Promise.resolve({ ...row });
  }
  findForUser(id: string, userId: string) {
    const row = this.rows.find((t) => t.id === id && t.userId === userId);
    return Promise.resolve(row ? { ...row } : null);
  }
  listForUser(userId: string) {
    return Promise.resolve(this.rows.filter((t) => t.userId === userId).reverse());
  }
  update(id: string, patch: Partial<MarketingAudioTrack>) {
    const row = this.rows.find((t) => t.id === id);
    if (row) Object.assign(row, patch);
    return Promise.resolve(row ? { ...row } : null);
  }
  delete(id: string) {
    this.rows = this.rows.filter((t) => t.id !== id);
    return Promise.resolve();
  }
  listUnfinished(before: Date) {
    return Promise.resolve(
      this.rows.filter((t) => t.status === EAudioTrackStatus.Uploading && (t.createdAt as Date) < before),
    );
  }
}

class Reels {
  rows: MarketingImageReel[] = [];
  private active = (r: MarketingImageReel) =>
    r.status === EImageReelStatus.Waiting || r.status === EImageReelStatus.Rendering;
  createMany(reels: Omit<MarketingImageReel, 'id'>[]) {
    const made = reels.map((r) => ({ ...r, id: uuid(), createdAt: new Date(), updatedAt: new Date() }));
    this.rows.push(...made);
    return Promise.resolve(made.map((r) => ({ ...r })));
  }
  findById(id: string) {
    const row = this.rows.find((r) => r.id === id);
    return Promise.resolve(row ? { ...row } : null);
  }
  findForUser(id: string, userId: string) {
    const row = this.rows.find((r) => r.id === id && r.userId === userId);
    return Promise.resolve(row ? { ...row } : null);
  }
  findByIds(list: string[]) {
    return Promise.resolve(this.rows.filter((r) => list.includes(r.id)).map((r) => ({ ...r })));
  }
  listForUser(userId: string) {
    return Promise.resolve(this.rows.filter((r) => r.userId === userId).reverse());
  }
  update(id: string, patch: Partial<MarketingImageReel>) {
    const row = this.rows.find((r) => r.id === id);
    if (row) Object.assign(row, patch, { updatedAt: new Date() });
    return Promise.resolve(row ? { ...row } : null);
  }
  delete(id: string) {
    this.rows = this.rows.filter((r) => r.id !== id);
    return Promise.resolve();
  }
  countActiveForUser(userId: string) {
    return Promise.resolve(this.rows.filter((r) => r.userId === userId && this.active(r)).length);
  }
  countActiveForTrack(trackId: string) {
    return Promise.resolve(this.rows.filter((r) => r.audioTrackId === trackId && this.active(r)).length);
  }
  detachTrack(trackId: string) {
    for (const r of this.rows) if (r.audioTrackId === trackId) r.audioTrackId = null;
    return Promise.resolve();
  }
  listFailedBefore(before: Date) {
    return Promise.resolve(
      this.rows.filter((r) => r.status === EImageReelStatus.Failed && (r.updatedAt as Date) < before),
    );
  }
  audioKeyInUse(key: string) {
    return Promise.resolve(this.rows.some((r) => r.audioKey === key && this.active(r)));
  }
}

class Posts {
  rows: MarketingScheduledPost[] = [];
  failOnCreate = 0;
  create(post: Omit<MarketingScheduledPost, 'id'>) {
    if (this.failOnCreate && this.rows.length + 1 >= this.failOnCreate) return Promise.reject(new Error('db down'));
    const row = { ...post, id: uuid() } as MarketingScheduledPost;
    this.rows.push(row);
    return Promise.resolve({ ...row });
  }
  findForUser(id: string, userId: string) {
    return Promise.resolve(this.rows.find((p) => p.id === id && p.userId === userId) ?? null);
  }
  listForUser(userId: string) {
    return Promise.resolve(this.rows.filter((p) => p.userId === userId));
  }
  update(id: string, patch: Partial<MarketingScheduledPost>) {
    const row = this.rows.find((p) => p.id === id);
    if (row) Object.assign(row, patch);
    return Promise.resolve(row ?? null);
  }
  cancelForUser(id: string, userId: string) {
    const row = this.rows.find((p) => p.id === id && p.userId === userId && p.status === 'SCHEDULED');
    if (row) row.status = 'CANCELLED';
    return Promise.resolve(!!row);
  }
  hasOpenForSource(userId: string, sourceType: string, sourceId: string) {
    return Promise.resolve(
      this.rows.some(
        (p) =>
          p.userId === userId &&
          ['SCHEDULED', 'PUBLISHING'].includes(p.status) &&
          (p.sourceId === sourceId || (p.items ?? []).some((i) => i.sourceId === sourceId)) &&
          (p.sourceType === sourceType || (p.items ?? []).some((i) => i.sourceType === sourceType)),
      ),
    );
  }
  claimDue() {
    const due = this.rows.filter((p) => p.status === 'SCHEDULED');
    for (const p of due) p.status = 'PUBLISHING';
    return Promise.resolve(due.map((p) => ({ ...p })));
  }
}

class Jobs {
  rows: RenderJob[] = [];
  create(job: Omit<RenderJob, 'id'>) {
    const row = { ...job, id: uuid(), createdAt: new Date(), updatedAt: new Date() } as RenderJob;
    this.rows.push(row);
    return Promise.resolve({ ...row });
  }
  findById(id: string) {
    const row = this.rows.find((j) => j.id === id);
    return Promise.resolve(row ? { ...row } : null);
  }
  update(id: string, patch: Partial<RenderJob>) {
    const row = this.rows.find((j) => j.id === id);
    if (row) Object.assign(row, patch);
    return Promise.resolve(row ? { ...row } : null);
  }
  updateIfBusy(id: string, patch: Partial<RenderJob>) {
    const row = this.rows.find((j) => j.id === id);
    if (!row || ![ERenderJobStatus.Starting, ERenderJobStatus.Running].includes(row.status)) {
      return Promise.resolve(null);
    }
    Object.assign(row, patch);
    return Promise.resolve({ ...row });
  }
  listOpenFor(filter: { userId?: string; kind?: string }) {
    return Promise.resolve(
      this.rows.filter(
        (j) =>
          (!filter.userId || j.userId === filter.userId) &&
          (!filter.kind || String(j.kind) === filter.kind) &&
          [ERenderJobStatus.Waiting, ERenderJobStatus.Starting, ERenderJobStatus.Running].includes(j.status),
      ),
    );
  }
}

/** Finished library photos: campaign scene images 0–4 and photoshoot photos 0–3. */
function library(storage: MemoryStorage) {
  const scene = (index: number) => ({
    index,
    imageKey: `campaigns/${USER}/${CAMPAIGN}/scene-${index}.jpg`,
    imageStatus: EAssetStatus.Ready,
    videoKey: `campaigns/${USER}/${CAMPAIGN}/scene-${index}.mp4`,
    videoStatus: EAssetStatus.Ready,
  });
  const shot = (index: number) => ({
    index,
    imageKey: `photoshoots/${USER}/${SHOOT}/shot-${index}.jpg`,
    status: EAssetStatus.Ready.toString(),
  });
  for (let i = 0; i < 5; i++) {
    storage.files.set(scene(i).imageKey, Buffer.from(`scene image ${i}`));
    storage.files.set(scene(i).videoKey, Buffer.from(`scene video ${i}`));
  }
  for (let i = 0; i < 4; i++) storage.files.set(shot(i).imageKey, Buffer.from(`shot ${i}`));
  return {
    campaigns: {
      findForUser: (id: string, userId: string) =>
        Promise.resolve(id === CAMPAIGN && userId === USER ? { id, title: 'Gold ring', mergedVideoKey: null } : null),
    },
    scenes: { findByIndex: (_id: string, index: number) => Promise.resolve(index <= 4 ? scene(index) : null) },
    photoshoots: {
      findForUser: (id: string, userId: string) =>
        Promise.resolve(id === SHOOT && userId === USER ? { id, title: 'Bridal set' } : null),
    },
    shots: { findByIndex: (_id: string, index: number) => Promise.resolve(index <= 3 ? shot(index) : null) },
  };
}

function setup(options: { connected?: boolean } = {}) {
  const storage = new MemoryStorage();
  const tracks = new Tracks();
  const reels = new Reels();
  const posts = new Posts();
  const jobs = new Jobs();
  const lib = library(storage);
  const published: { mediaType: string; items: { mediaType: string; url: string }[] }[] = [];
  const instagram = {
    failWith: null as string | null,
    status: () => Promise.resolve({ connected: options.connected ?? true }),
    publishPost: (_userId: string, post: { mediaType: string; items: { mediaType: string; url: string }[] }) => {
      if (instagram.failWith) return Promise.reject(new Error(instagram.failWith));
      published.push(post);
      return Promise.resolve({ mediaId: `ig-${published.length}`, warnings: [] as string[] });
    },
  };
  const branding = { apply: (_u: string, image: Buffer) => Promise.resolve({ image }) };
  const publishing = new MarketingPublishingService(
    posts as never,
    lib.campaigns as never,
    lib.scenes as never,
    lib.photoshoots as never,
    lib.shots as never,
    storage as never,
    instagram as never,
    branding as never,
    quiet,
    reels as never,
  );
  const queued: { userId: string; reels: MarketingImageReel[] }[] = [];
  const render = {
    failQueue: false,
    queueImageReels: (userId: string, list: MarketingImageReel[]) => {
      if (render.failQueue) return Promise.reject(new Error('queue down'));
      queued.push({ userId, reels: list });
      return Promise.resolve({ id: 'job' });
    },
  };
  const events: { reelIds: string[]; refresh: boolean }[] = [];
  const marketingEvents = {
    imageReels: (_u: string, reelIds: string[], refresh: boolean) => {
      events.push({ reelIds, refresh });
      return Promise.resolve();
    },
  };
  const service = new MarketingImageReelsService(
    tracks as never,
    reels as never,
    posts as never,
    jobs as never,
    storage as never,
    render as never,
    publishing,
    marketingEvents as never,
    quiet,
  );
  return { storage, tracks, reels, posts, jobs, publishing, service, render, queued, events, instagram, published };
}

type Ctx = ReturnType<typeof setup>;

/** Uploads `data` the way the app does (signed URL → storage) and confirms it. */
async function upload(ctx: Ctx, data: Buffer, name = 'song.mp3', mimeType = 'audio/mpeg', userId = USER) {
  const started = await ctx.service.createAudioUpload(userId, {
    fileName: name,
    mimeType,
    bytes: data.length,
    rightsConfirmed: true,
  });
  const key = ctx.tracks.rows.find((t) => t.id === started.track.id)!.key;
  ctx.storage.files.set(key, data);
  return { started, key, confirm: () => ctx.service.confirmAudio(userId, started.track.id) };
}

async function readyTrack(ctx: Ctx, seconds = 30) {
  const { confirm } = await upload(ctx, wav(seconds), 'jingle.wav', 'audio/wav');
  return confirm();
}

const scenePhoto = (sourceIndex: number) => ({ sourceType: 'campaign' as const, sourceId: CAMPAIGN, sourceIndex });
const shotPhoto = (sourceIndex: number) => ({ sourceType: 'photoshoot' as const, sourceId: SHOOT, sourceIndex });
const future = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

// ---------------------------------------------------------------- audio

describe('photo reels: audio files are read from their own bytes', () => {
  for (const [file, format] of [
    ['cbr.mp3', 'mp3'],
    ['vbr.mp3', 'mp3'],
    ['track.m4a', 'm4a'],
    ['track.aac', 'aac'],
    ['track.ogg', 'ogg'],
    ['track.opus', 'ogg'],
    ['track.flac', 'flac'],
  ] as const) {
    it(`${file}: ${format}, about 4 s`, () => {
      const probe = probeAudio(fixture(file));
      assert.ok('format' in probe, JSON.stringify(probe));
      assert.equal(probe.format, format);
      assert.ok(Math.abs(probe.durationSeconds - 4) < 0.3, `${probe.durationSeconds}`);
    });
  }

  it('WAV: the length its header gives', () => {
    assert.deepEqual(probeAudio(wav(12.5)), { format: 'wav', durationSeconds: 12.5 });
  });

  it('refuses what is not audio, a video without sound, and cut-off files', () => {
    assert.ok('problem' in probeAudio(Buffer.from('this is a text file, not a song at all')));
    assert.ok('problem' in probeAudio(readFileSync(join(__dirname, 'image-reels.test.ts'))));
    assert.deepEqual(probeAudio(fixture('silent.mp4')), { problem: 'has no sound in it' });
    const m4a = fixture('track.m4a');
    const noMoov = Buffer.concat([m4a.subarray(0, 32), Buffer.alloc(64)]);
    assert.ok('problem' in probeAudio(noMoov));
  });
});

describe('photo reels: uploading an audio track', () => {
  it('signs a direct upload for the exact type; nothing large goes through the API', async () => {
    const ctx = setup();
    const { started, key } = await upload(ctx, fixture('cbr.mp3'));
    assert.equal(started.track.status, EAudioTrackStatus.Uploading);
    assert.match(key, new RegExp(`^audio-tracks/${USER}/${started.track.id}/track\\.mp3$`));
    assert.equal(started.uploadUrl, `https://upload.test/${key}?type=audio%2Fmpeg`);
    assert.deepEqual(started.uploadHeaders, { 'Content-Type': 'audio/mpeg' });
    assert.equal(started.inlineMaxBytes, IMAGE_REEL_LIMITS.audioInlineMaxBytes);
    assert.ok(ctx.tracks.rows[0].rightsConfirmedAt instanceof Date);
  });

  it('a confirmed upload is ready with its real format and length', async () => {
    const ctx = setup();
    const { confirm } = await upload(ctx, fixture('track.m4a'), 'Shop song.m4a', 'audio/x-m4a');
    const track = await confirm();
    assert.equal(track.status, EAudioTrackStatus.Ready);
    assert.equal(track.format, 'm4a');
    assert.ok(Math.abs((track.durationSeconds ?? 0) - 4.1) < 0.2);
    assert.match(track.url ?? '', /^https:\/\/files\.test\/audio-tracks\//);
    assert.deepEqual(
      (await ctx.service.listAudio(USER)).map((t) => t.name),
      ['Shop song.m4a'],
    );
  });

  it('needs the rights confirmed, an audio type and a size within the limit', async () => {
    const ctx = setup();
    const base = { fileName: 'a.mp3', mimeType: 'audio/mpeg', bytes: 1000, rightsConfirmed: true };
    await assert.rejects(
      ctx.service.createAudioUpload(USER, { ...base, rightsConfirmed: false }),
      /rights to use this audio/,
    );
    await assert.rejects(ctx.service.createAudioUpload(USER, { ...base, mimeType: 'video/mp4' }), /MP3, M4A/);
    await assert.rejects(
      ctx.service.createAudioUpload(USER, { ...base, bytes: IMAGE_REEL_LIMITS.audioMaxBytes + 1 }),
      /under 20 MB/,
    );
    assert.equal(ctx.tracks.rows.length, 0);
    const body = (v: object) => plainToInstance(CreateAudioUploadRequestModel, v);
    assert.equal((await validate(body(base))).length, 0);
    const errors = await validate(body({ ...base, rightsConfirmed: false }));
    assert.ok(errors.some((e) => e.property === 'rightsConfirmed'));
  });

  it('a file that is not audio, too short or too long is removed with its track, and says why', async () => {
    for (const [data, why] of [
      [Buffer.from('<html>not a song</html>'.repeat(10)), /is not an MP3/],
      [wav(1.5), /too short \(1\.5 s; at least 3 s\)/],
      [wav(601, 800), /longer than 10 minutes/],
      [fixture('silent.mp4'), /has no sound in it/],
    ] as const) {
      const ctx = setup();
      const { confirm, key } = await upload(ctx, data);
      await assert.rejects(confirm(), (err: Error) => err instanceof BadRequestException && why.test(err.message));
      assert.equal(ctx.tracks.rows.length, 0);
      assert.ok(!ctx.storage.files.has(key), 'the bad file is removed');
    }
  });

  it('an upload that never arrived is not ready (and can be confirmed once it does)', async () => {
    const ctx = setup();
    const started = await ctx.service.createAudioUpload(USER, {
      fileName: 'a.wav',
      mimeType: 'audio/wav',
      bytes: 100,
      rightsConfirmed: true,
    });
    await assert.rejects(ctx.service.confirmAudio(USER, started.track.id), /has not arrived yet/);
    ctx.storage.files.set(ctx.tracks.rows[0].key, wav(5));
    assert.equal((await ctx.service.confirmAudio(USER, started.track.id)).status, EAudioTrackStatus.Ready);
  });

  it('another user cannot confirm, use, list or delete the track', async () => {
    const ctx = setup();
    const track = await readyTrack(ctx);
    await assert.rejects(ctx.service.confirmAudio(OTHER, track.id), NotFoundException);
    await assert.rejects(ctx.service.deleteAudio(OTHER, track.id), NotFoundException);
    assert.deepEqual(await ctx.service.listAudio(OTHER), []);
    await assert.rejects(
      ctx.service.create(OTHER, {
        mode: 'single',
        photos: [scenePhoto(0)],
        audioTrackId: track.id,
        durationSeconds: 10,
      }),
      NotFoundException,
    );
  });

  it('the API fallback stores a small file with the same signed upload and checks it the same way', async () => {
    const ctx = setup();
    const started = await ctx.service.createAudioUpload(USER, {
      fileName: 'a.wav',
      mimeType: 'audio/wav',
      bytes: 100,
      rightsConfirmed: true,
    });
    const realFetch = globalThis.fetch;
    const puts: { url: string; type: string }[] = [];
    globalThis.fetch = ((url: string, init: { headers: Record<string, string>; body: Buffer }) => {
      puts.push({ url, type: init.headers['Content-Type'] });
      const key = decodeURIComponent(new URL(url).pathname.slice(1));
      ctx.storage.files.set(key, Buffer.from(init.body));
      return Promise.resolve({ ok: true, status: 200 });
    }) as never;
    try {
      const track = await ctx.service.uploadAudioInline(USER, started.track.id, wav(6).toString('base64'));
      assert.equal(track.status, EAudioTrackStatus.Ready);
      assert.equal(track.durationSeconds, 6);
      assert.equal(puts[0].type, 'audio/wav');
      await assert.rejects(
        ctx.service.uploadAudioInline(
          USER,
          (
            await ctx.service.createAudioUpload(USER, {
              fileName: 'b.wav',
              mimeType: 'audio/wav',
              bytes: 9,
              rightsConfirmed: true,
            })
          ).track.id,
          Buffer.alloc(IMAGE_REEL_LIMITS.audioInlineMaxBytes + 1).toString('base64'),
        ),
        /under 4 MB/,
      );
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('a track that Reels are being made with stays; otherwise it is deleted with its file', async () => {
    const ctx = setup();
    const track = await readyTrack(ctx);
    const key = ctx.tracks.rows[0].key;
    await ctx.service.create(USER, {
      mode: 'single',
      photos: [scenePhoto(0)],
      audioTrackId: track.id,
      durationSeconds: 8,
    });
    await assert.rejects(ctx.service.deleteAudio(USER, track.id), ConflictException);
    ctx.reels.rows[0].status = EImageReelStatus.Ready;
    await ctx.service.deleteAudio(USER, track.id);
    assert.ok(!ctx.storage.files.has(key));
    assert.equal(ctx.reels.rows[0].audioTrackId, null, 'the finished reel keeps its video, loses the link');
  });
});

// ---------------------------------------------------------------- making reels

describe('photo reels: one per photo or one slideshow', () => {
  it('single: one Reel per photo, each as long as chosen, all in one render', async () => {
    const ctx = setup();
    const track = await readyTrack(ctx, 40);
    const made = await ctx.service.create(USER, {
      mode: 'single',
      photos: [scenePhoto(0), shotPhoto(2), scenePhoto(3)],
      audioTrackId: track.id,
      audioStartSeconds: 12.34,
      durationSeconds: 15,
    });
    assert.equal(made.length, 3);
    assert.deepEqual(
      made.map((r) => [r.mode, r.photos.length, r.durationSeconds, r.audioStartSeconds, r.status]),
      Array(3).fill(['single', 1, 15, 12.3, EImageReelStatus.Waiting]),
    );
    assert.deepEqual(
      made.map((r) => r.title),
      ['Gold ring · Image 1', 'Bridal set · Image 3', 'Gold ring · Image 4'],
    );
    assert.equal(new Set(made.map((r) => r.batchId)).size, 1);
    assert.equal(ctx.queued.length, 1, 'one job for the whole request');
    assert.equal(ctx.queued[0].reels.length, 3);
    assert.equal(ctx.reels.rows[1].photos[0].imageKey, `photoshoots/${USER}/${SHOOT}/shot-2.jpg`);
    assert.ok(ctx.tracks.rows[0].lastUsedAt instanceof Date);
  });

  it('slideshow: one Reel of all photos, each on screen for the chosen time', async () => {
    const ctx = setup();
    const track = await readyTrack(ctx);
    const [reel] = await ctx.service.create(USER, {
      mode: 'slideshow',
      photos: [shotPhoto(0), shotPhoto(1), scenePhoto(4), shotPhoto(3)],
      audioTrackId: track.id,
      secondsPerPhoto: 2.5,
      title: 'Wedding collection',
    });
    assert.equal(ctx.reels.rows.length, 1);
    assert.equal(reel.mode, 'slideshow');
    assert.equal(reel.title, 'Wedding collection');
    assert.equal(reel.secondsPerPhoto, 2.5);
    assert.equal(reel.durationSeconds, 10);
    assert.deepEqual(
      reel.photos.map((p) => p.sourceIndex),
      [0, 1, 4, 3],
    );
    assert.equal(reel.thumbnailUrl, `https://files.test/photoshoots/${USER}/${SHOOT}/shot-0.jpg`);
  });

  it('checks the counts, lengths and audio start before anything is made', async () => {
    const ctx = setup();
    const track = await readyTrack(ctx, 20);
    const make = (input: object) =>
      ctx.service.create(USER, { audioTrackId: track.id, mode: 'single', photos: [scenePhoto(0)], ...input } as never);
    await assert.rejects(make({ durationSeconds: 2 }), /3 to 90 seconds/);
    await assert.rejects(make({ durationSeconds: 91 }), /3 to 90 seconds/);
    await assert.rejects(make({ durationSeconds: 10, audioStartSeconds: 19.5 }), /between 0 and 19 s/);
    await assert.rejects(make({ durationSeconds: 10, photos: [] }), /1 to 10 photos/);
    await assert.rejects(make({ durationSeconds: 10, photos: [scenePhoto(0), scenePhoto(0)] }), /chosen twice/);
    await assert.rejects(make({ mode: 'slideshow', secondsPerPhoto: 3 }), /2 to 20 photos/);
    await assert.rejects(
      make({ mode: 'slideshow', secondsPerPhoto: 0.5, photos: [scenePhoto(0), scenePhoto(1)] }),
      /1 to 15 seconds/,
    );
    await assert.rejects(
      make({ mode: 'slideshow', secondsPerPhoto: 1, photos: [scenePhoto(0), scenePhoto(1)] }),
      /would be 2 s long/,
    );
    await assert.rejects(
      make({
        mode: 'slideshow',
        secondsPerPhoto: 11,
        photos: [...[0, 1, 2, 3].map(shotPhoto), ...[0, 1, 2, 3, 4].map(scenePhoto)],
      }),
      /would be 99 s long/,
    );
    await assert.rejects(
      make({ durationSeconds: 10, photos: [shotPhoto(7)] }),
      /Photo 1: Choose a finished photoshoot image/,
    );
    assert.equal(ctx.reels.rows.length, 0);
    assert.equal(ctx.queued.length, 0);
  });

  it('a track still uploading, too many reels at once, or a failed queue leaves nothing behind', async () => {
    const ctx = setup();
    const { started } = await upload(ctx, wav(10));
    await assert.rejects(
      ctx.service.create(USER, {
        mode: 'single',
        photos: [scenePhoto(0)],
        audioTrackId: started.track.id,
        durationSeconds: 5,
      }),
      /still uploading/,
    );
    const track = await readyTrack(ctx);
    ctx.render.failQueue = true;
    await assert.rejects(
      ctx.service.create(USER, { mode: 'single', photos: [scenePhoto(0)], audioTrackId: track.id, durationSeconds: 5 }),
      /queue down/,
    );
    assert.equal(ctx.reels.rows.length, 0);
    ctx.render.failQueue = false;
    for (let i = 0; i < IMAGE_REEL_LIMITS.maxActivePerUser; i++) {
      ctx.reels.rows.push({ id: uuid(), userId: USER, status: EImageReelStatus.Waiting } as MarketingImageReel);
    }
    await assert.rejects(
      ctx.service.create(USER, { mode: 'single', photos: [scenePhoto(0)], audioTrackId: track.id, durationSeconds: 5 }),
      /20 reels being made at a time/,
    );
  });

  it('request validation: modes, photos and limits', async () => {
    const body = (v: object) => plainToInstance(CreateImageReelsRequestModel, v);
    const ok = { mode: 'single', photos: [scenePhoto(1)], audioTrackId: uuid(), durationSeconds: 12 };
    assert.equal((await validate(body(ok))).length, 0);
    assert.ok((await validate(body({ ...ok, mode: 'collage' }))).some((e) => e.property === 'mode'));
    assert.ok((await validate(body({ ...ok, durationSeconds: 200 }))).some((e) => e.property === 'durationSeconds'));
    assert.ok(
      (await validate(body({ ...ok, photos: [{ sourceType: 'imageReel', sourceId: uuid(), sourceIndex: 0 }] }))).some(
        (e) => e.property === 'photos',
      ),
    );
  });
});

// ---------------------------------------------------------------- the worker

describe('photo reels: the worker notebook', () => {
  it('renders on the CPU: 1080×1920 H.264 + AAC 48 kHz, audio from the start second, cut to the Reel, repeated when short', () => {
    for (const needle of [
      'REEL_W, REEL_H, REEL_FPS = 1080, 1920, 30',
      '"-ss", f"{start:.3f}"',
      'return start, audio_len - start < total_s', // shorter than the Reel: the track plays again
      '["-stream_loop", "-1"] if repeat else []',
      'atrim=0:{total_s:.3f}',
      'afade=t=out',
      '"-c:v", "libx264"',
      '"-ar", "48000"',
      '"+faststart"',
      '"-t", f"{total_s:.3f}"',
      'xfade=transition=fade',
      'offset={k * seconds:.3f}',
      'concat=n={count}:v=1:a=0[v]', // plain cuts when this ffmpeg has no cross-fades
      'abs(got - total_s) > 0.75', // the finished file is checked before it is saved
      'headers={"Content-Type": "video/mp4"}',
      'report.send("reelDone"',
      'report.send("reelFailed"',
      'status="completed", failedReels=failed',
    ]) {
      assert.ok(CELL_IMAGE_REELS.includes(needle), needle);
    }
    assert.ok(!/torch|comfy|nvidia-smi/i.test(CELL_IMAGE_REELS), 'no GPU work');
  });

  it('the notebook carries the job (signed URLs, timing) with $ in titles intact', () => {
    const notebook = buildImageReelNotebook({
      jobId: 'job-1',
      token: 't',
      wsUrl: 'wss://ws.test',
      reels: [
        {
          reelId: 'r1',
          title: 'Rings $5 off',
          mode: 'slideshow',
          photoUrls: ['https://files.test/a.jpg', 'https://files.test/b.jpg'],
          audioUrl: 'https://files.test/song.mp3?X-Amz-Signature=$abc',
          audioStartSeconds: 4,
          secondsPerPhoto: 3,
          durationSeconds: 6,
          uploadUrl: 'https://upload.test/out.mp4',
        },
      ],
    });
    const cells = (notebook.cells as { source: string }[]).map((c) => c.source).join('\n');
    assert.ok(cells.includes('Rings $5 off'));
    assert.ok(cells.includes('X-Amz-Signature=$abc'));
    assert.ok(cells.includes('"secondsPerPhoto\\":3'));
  });
});

function renderService(ctx: Ctx) {
  const scheduled: unknown[] = [];
  const events: { reelIds: string[]; refresh: boolean }[] = [];
  const none = {} as never;
  const svc = new MarketingRenderService(
    { websocketUrl: 'wss://ws.test', publicApiBaseUrl: 'https://api.test' } as never,
    ctx.jobs as never,
    { recordOutcome: () => Promise.resolve(), update: () => Promise.resolve() } as never,
    none,
    none,
    none,
    none,
    none,
    ctx.storage as never,
    none,
    none,
    { schedule: (step: unknown) => void scheduled.push(step) } as never,
    none,
    {
      imageReels: (_u: string, reelIds: string[], refresh: boolean) => void events.push({ reelIds, refresh }),
    } as never,
    none,
    none,
    none,
    quiet,
    ctx.reels as never,
  );
  return { svc, scheduled, events };
}

async function queuedReels(ctx: Ctx, mode: 'single' | 'slideshow' = 'single') {
  const track = await readyTrack(ctx);
  ctx.render.queueImageReels = () => Promise.resolve({ id: 'x' }); // the real queue is used below
  return ctx.service.create(USER, {
    mode,
    photos: [scenePhoto(0), scenePhoto(1)],
    audioTrackId: track.id,
    ...(mode === 'single' ? { durationSeconds: 7 } : { secondsPerPhoto: 4 }),
  });
}

describe('photo reels: the render job', () => {
  it('queues one CPU job; the worker gets signed URLs and an upload URL per Reel', async () => {
    const ctx = setup();
    const made = await queuedReels(ctx);
    const { svc, scheduled, events } = renderService(ctx);
    const job = await svc.queueImageReels(USER, made as never);
    assert.equal(job.kind, ERenderJobKind.ImageReel);
    assert.equal(job.payload.imageReel?.reels.length, 2);
    assert.match(
      job.payload.imageReel!.reels[0].outputKey,
      new RegExp(`^image-reels/${USER}/${made[0].id}/reel-\\d+\\.mp4$`),
    );
    assert.deepEqual(scheduled, [{ step: 'dispatch' }]);
    assert.deepEqual(events[0], { reelIds: made.map((r) => r.id), refresh: false });
    assert.equal((svc as unknown as { pipelineOf(j: RenderJob): string }).pipelineOf(job), 'cpu');

    const spec = await (
      svc as unknown as { imageReelNotebookJob(j: RenderJob): Promise<ImageReelNotebookJob> }
    ).imageReelNotebookJob(job);
    assert.equal(spec.reels.length, 2);
    assert.deepEqual(spec.reels[0].photoUrls, [`https://files.test/campaigns/${USER}/${CAMPAIGN}/scene-0.jpg`]);
    assert.match(spec.reels[0].audioUrl, /^https:\/\/files\.test\/audio-tracks\//);
    assert.match(spec.reels[0].uploadUrl, /type=video%2Fmp4$/);
    assert.equal(spec.reels[0].durationSeconds, 7);
    assert.ok(ctx.reels.rows.every((r) => r.status === EImageReelStatus.Rendering));
  });

  it('a Reel whose photo is gone fails on its own; finished Reels are skipped when the job continues', async () => {
    const ctx = setup();
    const made = await queuedReels(ctx);
    const { svc } = renderService(ctx);
    const job = await svc.queueImageReels(USER, made as never);
    ctx.storage.files.delete(`campaigns/${USER}/${CAMPAIGN}/scene-1.jpg`);
    ctx.reels.rows[0].status = EImageReelStatus.Ready;
    await assert.rejects(
      (svc as unknown as { imageReelNotebookJob(j: RenderJob): Promise<unknown> }).imageReelNotebookJob(job),
      /None of the reels/,
    );
    assert.equal(ctx.reels.rows[1].status, EImageReelStatus.Failed);
    assert.match(ctx.reels.rows[1].error ?? '', /photo in this reel is no longer available/);
    assert.equal(ctx.reels.rows[0].status, EImageReelStatus.Ready);
  });

  it('reelDone makes a Reel ready (once its file is stored); reelFailed removes what it left; completed settles the rest', async () => {
    const ctx = setup();
    const made = await queuedReels(ctx, 'single');
    const extra = await ctx.service.create(USER, {
      mode: 'single',
      photos: [scenePhoto(2)],
      audioTrackId: ctx.tracks.rows[0].id,
      durationSeconds: 5,
    });
    const { svc, events } = renderService(ctx);
    const job = await svc.queueImageReels(USER, [...made, ...extra] as never);
    await ctx.jobs.update(job.id, { status: ERenderJobStatus.Running });
    const [one, two, three] = job.payload.imageReel!.reels;
    const send = (event: object) =>
      svc.handleWorkerEvent({ jobId: job.id, token: signMarketingWorkerToken(job.id), ...event });

    ctx.storage.files.set(one.outputKey, Buffer.from('mp4'));
    assert.equal(await send({ stage: 'reelDone', reelId: one.reelId, durationSeconds: 7, progress: 33 }), true);
    let reel = ctx.reels.rows.find((r) => r.id === one.reelId)!;
    assert.equal(reel.status, EImageReelStatus.Ready);
    assert.equal(reel.videoKey, one.outputKey);

    ctx.storage.files.set(two.outputKey, Buffer.from('half'));
    await send({ stage: 'reelFailed', reelId: two.reelId, message: 'One of the photos could not be read' });
    reel = ctx.reels.rows.find((r) => r.id === two.reelId)!;
    assert.equal(reel.status, EImageReelStatus.Failed);
    assert.equal(reel.error, 'One of the photos could not be read');
    assert.ok(!ctx.storage.files.has(two.outputKey), 'the half-made file is removed');

    await send({ stage: 'done', status: 'completed', progress: 100, failedReels: [two.reelId] });
    assert.equal(ctx.reels.rows.find((r) => r.id === three.reelId)!.status, EImageReelStatus.Failed);
    assert.equal(ctx.jobs.rows[0].status, ERenderJobStatus.Done);
    assert.ok(events.some((e) => e.refresh && e.reelIds.includes(one.reelId)));
  });

  it('reelDone without the file arriving fails that Reel; a failed job fails every Reel not finished', async () => {
    const ctx = setup();
    const made = await queuedReels(ctx);
    const { svc } = renderService(ctx);
    const job = await svc.queueImageReels(USER, made as never);
    await ctx.jobs.update(job.id, { status: ERenderJobStatus.Running });
    await svc.handleWorkerEvent({
      jobId: job.id,
      token: signMarketingWorkerToken(job.id),
      stage: 'reelDone',
      reelId: made[0].id,
    });
    assert.equal(ctx.reels.rows[0].status, EImageReelStatus.Failed);
    assert.match(ctx.reels.rows[0].error ?? '', /did not arrive/);
    await (svc as unknown as { failJob(j: RenderJob, m: string): Promise<void> }).failJob(
      (await ctx.jobs.findById(job.id))!,
      'No GPU became free in time — please try again',
    );
    assert.equal(ctx.reels.rows[1].status, EImageReelStatus.Failed);
    assert.equal(ctx.jobs.rows[0].status, ERenderJobStatus.Failed);
  });

  it('a wrong token is refused', async () => {
    const ctx = setup();
    const made = await queuedReels(ctx);
    const { svc } = renderService(ctx);
    const job = await svc.queueImageReels(USER, made as never);
    assert.equal(
      await svc.handleWorkerEvent({ jobId: job.id, token: 'nope', stage: 'reelDone', reelId: made[0].id }),
      false,
    );
  });
});

// ---------------------------------------------------------------- retry, delete, cleanup

describe('photo reels: retry, delete and cleanup', () => {
  it('a failed Reel can be made again; a Reel being made or scheduled cannot be deleted', async () => {
    const ctx = setup();
    const [reel] = await queuedReels(ctx, 'slideshow');
    await assert.rejects(ctx.service.remove(USER, reel.id), /being made/);
    await assert.rejects(ctx.service.retry(USER, reel.id), /Only a reel that failed/);
    ctx.reels.rows[0].status = EImageReelStatus.Failed;
    let queued = 0;
    ctx.render.queueImageReels = () => Promise.resolve({ id: String(++queued) });
    assert.equal((await ctx.service.retry(USER, reel.id)).status, EImageReelStatus.Waiting);
    assert.equal(queued, 1);

    Object.assign(ctx.reels.rows[0], { status: EImageReelStatus.Ready, videoKey: 'image-reels/x/reel.mp4' });
    ctx.storage.files.set('image-reels/x/reel.mp4', Buffer.from('mp4'));
    await ctx.publishing.schedule(USER, {
      sourceType: 'imageReel',
      sourceId: reel.id,
      mediaType: 'REEL',
      caption: 'New',
      scheduledAt: future(2),
    });
    await assert.rejects(ctx.service.remove(USER, reel.id), /scheduled on Instagram/);
    ctx.posts.rows[0].status = 'CANCELLED';
    await ctx.service.remove(USER, reel.id);
    assert.equal(ctx.reels.rows.length, 0);
    assert.ok(!ctx.storage.files.has('image-reels/x/reel.mp4'));
  });

  it('retry needs the audio and photos to still be there', async () => {
    const ctx = setup();
    const [reel] = await queuedReels(ctx);
    ctx.reels.rows[0].status = EImageReelStatus.Failed;
    ctx.storage.files.delete(ctx.reels.rows[0].audioKey);
    await assert.rejects(ctx.service.retry(USER, reel.id), /audio track was deleted/);
  });

  it('cleanup removes uploads never finished and old failed Reels, and keeps the rest', async () => {
    const ctx = setup();
    const kept = await readyTrack(ctx);
    const { started, key } = await upload(ctx, wav(5));
    ctx.tracks.rows.find((t) => t.id === started.track.id)!.createdAt = new Date(Date.now() - 25 * 3_600_000);
    const made = await queuedReels(ctx);
    Object.assign(ctx.reels.rows[0], {
      status: EImageReelStatus.Failed,
      videoKey: 'image-reels/old.mp4',
      updatedAt: new Date(Date.now() - 15 * 86_400_000),
    });
    ctx.storage.files.set('image-reels/old.mp4', Buffer.from('x'));
    Object.assign(ctx.reels.rows[1], { status: EImageReelStatus.Failed, updatedAt: new Date() });

    assert.deepEqual(await ctx.service.cleanup(), { uploads: 1, failedReels: 1 });
    assert.ok(!ctx.storage.files.has(key));
    assert.ok(!ctx.storage.files.has('image-reels/old.mp4'));
    assert.deepEqual(
      ctx.reels.rows.map((r) => r.id),
      [made[1].id],
    );
    assert.ok(
      ctx.tracks.rows.some((t) => t.id === kept.id),
      'tracks the jeweller kept stay',
    );
  });
});

// ---------------------------------------------------------------- scheduling and publishing

async function readyReels(ctx: Ctx, count: number) {
  const track = await readyTrack(ctx);
  const made = await ctx.service.create(USER, {
    mode: 'single',
    photos: [0, 1, 2, 3, 4].slice(0, count).map(scenePhoto),
    audioTrackId: track.id,
    durationSeconds: 10,
  });
  for (const reel of ctx.reels.rows) {
    reel.status = EImageReelStatus.Ready;
    reel.videoKey = `image-reels/${USER}/${reel.id}/reel.mp4`;
    ctx.storage.files.set(reel.videoKey, Buffer.from('mp4'));
  }
  return made;
}

describe('photo reels: scheduled one by one, at their own times', () => {
  it('each Reel at its own time (and caption), as a REEL post', async () => {
    const ctx = setup();
    const made = await readyReels(ctx, 3);
    const times = [future(24), future(48), future(72)];
    const posts = await ctx.publishing.scheduleBatch(USER, {
      caption: 'Shared caption #gold',
      options: { shareToFeed: false, logoOverlay: true },
      posts: made.map((reel, i) => ({
        sourceType: 'imageReel' as const,
        sourceId: reel.id,
        mediaType: 'REEL' as const,
        scheduledAt: times[i],
        ...(i === 1 ? { caption: 'Own caption' } : {}),
      })),
    });
    assert.equal(posts.length, 3);
    assert.deepEqual(
      posts.map((p) => p.scheduledAt.toISOString()),
      times,
    );
    assert.deepEqual(
      posts.map((p) => p.caption),
      ['Shared caption #gold', 'Own caption', 'Shared caption #gold'],
    );
    assert.ok(posts.every((p) => p.mediaType === 'REEL' && p.sourceType === 'imageReel' && !p.items));
    assert.equal(posts[0].assetKey, ctx.reels.rows[0].videoKey);
    assert.deepEqual(posts[0].options, { shareToFeed: false }, 'reel options only (no logo on videos)');
  });

  it('all or nothing: one bad post schedules none', async () => {
    const ctx = setup();
    const made = await readyReels(ctx, 2);
    ctx.reels.rows[1].status = EImageReelStatus.Failed;
    const post = (reel: { id: string }, at: string) => ({
      sourceType: 'imageReel' as const,
      sourceId: reel.id,
      mediaType: 'REEL' as const,
      scheduledAt: at,
    });
    await assert.rejects(
      ctx.publishing.scheduleBatch(USER, { caption: '', posts: [post(made[0], future(1)), post(made[1], future(2))] }),
      /Post 2: This reel could not be made/,
    );
    await assert.rejects(
      ctx.publishing.scheduleBatch(USER, { caption: '', posts: [post(made[0], future(1)), post(made[0], future(2))] }),
      /twice/,
    );
    await assert.rejects(
      ctx.publishing.scheduleBatch(USER, {
        caption: '',
        posts: [post(made[0], new Date(Date.now() - 1000).toISOString())],
      }),
      /Post 1: Choose a time in the future/,
    );
    assert.equal(ctx.posts.rows.length, 0);

    ctx.reels.rows[1].status = EImageReelStatus.Ready;
    ctx.posts.failOnCreate = 2;
    await assert.rejects(
      ctx.publishing.scheduleBatch(USER, { caption: '', posts: [post(made[0], future(1)), post(made[1], future(2))] }),
      /db down/,
    );
    assert.deepEqual(
      ctx.posts.rows.map((p) => p.status),
      ['CANCELLED'],
    );
  });

  it('another user’s Reel, or a Reel posted as a photo, is refused', async () => {
    const ctx = setup();
    const [reel] = await readyReels(ctx, 1);
    await assert.rejects(
      ctx.publishing.schedule(OTHER, {
        sourceType: 'imageReel',
        sourceId: reel.id,
        mediaType: 'REEL',
        caption: '',
        scheduledAt: future(1),
      }),
      /Reel not found/,
    );
    await assert.rejects(
      ctx.publishing.schedule(USER, {
        sourceType: 'imageReel',
        sourceId: reel.id,
        mediaType: 'IMAGE',
        caption: '',
        scheduledAt: future(1),
      }),
      /posted as a reel/,
    );
  });

  it('batch request validation', async () => {
    const body = (v: object) => plainToInstance(ScheduleMarketingPostsBatchRequestModel, v);
    const post = { sourceType: 'imageReel', sourceId: uuid(), mediaType: 'REEL', scheduledAt: future(3) };
    assert.equal((await validate(body({ posts: [post], caption: 'x' }))).length, 0);
    assert.ok((await validate(body({ posts: [] }))).some((e) => e.property === 'posts'));
    assert.ok(
      (await validate(body({ posts: [{ ...post, scheduledAt: 'tomorrow' }] }))).some((e) => e.property === 'posts'),
    );
    assert.ok((await validate(body({ posts: Array(21).fill(post) }))).some((e) => e.property === 'posts'));
  });

  it('published through the Instagram Reel flow; a failure is recorded on the post', async () => {
    const ctx = setup();
    const [first, second] = await readyReels(ctx, 2);
    for (const reel of [first, second]) {
      await ctx.publishing.schedule(USER, {
        sourceType: 'imageReel',
        sourceId: reel.id,
        mediaType: 'REEL',
        caption: 'Hi',
        scheduledAt: future(1),
      });
    }
    ctx.posts.rows[1].status = 'CANCELLED'; // published one at a time below
    let result = await ctx.publishing.publishDuePosts();
    assert.deepEqual(result, { claimed: 1, published: 1, failed: 0, waiting: 0 });
    assert.deepEqual(ctx.published[0], {
      mediaType: 'REEL',
      items: [{ mediaType: 'REEL', url: `https://files.test/${ctx.reels.rows[0].videoKey}` }],
      caption: 'Hi',
      options: null,
    });
    assert.equal(ctx.posts.rows[0].status, 'PUBLISHED');
    assert.equal(ctx.posts.rows[0].instagramMediaId, 'ig-1');

    ctx.posts.rows[1].status = 'SCHEDULED';
    ctx.instagram.failWith = 'Instagram could not process the video (status ERROR)';
    result = await ctx.publishing.publishDuePosts();
    assert.deepEqual(result, { claimed: 1, published: 0, failed: 1, waiting: 0 });
    assert.equal(ctx.posts.rows[1].status, 'FAILED');
    assert.match(ctx.posts.rows[1].error ?? '', /could not process the video/);
  });
});

describe('existing scheduling is unchanged', () => {
  it('a photo, a campaign Reel and a carousel are scheduled as before', async () => {
    const ctx = setup();
    const photo = await ctx.publishing.schedule(USER, {
      sourceType: 'photoshoot',
      sourceId: SHOOT,
      sourceIndex: 1,
      mediaType: 'IMAGE',
      caption: '  Bridal  ',
      scheduledAt: future(5),
      options: { altText: 'Necklace', logoOverlay: false },
    });
    assert.deepEqual(
      [photo.mediaType, photo.assetKey, photo.sourceTitle, photo.caption, photo.items, photo.options],
      [
        'IMAGE',
        `photoshoots/${USER}/${SHOOT}/shot-1.jpg`,
        'Bridal set · Image 2',
        'Bridal',
        null,
        { altText: 'Necklace', logoOverlay: false },
      ],
    );
    const reel = await ctx.publishing.schedule(USER, {
      sourceType: 'campaign',
      sourceId: CAMPAIGN,
      sourceIndex: 2,
      mediaType: 'REEL',
      caption: '',
      scheduledAt: future(6),
    });
    assert.deepEqual(
      [reel.mediaType, reel.assetKey, reel.sourceTitle],
      ['REEL', `campaigns/${USER}/${CAMPAIGN}/scene-2.mp4`, 'Gold ring · Video 3'],
    );
    const carousel = await ctx.publishing.schedule(USER, {
      sourceType: 'campaign',
      sourceId: CAMPAIGN,
      sourceIndex: 0,
      mediaType: 'IMAGE',
      items: [
        { sourceType: 'campaign', sourceId: CAMPAIGN, sourceIndex: 0, mediaType: 'IMAGE' },
        { sourceType: 'photoshoot', sourceId: SHOOT, sourceIndex: 3, mediaType: 'IMAGE' },
      ],
      caption: 'Two',
      scheduledAt: future(7),
    });
    assert.equal(carousel.mediaType, 'CAROUSEL');
    assert.equal(carousel.sourceTitle, 'Gold ring · Image 1 +1');
    assert.deepEqual(
      carousel.items!.map((i) => i.assetKey),
      [`campaigns/${USER}/${CAMPAIGN}/scene-0.jpg`, `photoshoots/${USER}/${SHOOT}/shot-3.jpg`],
    );
  });

  it('checks run in the same order: time, then the Instagram connection, then the media', async () => {
    const ctx = setup({ connected: false });
    const base = { sourceType: 'campaign' as const, sourceId: CAMPAIGN, sourceIndex: 9, mediaType: 'IMAGE' as const };
    await assert.rejects(
      ctx.publishing.schedule(USER, { ...base, caption: '', scheduledAt: new Date(Date.now() - 5).toISOString() }),
      /Choose a time in the future/,
    );
    await assert.rejects(
      ctx.publishing.schedule(USER, { ...base, caption: '', scheduledAt: future(1) }),
      /Connect your Instagram/,
    );
    const connected = setup();
    await assert.rejects(
      connected.publishing.schedule(USER, { ...base, caption: '', scheduledAt: future(1) }),
      /Choose a finished campaign image/,
    );
  });

  it('a scheduled photo is still cropped to 4:5 and its temporary copy removed after publishing', async () => {
    const ctx = setup();
    const key = `campaigns/${USER}/${CAMPAIGN}/scene-0.jpg`;
    ctx.storage.files.set(
      key,
      await sharp({ create: { width: 300, height: 300, channels: 3, background: '#a87' } })
        .jpeg()
        .toBuffer(),
    );
    await ctx.publishing.schedule(USER, {
      sourceType: 'campaign',
      sourceId: CAMPAIGN,
      sourceIndex: 0,
      mediaType: 'IMAGE',
      caption: 'Photo',
      scheduledAt: future(1),
    });
    assert.deepEqual(await ctx.publishing.publishDuePosts(), { claimed: 1, published: 1, failed: 0, waiting: 0 });
    const [item] = ctx.published[0].items;
    assert.equal(item.mediaType, 'IMAGE');
    const temp = decodeURIComponent(item.url.replace('https://files.test/', ''));
    assert.match(temp, /^instagram\/.+\/scheduled-.+-0\.jpg$/);
    assert.ok(ctx.storage.removed.includes(temp));
  });
});

// ---------------------------------------------------------------- scheduling with music

const sceneReel = (sourceIndex: number) => ({
  sourceType: 'campaign' as const,
  sourceId: CAMPAIGN,
  sourceIndex,
  mediaType: 'REEL' as const,
});
const asImage = (p: { sourceType: 'campaign' | 'photoshoot'; sourceId: string; sourceIndex: number }) => ({
  ...p,
  mediaType: 'IMAGE' as const,
});

describe('scheduling with music: photos and reels in the schedule dialog', () => {
  it('a photo, a slideshow and a reel each become a Reel with the track; posts are scheduled at their own times', async () => {
    const ctx = setup();
    const track = await readyTrack(ctx, 40);
    const times = [future(24), future(48), future(72)];
    const posts = await ctx.service.scheduleWithMusic(USER, {
      caption: 'Shared #gold',
      options: { shareToFeed: true },
      music: { audioTrackId: track.id, audioStartSeconds: 5, reelSeconds: 8, secondsPerPhoto: 3 },
      posts: [
        { items: [asImage(shotPhoto(0))], scheduledAt: times[0] },
        { items: [asImage(scenePhoto(0)), asImage(shotPhoto(1))], scheduledAt: times[1], title: 'Wedding set' },
        { items: [sceneReel(2)], scheduledAt: times[2], caption: 'Own caption', options: { firstComment: '#own' } },
      ],
    });

    // One render for all three; each post a REEL of its own Reel, waiting for the video.
    assert.equal(ctx.queued.length, 1);
    const reels = ctx.queued[0].reels;
    assert.deepEqual(
      reels.map((r) => [r.mode, r.durationSeconds, r.secondsPerPhoto, r.audioStartSeconds]),
      [
        ['single', 8, 8, 5],
        ['slideshow', 6, 3, 5],
        ['video', 0, 0, 5],
      ],
    );
    assert.equal(reels[1].title, 'Wedding set');
    assert.equal(reels[2].keepOriginalAudio, true);
    assert.deepEqual(reels[2].photos[0], {
      sourceType: 'campaign',
      sourceId: CAMPAIGN,
      sourceIndex: 2,
      title: 'Gold ring · Video 3',
      imageKey: `campaigns/${USER}/${CAMPAIGN}/scene-2.jpg`,
      videoKey: `campaigns/${USER}/${CAMPAIGN}/scene-2.mp4`,
    });
    assert.ok(new Set(reels.map((r) => r.batchId)).size === 1);
    assert.deepEqual(
      posts.map((p) => [p.mediaType, p.sourceType, p.sourceId, p.assetKey, p.scheduledAt.toISOString(), p.caption]),
      [
        ['REEL', 'imageReel', reels[0].id, '', times[0], 'Shared #gold'],
        ['REEL', 'imageReel', reels[1].id, '', times[1], 'Shared #gold'],
        ['REEL', 'imageReel', reels[2].id, '', times[2], 'Own caption'],
      ],
    );
    // Shared options (shareToFeed: true is Instagram's default, so nothing is stored), or the post's own.
    assert.deepEqual(
      posts.map((p) => p.options),
      [null, null, { firstComment: '#own' }],
    );
    assert.ok(ctx.tracks.rows[0].lastUsedAt);
  });

  it('one post: the time and caption checks still apply, and a bad request leaves nothing behind', async () => {
    const ctx = setup();
    const track = await readyTrack(ctx);
    const music = { audioTrackId: track.id, reelSeconds: 10 };
    await assert.rejects(
      ctx.service.scheduleWithMusic(USER, {
        music,
        posts: [{ items: [asImage(shotPhoto(0))], scheduledAt: new Date(Date.now() - 1000).toISOString() }],
      }),
      /Choose a time in the future/,
    );
    await assert.rejects(
      ctx.service.scheduleWithMusic(USER, {
        music,
        posts: [
          { items: [asImage(shotPhoto(0))], scheduledAt: future(1) },
          { items: [asImage(scenePhoto(0)), sceneReel(1)], scheduledAt: future(2) },
        ],
      }),
      /Post 2: A slideshow with music is made from photos only/,
    );
    await assert.rejects(
      ctx.service.scheduleWithMusic(USER, {
        music: { ...music, reelSeconds: 200 },
        posts: [{ items: [asImage(shotPhoto(0))], scheduledAt: future(1) }],
      }),
      /3 to 90 seconds/,
    );
    await assert.rejects(
      ctx.service.scheduleWithMusic(USER, {
        music: { ...music, audioStartSeconds: 29.5 },
        posts: [{ items: [asImage(shotPhoto(0))], scheduledAt: future(1) }],
      }),
      /Start the audio between 0 and 29 s/,
    );
    await assert.rejects(
      ctx.service.scheduleWithMusic(OTHER, { music, posts: [{ items: [sceneReel(0)], scheduledAt: future(1) }] }),
      NotFoundException,
    );
    const disconnected = setup({ connected: false });
    const theirs = await readyTrack(disconnected);
    await assert.rejects(
      disconnected.service.scheduleWithMusic(USER, {
        music: { audioTrackId: theirs.id, reelSeconds: 10 },
        posts: [{ items: [asImage(shotPhoto(0))], scheduledAt: future(1) }],
      }),
      /Connect your Instagram account/,
    );
    for (const c of [ctx, disconnected]) {
      assert.equal(c.reels.rows.length, 0);
      assert.equal(c.posts.rows.length, 0);
      assert.equal(c.queued.length, 0);
    }
  });

  it('if the render cannot be queued, the posts are cancelled and the Reels removed', async () => {
    const ctx = setup();
    const track = await readyTrack(ctx);
    ctx.render.failQueue = true;
    await assert.rejects(
      ctx.service.scheduleWithMusic(USER, {
        music: { audioTrackId: track.id, reelSeconds: 10 },
        posts: [
          { items: [asImage(shotPhoto(0))], scheduledAt: future(1) },
          { items: [sceneReel(0)], scheduledAt: future(2) },
        ],
      }),
      /queue down/,
    );
    assert.equal(ctx.reels.rows.length, 0);
    assert.deepEqual(
      ctx.posts.rows.map((p) => p.status),
      ['CANCELLED', 'CANCELLED'],
    );
  });

  it('a Reel with music can itself get new music, but not while it is still being made', async () => {
    const ctx = setup();
    const [made] = await readyReels(ctx, 1);
    const ref = { sourceType: 'imageReel' as const, sourceId: made.id, mediaType: 'REEL' as const };
    const music = { audioTrackId: ctx.tracks.rows[0].id, keepOriginalAudio: false };
    await ctx.service.scheduleWithMusic(USER, { music, posts: [{ items: [ref], scheduledAt: future(1) }] });
    const added = ctx.queued.at(-1)!.reels[0];
    assert.equal(added.mode, 'video');
    assert.equal(added.keepOriginalAudio, false);
    assert.equal(added.photos[0].videoKey, ctx.reels.rows[0].videoKey);

    ctx.reels.rows[0].status = EImageReelStatus.Rendering;
    await assert.rejects(
      ctx.service.scheduleWithMusic(USER, { music, posts: [{ items: [ref], scheduledAt: future(1) }] }),
      /still being made/,
    );
  });

  it('request validation', async () => {
    const check = async (body: object) =>
      (await validate(plainToInstance(ScheduleWithMusicRequestModel, body))).map((e) => e.property);
    const post = { items: [asImage(shotPhoto(0))], scheduledAt: future(1) };
    const music = { audioTrackId: USER };
    assert.deepEqual(await check({ music, posts: [post] }), []);
    assert.deepEqual(await check({ posts: [post] }), ['music']);
    assert.deepEqual(await check({ music, posts: [] }), ['posts']);
    assert.deepEqual(await check({ music: { ...music, secondsPerPhoto: 30 }, posts: [post] }), ['music']);
    assert.deepEqual(await check({ music, posts: [{ ...post, items: [] }] }), ['posts']);
  });
});

describe('scheduling with music: publishing waits for the Reel', () => {
  async function scheduledWithMusic(ctx: Ctx) {
    const track = await readyTrack(ctx);
    const [post] = await ctx.service.scheduleWithMusic(USER, {
      caption: 'Now with music',
      music: { audioTrackId: track.id, reelSeconds: 6 },
      posts: [{ items: [asImage(shotPhoto(0))], scheduledAt: future(1) }],
    });
    return { post, reel: ctx.reels.rows[0] };
  }

  it('still being made at its time: the post waits a couple of minutes and is checked again', async () => {
    const ctx = setup();
    const { post } = await scheduledWithMusic(ctx);
    const before = Date.now();
    assert.deepEqual(await ctx.publishing.publishDuePosts(), { claimed: 1, published: 0, failed: 0, waiting: 1 });
    const row = ctx.posts.rows.find((p) => p.id === post.id)!;
    assert.equal(row.status, 'SCHEDULED');
    assert.ok(row.scheduledAt.getTime() >= before + 110_000 && row.scheduledAt.getTime() <= Date.now() + 130_000);
    assert.equal(ctx.published.length, 0);
  });

  it('made by then: published as a Reel with the new video', async () => {
    const ctx = setup();
    const { post, reel } = await scheduledWithMusic(ctx);
    reel.status = EImageReelStatus.Ready;
    reel.videoKey = `image-reels/${USER}/${reel.id}/reel-1.mp4`;
    ctx.storage.files.set(reel.videoKey, Buffer.from('mp4'));
    assert.deepEqual(await ctx.publishing.publishDuePosts(), { claimed: 1, published: 1, failed: 0, waiting: 0 });
    assert.deepEqual(ctx.published[0].items, [{ mediaType: 'REEL', url: `https://files.test/${reel.videoKey}` }]);
    assert.equal(ctx.posts.rows.find((p) => p.id === post.id)!.status, 'PUBLISHED');
  });

  it('could not be made, or stuck for half a day: the post fails and says why', async () => {
    const ctx = setup();
    const { post, reel } = await scheduledWithMusic(ctx);
    reel.status = EImageReelStatus.Failed;
    reel.error = 'One of the photos could not be read';
    assert.deepEqual(await ctx.publishing.publishDuePosts(), { claimed: 1, published: 0, failed: 1, waiting: 0 });
    const row = ctx.posts.rows.find((p) => p.id === post.id)!;
    assert.equal(row.status, 'FAILED');
    assert.match(row.error ?? '', /could not be made: One of the photos could not be read/);

    const stuck = setup();
    const waiting = await scheduledWithMusic(stuck);
    waiting.reel.createdAt = new Date(Date.now() - 13 * 3_600_000);
    assert.deepEqual(await stuck.publishing.publishDuePosts(), { claimed: 1, published: 0, failed: 1, waiting: 0 });
    assert.match(stuck.posts.rows[0].error ?? '', /took too long/);
  });

  it('a Reel scheduled with music cannot be deleted while its post is open', async () => {
    const ctx = setup();
    const { reel } = await scheduledWithMusic(ctx);
    reel.status = EImageReelStatus.Ready;
    reel.videoKey = 'image-reels/x.mp4';
    await assert.rejects(ctx.service.remove(USER, reel.id), /scheduled on Instagram/);
  });
});

describe('music added to a Reel: the render job', () => {
  it('the worker gets the video, keep-its-sound flag, and stores the real length when done', async () => {
    const ctx = setup();
    const track = await readyTrack(ctx);
    ctx.render.queueImageReels = () => Promise.resolve({ id: 'x' });
    await ctx.service.scheduleWithMusic(USER, {
      music: { audioTrackId: track.id },
      posts: [{ items: [sceneReel(1)], scheduledAt: future(1) }],
    });
    const { svc } = renderService(ctx);
    const job = await svc.queueImageReels(USER, ctx.reels.rows as never);
    const spec = await (
      svc as unknown as { imageReelNotebookJob(j: RenderJob): Promise<ImageReelNotebookJob> }
    ).imageReelNotebookJob(job);
    assert.equal(spec.reels[0].mode, 'video');
    assert.deepEqual(spec.reels[0].photoUrls, []);
    assert.equal(spec.reels[0].videoUrl, `https://files.test/campaigns/${USER}/${CAMPAIGN}/scene-1.mp4`);
    assert.equal(spec.reels[0].keepOriginalAudio, true);

    await ctx.jobs.update(job.id, { status: ERenderJobStatus.Running });
    const [planned] = job.payload.imageReel!.reels;
    ctx.storage.files.set(planned.outputKey, Buffer.from('mp4'));
    await svc.handleWorkerEvent({
      jobId: job.id,
      token: signMarketingWorkerToken(job.id),
      stage: 'reelDone',
      reelId: planned.reelId,
      durationSeconds: 6.04,
      progress: 100,
    } as never);
    assert.equal(ctx.reels.rows[0].status, EImageReelStatus.Ready);
    assert.equal(ctx.reels.rows[0].durationSeconds, 6.04);
  });

  it('a Reel whose video is gone fails on its own', async () => {
    const ctx = setup();
    const track = await readyTrack(ctx);
    ctx.render.queueImageReels = () => Promise.resolve({ id: 'x' });
    await ctx.service.scheduleWithMusic(USER, {
      music: { audioTrackId: track.id },
      posts: [{ items: [sceneReel(1)], scheduledAt: future(1) }],
    });
    ctx.storage.files.delete(`campaigns/${USER}/${CAMPAIGN}/scene-1.mp4`);
    const { svc } = renderService(ctx);
    const job = await svc.queueImageReels(USER, ctx.reels.rows as never);
    await assert.rejects(
      (svc as unknown as { imageReelNotebookJob(j: RenderJob): Promise<unknown> }).imageReelNotebookJob(job),
      /None of the reels/,
    );
    assert.match(ctx.reels.rows[0].error ?? '', /The video is no longer available/);
  });

  it('the notebook keeps the picture, mixes the Reel’s own sound under the music, or replaces it', () => {
    for (const needle of [
      'if spec.get("mode") == "video"',
      'total_s = min(video_len, VIDEO_MAX_S)',
      'keep = bool(spec.get("keepOriginalAudio")) and video_sound',
      'amerge=inputs=2,pan=stereo|c0=0.9*c0+c2|c1=0.9*c1+c3[a]',
      'picture = ["-map", "0:v:0", "-c:v", "copy"]',
      'raise ReelError("The video is shorter than 3 seconds")',
    ]) {
      assert.ok(CELL_IMAGE_REELS.includes(needle), needle);
    }
  });
});
