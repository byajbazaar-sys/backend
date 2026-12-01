import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { EAttachmentMimeType } from '@shared-libs';
import { randomUUID } from 'crypto';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import {
  CreateAudioUploadInput,
  CreateImageReelsInput,
  PostMusicInput,
  ScheduleWithMusicInput,
} from './image-reel-inputs';
import { AudioTrackView, AudioUploadView, ImageReelView } from './image-reel-views';
import {
  AUDIO_TRACK_MIME_TYPES,
  AudioTrackFormat,
  EAudioTrackStatus,
  EImageReelStatus,
  ERenderJobKind,
  IMAGE_REEL_LIMITS,
  IMarketingAudioTracksRepository,
  IMarketingFileStorage,
  IMarketingImageReelsRepository,
  IMarketingScheduledPostsRepository,
  IRenderJobsRepository,
  ImageReelPhoto,
  MARKETING_AUDIO_TRACKS_REPOSITORY,
  MARKETING_FILE_STORAGE,
  MARKETING_IMAGE_REELS_REPOSITORY,
  MARKETING_SCHEDULED_POSTS_REPOSITORY,
  MarketingAudioTrack,
  MarketingEvents,
  MarketingImageReel,
  MarketingKeys,
  MarketingPostSourceType,
  MarketingScheduledPost,
  RENDER_JOBS_REPOSITORY,
  RenderJob,
  probeAudio,
} from '../../../shared';
import { MarketingPublishingService, ScheduleMarketingPostItemInput } from '../../instagram';
import { MarketingRenderService, kaggleJobStatus } from '../../kaggle';

const L = IMAGE_REEL_LIMITS;
/** Upload type → the extension the stored file gets (its real format is read from the bytes once it arrives). */
const UPLOAD_EXT: Record<string, AudioTrackFormat> = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/x-aac': 'aac',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/ogg': 'ogg',
  'audio/opus': 'ogg',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
};
/** Uploads never finished are removed after this long. */
const UNFINISHED_UPLOAD_MS = 24 * 60 * 60 * 1000;
/** Failed Reels stay listed (with what went wrong) this long, then they are cleaned up. */
const FAILED_REEL_KEEP_MS = 14 * 24 * 60 * 60 * 1000;
const LIST_LIMIT = 100;

type NewReel = Omit<MarketingImageReel, 'id' | 'createdAt' | 'updatedAt'>;
/** What every Reel of one request shares. */
type ReelCommon = Pick<
  NewReel,
  | 'userId'
  | 'batchId'
  | 'audioTrackId'
  | 'audioKey'
  | 'audioName'
  | 'audioStartSeconds'
  | 'videoKey'
  | 'status'
  | 'progress'
  | 'error'
>;

const seconds = (value: number) => `${Number.isInteger(value) ? value : value.toFixed(1)} s`;
const tidyName = (name: string) =>
  name
    .replace(/[\\/]/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 255) || 'Audio';

/**
 * Photos + audio → Reels. The jeweller uploads an audio track they have the rights to (straight to storage with a
 * signed URL, checked once it arrives), picks finished marketing photos, and gets one Reel per photo or one slideshow
 * Reel — the photo(s) on screen for the time they chose, the track cut to match. Reels are made by a worker (ffmpeg,
 * MarketingRenderService.queueImageReels), never in the request, and are then scheduled like any other Reel.
 */
@Injectable()
export class MarketingImageReelsService {
  constructor(
    @Inject(MARKETING_AUDIO_TRACKS_REPOSITORY) private readonly tracks: IMarketingAudioTracksRepository,
    @Inject(MARKETING_IMAGE_REELS_REPOSITORY) private readonly reels: IMarketingImageReelsRepository,
    @Inject(MARKETING_SCHEDULED_POSTS_REPOSITORY) private readonly posts: IMarketingScheduledPostsRepository,
    @Inject(RENDER_JOBS_REPOSITORY) private readonly jobs: IRenderJobsRepository,
    @Inject(MARKETING_FILE_STORAGE) private readonly storage: IMarketingFileStorage,
    private readonly render: MarketingRenderService,
    private readonly publishing: MarketingPublishingService,
    private readonly events: MarketingEvents,
    @InjectPinoLogger(MarketingImageReelsService.name) private readonly logger: PinoLogger,
  ) {}

  // ---------------------------------------------------------------- audio tracks

  /** Starts an upload: the track (UPLOADING) and a signed URL to PUT the file to. Nothing large goes through the API. */
  async createAudioUpload(userId: string, input: CreateAudioUploadInput): Promise<AudioUploadView> {
    if (input.rightsConfirmed !== true) {
      throw new BadRequestException('Confirm that you have the rights to use this audio.');
    }
    const ext = UPLOAD_EXT[input.mimeType];
    if (!ext || !(AUDIO_TRACK_MIME_TYPES as readonly string[]).includes(input.mimeType)) {
      throw new BadRequestException('Upload an MP3, M4A, AAC, WAV, OGG or FLAC audio file.');
    }
    if (!Number.isInteger(input.bytes) || input.bytes <= 0 || input.bytes > L.audioMaxBytes) {
      throw new BadRequestException(`The audio file must be under ${L.audioMaxBytes / 1024 / 1024} MB.`);
    }
    const existing = await this.tracks.listForUser(userId);
    if (existing.length >= L.maxTracksPerUser) {
      throw new BadRequestException(`You can keep ${L.maxTracksPerUser} audio tracks. Delete one you no longer use.`);
    }
    const track = await this.tracks.create({
      userId,
      name: tidyName(input.fileName),
      key: '',
      format: null,
      mimeType: input.mimeType,
      bytes: null,
      durationSeconds: null,
      status: EAudioTrackStatus.Uploading,
      rightsConfirmedAt: new Date(),
      lastUsedAt: null,
    });
    const key = MarketingKeys.audioTrack(userId, track.id, ext);
    const saved = (await this.tracks.update(track.id, { key })) ?? { ...track, key };
    return {
      track: await this.trackView(saved),
      // The signature covers the type: the browser must send exactly this Content-Type.
      uploadUrl: await this.storage.generateUploadUrlAsync(key, input.mimeType as EAttachmentMimeType),
      uploadHeaders: { 'Content-Type': input.mimeType },
      inlineMaxBytes: L.audioInlineMaxBytes,
    };
  }

  /**
   * The same upload through the API (base64), for small files when the browser cannot PUT to storage directly. Stored
   * with the track's own signed URL, then checked exactly like a direct upload.
   */
  async uploadAudioInline(userId: string, id: string, base64: string): Promise<AudioTrackView> {
    const track = await this.ownedTrack(userId, id);
    if (track.status !== EAudioTrackStatus.Uploading) return this.trackView(track);
    const data = Buffer.from(String(base64 ?? '').replace(/^data:[^;]+;base64,/, ''), 'base64');
    if (!data.length) throw new BadRequestException('The audio file is empty.');
    if (data.length > L.audioInlineMaxBytes) {
      throw new BadRequestException(
        `Through this route the audio must be under ${L.audioInlineMaxBytes / 1024 / 1024} MB.`,
      );
    }
    const url = await this.storage.generateUploadUrlAsync(track.key, track.mimeType as EAttachmentMimeType);
    const put = await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': track.mimeType },
      body: data,
      signal: AbortSignal.timeout(20_000),
    });
    if (!put.ok) throw new Error(`Audio upload to storage failed (${put.status})`);
    return this.confirmAudio(userId, id);
  }

  /**
   * The upload arrived: size, real format (from the bytes, not the name) and length are checked. A file that fails is
   * removed with its track, and the error names the problem.
   */
  async confirmAudio(userId: string, id: string): Promise<AudioTrackView> {
    const track = await this.ownedTrack(userId, id);
    if (track.status === EAudioTrackStatus.Ready) return this.trackView(track);
    const size = await this.storage.sizeAsync(track.key);
    if (size === null) throw new BadRequestException('The audio file has not arrived yet. Upload it again.');
    const reject = async (problem: string): Promise<never> => {
      await this.dropTrack(track);
      throw new BadRequestException(`"${track.name}" ${problem}.`);
    };
    if (size > L.audioMaxBytes) return reject(`is larger than ${L.audioMaxBytes / 1024 / 1024} MB`);
    const data = await this.storage.readAsync(track.key);
    if (!data?.length) return reject('is empty');
    const probe = probeAudio(data);
    if ('problem' in probe) return reject(probe.problem);
    if (probe.durationSeconds < L.audioMinSeconds) {
      return reject(`is too short (${seconds(probe.durationSeconds)}; at least ${L.audioMinSeconds} s)`);
    }
    if (probe.durationSeconds > L.audioMaxSeconds) {
      return reject(`is longer than ${L.audioMaxSeconds / 60} minutes — trim it first`);
    }
    const ready = await this.tracks.update(track.id, {
      status: EAudioTrackStatus.Ready,
      format: probe.format,
      bytes: data.length,
      durationSeconds: probe.durationSeconds,
    });
    return this.trackView(ready ?? track);
  }

  async listAudio(userId: string): Promise<AudioTrackView[]> {
    const tracks = (await this.tracks.listForUser(userId)).filter((t) => t.status === EAudioTrackStatus.Ready);
    return Promise.all(tracks.map((t) => this.trackView(t)));
  }

  /** A track still needed by Reels being made stays; finished Reels keep their own video. */
  async deleteAudio(userId: string, id: string): Promise<void> {
    const track = await this.ownedTrack(userId, id);
    if ((await this.reels.countActiveForTrack(track.id)) > 0) {
      throw new ConflictException('Reels are being made with this track. Delete it once they are ready.');
    }
    await this.reels.detachTrack(track.id);
    await this.dropTrack(track);
  }

  // ---------------------------------------------------------------- reels

  /**
   * Makes Reels from finished marketing photos and an uploaded track: one per photo (`single`, each `durationSeconds`
   * long) or one slideshow (`secondsPerPhoto` each). Everything is checked before anything is created; the Reels are
   * then made by a worker in one job.
   */
  async create(userId: string, input: CreateImageReelsInput): Promise<ImageReelView[]> {
    if (input.mode !== 'single' && input.mode !== 'slideshow') {
      throw new BadRequestException('Choose one reel per photo or a slideshow.');
    }
    const slideshow = input.mode === 'slideshow';
    const count = input.photos?.length ?? 0;
    if (!slideshow && (count < 1 || count > L.singleMaxPhotos)) {
      throw new BadRequestException(`Choose 1 to ${L.singleMaxPhotos} photos (each becomes its own reel).`);
    }
    if (slideshow && (count < L.slideshowMinPhotos || count > L.slideshowMaxPhotos)) {
      throw new BadRequestException(`A slideshow needs ${L.slideshowMinPhotos} to ${L.slideshowMaxPhotos} photos.`);
    }
    const keys = input.photos.map((p) => `${p.sourceType}:${p.sourceId}:${p.sourceIndex}`);
    if (new Set(keys).size !== keys.length) throw new BadRequestException('The same photo is chosen twice.');

    const { secondsPerPhoto, durationSeconds } = slideshow
      ? this.slideshowTiming(input.secondsPerPhoto, count)
      : this.singleTiming(input.durationSeconds);
    const track = await this.readyTrack(userId, input.audioTrackId);
    const start = this.audioStart(track, input.audioStartSeconds);
    const making = slideshow ? 1 : count;
    if ((await this.reels.countActiveForUser(userId)) + making > L.maxActivePerUser) {
      throw new BadRequestException(
        `You can have ${L.maxActivePerUser} reels being made at a time. Try again once some are ready.`,
      );
    }
    const photos = await this.resolvePhotos(userId, input.photos);

    const batchId = randomUUID();
    const common = {
      userId,
      batchId,
      mode: input.mode,
      audioTrackId: track.id,
      audioKey: track.key,
      audioName: track.name,
      audioStartSeconds: start,
      secondsPerPhoto,
      durationSeconds,
      videoKey: null,
      status: EImageReelStatus.Waiting,
      progress: 0,
      error: null,
    };
    const rows = slideshow
      ? [{ ...common, title: (input.title?.trim() || `${photos[0].title} · slideshow`).slice(0, 255), photos }]
      : photos.map((photo) => ({ ...common, title: photo.title.slice(0, 255), photos: [photo] }));
    const created = await this.reels.createMany(rows);
    try {
      await this.render.queueImageReels(userId, created);
    } catch (err) {
      for (const reel of created) await this.reels.delete(reel.id);
      throw err;
    }
    await this.tracks.update(track.id, { lastUsedAt: new Date() });
    this.logger.info(
      { userId, batchId, mode: input.mode, reels: created.length, photos: count, durationSeconds },
      'Photo reels queued',
    );
    return this.views(userId, created);
  }

  /**
   * Scheduling with music (the schedule dialog's "Add music"): each post's photo becomes a Reel, several photos one
   * slideshow Reel, and a Reel gets the track added (its own sound kept under the music, or replaced). The Reels and
   * the posts are created together — all of them or none — and each post goes out at its own time; one whose Reel is
   * still being made then waits for it (MarketingPublishingService.publishDuePosts).
   */
  async scheduleWithMusic(userId: string, input: ScheduleWithMusicInput): Promise<MarketingScheduledPost[]> {
    const posts = input.posts ?? [];
    if (!posts.length) throw new BadRequestException('Choose at least one photo or reel.');
    if (posts.length > L.singleMaxPhotos) {
      throw new BadRequestException(`Schedule up to ${L.singleMaxPhotos} posts with music at a time.`);
    }
    const music = input.music;
    if (!music?.audioTrackId) throw new BadRequestException('Choose the music to add.');
    const track = await this.readyTrack(userId, music.audioTrackId);
    const common: ReelCommon = {
      userId,
      batchId: randomUUID(),
      audioTrackId: track.id,
      audioKey: track.key,
      audioName: track.name,
      audioStartSeconds: this.audioStart(track, music.audioStartSeconds),
      videoKey: null,
      status: EImageReelStatus.Waiting,
      progress: 0,
      error: null,
    };
    const rows: NewReel[] = [];
    for (const [i, post] of posts.entries()) {
      try {
        rows.push(await this.musicReel(userId, post.items ?? [], music, common, post.title));
      } catch (err) {
        if (posts.length > 1 && (err instanceof BadRequestException || err instanceof NotFoundException)) {
          throw new BadRequestException(`Post ${i + 1}: ${err.message}`);
        }
        throw err;
      }
    }
    if ((await this.reels.countActiveForUser(userId)) + rows.length > L.maxActivePerUser) {
      throw new BadRequestException(
        `You can have ${L.maxActivePerUser} reels with music being made at a time. Try again once some are posted.`,
      );
    }

    const created = await this.reels.createMany(rows);
    const reelRef = (reel: MarketingImageReel) => ({
      sourceType: 'imageReel' as const,
      sourceId: reel.id,
      mediaType: 'REEL' as const,
    });
    let scheduled: MarketingScheduledPost[];
    try {
      scheduled =
        created.length === 1
          ? [
              await this.publishing.schedule(userId, {
                ...reelRef(created[0]),
                scheduledAt: posts[0].scheduledAt,
                caption: posts[0].caption ?? input.caption ?? '',
                options: posts[0].options ?? input.options,
              }),
            ]
          : await this.publishing.scheduleBatch(userId, {
              posts: created.map((reel, i) => ({
                ...reelRef(reel),
                scheduledAt: posts[i].scheduledAt,
                caption: posts[i].caption,
                options: posts[i].options,
              })),
              caption: input.caption,
              options: input.options,
            });
    } catch (err) {
      for (const reel of created) await this.reels.delete(reel.id);
      throw err;
    }
    try {
      await this.render.queueImageReels(userId, created);
    } catch (err) {
      for (const post of scheduled) await this.posts.cancelForUser(post.id, userId).catch(() => false);
      for (const reel of created) await this.reels.delete(reel.id);
      throw err;
    }
    await this.tracks.update(track.id, { lastUsedAt: new Date() });
    this.logger.info(
      { userId, batchId: common.batchId, posts: scheduled.length, modes: created.map((r) => r.mode) },
      'Posts with music scheduled',
    );
    return scheduled;
  }

  async list(userId: string): Promise<ImageReelView[]> {
    return this.views(userId, await this.reels.listForUser(userId, LIST_LIMIT));
  }

  async get(userId: string, id: string): Promise<ImageReelView> {
    const [view] = await this.views(userId, [await this.ownedReel(userId, id)]);
    return view;
  }

  /** A Reel that failed, made again with the same photos and track (both must still be there). */
  async retry(userId: string, id: string): Promise<ImageReelView> {
    const reel = await this.ownedReel(userId, id);
    if (reel.status !== EImageReelStatus.Failed) throw new ConflictException('Only a reel that failed can be retried.');
    if (!(await this.storage.existsAsync(reel.audioKey))) {
      throw new BadRequestException('Its audio track was deleted. Make a new reel instead.');
    }
    for (const photo of reel.photos) {
      const key = reel.mode === 'video' ? photo.videoKey : photo.imageKey;
      if (!key || !(await this.storage.existsAsync(key))) {
        throw new BadRequestException(`"${photo.title}" is no longer available. Make a new reel instead.`);
      }
    }
    if ((await this.reels.countActiveForUser(userId)) + 1 > L.maxActivePerUser) {
      throw new BadRequestException(`You can have ${L.maxActivePerUser} reels being made at a time.`);
    }
    const waiting = await this.reels.update(reel.id, { status: EImageReelStatus.Waiting, progress: 0, error: null });
    await this.render.queueImageReels(userId, [waiting ?? reel]);
    return this.get(userId, id);
  }

  /** Not while it is being made or scheduled to be posted; its video goes with it. */
  async remove(userId: string, id: string): Promise<void> {
    const reel = await this.ownedReel(userId, id);
    if (reel.status === EImageReelStatus.Waiting || reel.status === EImageReelStatus.Rendering) {
      throw new ConflictException('This reel is being made. Delete it once it is ready.');
    }
    if (await this.posts.hasOpenForSource(userId, 'imageReel', reel.id)) {
      throw new ConflictException('This reel is scheduled on Instagram. Cancel the post first.');
    }
    if (reel.videoKey) await this.storage.removeAsync(reel.videoKey).catch(() => false);
    await this.reels.delete(reel.id);
    await this.events.imageReels(userId, [reel.id], true);
  }

  /**
   * Housekeeping (hourly): uploads never finished, and Reels that failed long ago (with any file they left). Tracks
   * the jeweller kept are theirs to delete.
   */
  async cleanup(now = new Date()): Promise<{ uploads: number; failedReels: number }> {
    const unfinished = await this.tracks.listUnfinished(new Date(now.getTime() - UNFINISHED_UPLOAD_MS), 100);
    for (const track of unfinished) await this.dropTrack(track);
    const failed = await this.reels.listFailedBefore(new Date(now.getTime() - FAILED_REEL_KEEP_MS), 100);
    let failedReels = 0;
    for (const reel of failed) {
      if (await this.posts.hasOpenForSource(reel.userId, 'imageReel', reel.id)) continue;
      if (reel.videoKey) await this.storage.removeAsync(reel.videoKey).catch(() => false);
      await this.reels.delete(reel.id);
      failedReels += 1;
    }
    if (unfinished.length || failedReels) {
      this.logger.info({ uploads: unfinished.length, failedReels }, 'Photo reels: cleaned up');
    }
    return { uploads: unfinished.length, failedReels };
  }

  // ---------------------------------------------------------------- helpers

  /**
   * One post's Reel with music: one photo (`single`), 2+ photos (`slideshow`, photos only) or a finished Reel the
   * track is added to (`video`, as long as that Reel).
   */
  private async musicReel(
    userId: string,
    items: ScheduleMarketingPostItemInput[],
    music: PostMusicInput,
    common: ReelCommon,
    title?: string,
  ): Promise<NewReel> {
    if (!items.length) throw new BadRequestException('Choose a photo or reel.');
    if (items.length > 1) {
      if (items.some((item) => item.mediaType !== 'IMAGE')) {
        throw new BadRequestException('A slideshow with music is made from photos only. Post reels on their own.');
      }
      if (items.length > L.slideshowMaxPhotos) {
        throw new BadRequestException(`A slideshow can have up to ${L.slideshowMaxPhotos} photos.`);
      }
      const keys = items.map((p) => `${p.sourceType}:${p.sourceId}:${p.sourceIndex}`);
      if (new Set(keys).size !== keys.length) throw new BadRequestException('The same photo is chosen twice.');
      const timing = this.slideshowTiming(music.secondsPerPhoto, items.length);
      const photos = await this.resolvePhotos(userId, items);
      return {
        ...common,
        ...timing,
        mode: 'slideshow',
        title: (title?.trim() || `${photos[0].title} · slideshow`).slice(0, 255),
        photos,
      };
    }
    const [item] = items;
    if (item.mediaType === 'IMAGE') {
      const [photo] = await this.resolvePhotos(userId, [item]);
      return {
        ...common,
        ...this.singleTiming(music.reelSeconds),
        mode: 'single',
        title: photo.title,
        photos: [photo],
      };
    }
    const source = await this.publishing.resolveSource(userId, item);
    if (source.pending) throw new BadRequestException('This reel is still being made. Add music once it is ready.');
    if (!(await this.storage.existsAsync(source.assetKey))) {
      throw new BadRequestException(`"${source.title}" is no longer available.`);
    }
    return {
      ...common,
      mode: 'video',
      title: source.title.slice(0, 255),
      photos: [
        {
          sourceType: item.sourceType,
          sourceId: item.sourceId,
          sourceIndex: item.sourceIndex ?? null,
          title: source.title,
          imageKey: source.thumbnailKey ?? '',
          videoKey: source.assetKey,
        },
      ],
      // The video's own length (known once it is made).
      secondsPerPhoto: 0,
      durationSeconds: 0,
      keepOriginalAudio: music.keepOriginalAudio !== false,
    };
  }

  /** Finished marketing photos (campaign scene images, photoshoot photos), checked and named "Photo N" on errors. */
  private async resolvePhotos(
    userId: string,
    inputs: { sourceType: MarketingPostSourceType; sourceId: string; sourceIndex?: number }[],
  ): Promise<ImageReelPhoto[]> {
    const photos: ImageReelPhoto[] = [];
    for (const [i, input] of inputs.entries()) {
      const sourceType = input.sourceType;
      if (sourceType !== 'campaign' && sourceType !== 'photoshoot') {
        throw new BadRequestException(`Photo ${i + 1}: choose a campaign or photoshoot photo.`);
      }
      const photo = { sourceType, sourceId: input.sourceId, sourceIndex: input.sourceIndex ?? null };
      try {
        const source = await this.publishing.resolveSource(userId, {
          ...photo,
          sourceIndex: input.sourceIndex,
          mediaType: 'IMAGE',
        });
        photos.push({ ...photo, title: source.title, imageKey: source.assetKey });
      } catch (err) {
        if (err instanceof BadRequestException || err instanceof NotFoundException) {
          throw new BadRequestException(`Photo ${i + 1}: ${err.message}`);
        }
        throw err;
      }
    }
    return photos;
  }

  /** A track whose upload has arrived and passed the checks. */
  private async readyTrack(userId: string, id: string): Promise<MarketingAudioTrack> {
    const track = await this.ownedTrack(userId, id);
    if (track.status !== EAudioTrackStatus.Ready || !track.durationSeconds) {
      throw new BadRequestException('This audio track is still uploading. Try again in a moment.');
    }
    return track;
  }

  /** Where in the track the music starts: inside it, with at least a second left. */
  private audioStart(track: MarketingAudioTrack, value?: number): number {
    const length = track.durationSeconds ?? 0;
    const start = Number(value ?? 0);
    if (!Number.isFinite(start) || start < 0 || start > length - 1) {
      throw new BadRequestException(
        `Start the audio between 0 and ${Math.floor(length - 1)} s (the track is ${seconds(length)}).`,
      );
    }
    return Math.round(start * 10) / 10;
  }

  /** A Reel of one photo: its length, within Instagram's and our limits. */
  private singleTiming(value?: number): { secondsPerPhoto: number; durationSeconds: number } {
    const total = Math.round(Number(value) * 10) / 10;
    if (!Number.isFinite(total) || total < L.reelMinSeconds || total > L.reelMaxSeconds) {
      throw new BadRequestException(`Make each reel ${L.reelMinSeconds} to ${L.reelMaxSeconds} seconds long.`);
    }
    return { secondsPerPhoto: total, durationSeconds: total };
  }

  /** A slideshow: each photo's time on screen and the Reel's length. */
  private slideshowTiming(
    value: number | undefined,
    count: number,
  ): { secondsPerPhoto: number; durationSeconds: number } {
    const round = (v: number) => Math.round(v * 10) / 10;
    const per = round(Number(value));
    if (!Number.isFinite(per) || per < L.slideMinSeconds || per > L.slideMaxSeconds) {
      throw new BadRequestException(
        `Show each photo for ${L.slideMinSeconds} to ${L.slideMaxSeconds} seconds in a slideshow.`,
      );
    }
    const total = round(per * count);
    if (total < L.reelMinSeconds || total > L.reelMaxSeconds) {
      throw new BadRequestException(
        `The slideshow would be ${seconds(total)} long; a reel must be ${L.reelMinSeconds}–${L.reelMaxSeconds} s.`,
      );
    }
    return { secondsPerPhoto: per, durationSeconds: total };
  }

  private async ownedTrack(userId: string, id: string): Promise<MarketingAudioTrack> {
    const track = await this.tracks.findForUser(id, userId);
    if (!track) throw new NotFoundException('Audio track not found');
    return track;
  }

  private async ownedReel(userId: string, id: string): Promise<MarketingImageReel> {
    const reel = await this.reels.findForUser(id, userId);
    if (!reel) throw new NotFoundException('Reel not found');
    return reel;
  }

  /** Removes a track's file (unless a Reel being made still reads it) and its row. */
  private async dropTrack(track: MarketingAudioTrack): Promise<void> {
    if (track.key && !(await this.reels.audioKeyInUse(track.key))) {
      await this.storage.removeAsync(track.key).catch(() => false);
    }
    await this.tracks.delete(track.id);
  }

  private url(key?: string | null): Promise<string | undefined> {
    return key
      ? this.storage
          .getUrlAsync(key)
          .then((u) => u ?? undefined)
          .catch(() => undefined)
      : Promise.resolve(undefined);
  }

  private async trackView(track: MarketingAudioTrack): Promise<AudioTrackView> {
    return {
      id: track.id,
      name: track.name,
      format: track.format,
      bytes: track.bytes,
      durationSeconds: track.durationSeconds,
      status: track.status,
      url: track.status === EAudioTrackStatus.Ready ? await this.url(track.key) : undefined,
      createdAt: track.createdAt,
      lastUsedAt: track.lastUsedAt ?? null,
    };
  }

  private async views(userId: string, reels: MarketingImageReel[]): Promise<ImageReelView[]> {
    const open = reels.some((r) => r.status === EImageReelStatus.Waiting || r.status === EImageReelStatus.Rendering)
      ? await this.jobs.listOpenFor({ userId, kind: ERenderJobKind.ImageReel })
      : [];
    const jobOf = (id: string): RenderJob | undefined =>
      open.find((job) => job.payload.imageReel?.reels.some((r) => r.reelId === id));
    return Promise.all(
      reels.map(async (reel) => {
        const photos = await Promise.all(
          reel.photos.map(async (photo) => ({
            sourceType: photo.sourceType,
            sourceId: photo.sourceId,
            sourceIndex: photo.sourceIndex,
            title: photo.title,
            imageUrl: await this.url(photo.imageKey),
          })),
        );
        const job = jobOf(reel.id);
        return {
          id: reel.id,
          batchId: reel.batchId,
          mode: reel.mode,
          title: reel.title,
          photos,
          audioTrackId: reel.audioTrackId,
          audioName: reel.audioName,
          audioStartSeconds: reel.audioStartSeconds,
          secondsPerPhoto: reel.secondsPerPhoto,
          durationSeconds: reel.durationSeconds,
          status: reel.status,
          progress: reel.status === EImageReelStatus.Ready ? 100 : (job?.progress ?? reel.progress),
          error: reel.error ?? null,
          videoUrl: reel.status === EImageReelStatus.Ready ? await this.url(reel.videoKey) : undefined,
          thumbnailUrl: photos[0]?.imageUrl,
          createdAt: reel.createdAt,
          job: job ? kaggleJobStatus(job) : null,
        };
      }),
    );
  }
}
