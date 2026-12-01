import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import sharp from 'sharp';

import { MarketingInstagramService } from './marketing-instagram.service';
import {
  ScheduleMarketingPostInput,
  ScheduleMarketingPostItemInput,
  ScheduleMarketingPostsBatchInput,
} from './schedule-marketing-post-input';
import {
  InstagramPostOptions,
  MarketingScheduledPost,
  MarketingScheduledPostItem,
  EAssetStatus,
  IMarketingCampaignsRepository,
  MARKETING_CAMPAIGNS_REPOSITORY,
  IMarketingFileStorage,
  MARKETING_FILE_STORAGE,
  IMarketingPhotoshootShotsRepository,
  MARKETING_PHOTOSHOOT_SHOTS_REPOSITORY,
  IMarketingPhotoshootsRepository,
  MARKETING_PHOTOSHOOTS_REPOSITORY,
  IMarketingScenesRepository,
  MARKETING_SCENES_REPOSITORY,
  IMarketingScheduledPostsRepository,
  MARKETING_SCHEDULED_POSTS_REPOSITORY,
  EImageReelStatus,
  IMarketingImageReelsRepository,
  MARKETING_IMAGE_REELS_REPOSITORY,
} from '../../../shared';
import { MarketingBrandingService } from '../../branding/marketing-branding.service';

/** Instagram's own caption limits (posts over them are rejected at publish time). */
const MAX_HASHTAGS = 30;
const MAX_MENTIONS = 20;

function checkCaptionLimits(caption: string): void {
  const hashtags = caption.match(/#[\p{L}\p{N}_]+/gu)?.length ?? 0;
  if (hashtags > MAX_HASHTAGS) {
    throw new BadRequestException(`Instagram allows at most ${MAX_HASHTAGS} hashtags (this caption has ${hashtags}).`);
  }
  const mentions = caption.match(/@[A-Za-z0-9._]+/g)?.length ?? 0;
  if (mentions > MAX_MENTIONS) {
    throw new BadRequestException(`Instagram allows at most ${MAX_MENTIONS} @mentions in a caption.`);
  }
}

/** Posts one batch request may schedule. */
const MAX_BATCH_POSTS = 20;
/** A post whose Reel with music is still being made goes out this much later, checked again then. */
const WAIT_FOR_VIDEO_MS = 2 * 60 * 1000;
/** ...but not for a Reel queued this long ago: something is stuck, and the post fails saying so. */
const VIDEO_GIVE_UP_MS = 12 * 60 * 60 * 1000;

/** The stored file behind a library item: `pending` when it is a Reel with music still being made. */
export interface ResolvedPostSource {
  assetKey: string;
  title: string;
  /** A still of a video (its thumbnail), when there is one. */
  thumbnailKey?: string;
  pending?: boolean;
}

/** At publish time: this Reel with music is not made yet. */
class VideoNotReadyYet extends Error {}

const username = (value: string) => value.trim().replace(/^@/, '').toLowerCase();

/** Keeps only the options that apply to this kind of post, trimmed; null when nothing is set. */
function cleanOptions(
  options: InstagramPostOptions | undefined,
  mediaType: MarketingScheduledPost['mediaType'],
): InstagramPostOptions | null {
  if (!options) return null;
  const text = (value?: string) => value?.trim() || undefined;
  const collaborators = [...new Set((options.collaborators ?? []).map(username).filter(Boolean))].slice(0, 3);
  const userTags = (options.userTags ?? [])
    .map((tag) => ({ ...tag, username: username(tag.username) }))
    .filter((tag, i, all) => tag.username && all.findIndex((t) => t.username === tag.username) === i)
    .slice(0, 20);
  const reel = mediaType === 'REEL';
  const cleaned: InstagramPostOptions = {
    // Only photos carry the logo (reels are videos).
    logoOverlay: mediaType !== 'REEL' && typeof options.logoOverlay === 'boolean' ? options.logoOverlay : undefined,
    locationId: text(options.locationId),
    locationName: options.locationId ? text(options.locationName) : undefined,
    collaborators: collaborators.length ? collaborators : undefined,
    userTags: userTags.length ? userTags : undefined,
    altText: mediaType === 'IMAGE' ? text(options.altText) : undefined,
    commentsDisabled: options.commentsDisabled || undefined,
    // No first comment on a post with comments turned off.
    firstComment: options.commentsDisabled ? undefined : text(options.firstComment),
    shareToFeed: reel && options.shareToFeed === false ? false : undefined,
    audioName: reel ? text(options.audioName) : undefined,
    thumbOffsetMs: reel && options.thumbOffsetMs !== undefined ? options.thumbOffsetMs : undefined,
  };
  if (cleaned.firstComment) checkCaptionLimits(cleaned.firstComment);
  const set = Object.fromEntries(Object.entries(cleaned).filter(([, v]) => v !== undefined)) as InstagramPostOptions;
  return Object.keys(set).length ? set : null;
}

@Injectable()
export class MarketingPublishingService {
  constructor(
    @Inject(MARKETING_SCHEDULED_POSTS_REPOSITORY) private readonly posts: IMarketingScheduledPostsRepository,
    @Inject(MARKETING_CAMPAIGNS_REPOSITORY) private readonly campaigns: IMarketingCampaignsRepository,
    @Inject(MARKETING_SCENES_REPOSITORY) private readonly scenes: IMarketingScenesRepository,
    @Inject(MARKETING_PHOTOSHOOTS_REPOSITORY) private readonly photoshoots: IMarketingPhotoshootsRepository,
    @Inject(MARKETING_PHOTOSHOOT_SHOTS_REPOSITORY) private readonly shots: IMarketingPhotoshootShotsRepository,
    @Inject(MARKETING_FILE_STORAGE) private readonly storage: IMarketingFileStorage,
    private readonly instagram: MarketingInstagramService,
    private readonly branding: MarketingBrandingService,
    @InjectPinoLogger(MarketingPublishingService.name) private readonly logger: PinoLogger,
    @Inject(MARKETING_IMAGE_REELS_REPOSITORY) private readonly imageReels: IMarketingImageReelsRepository,
  ) {}

  async list(userId: string): Promise<MarketingScheduledPost[]> {
    return this.posts.listForUser(userId, 200);
  }

  async schedule(userId: string, input: ScheduleMarketingPostInput): Promise<MarketingScheduledPost> {
    // As before: the time and caption are checked first, then the connection, then the media.
    return this.posts.create(await this.preparePost(userId, input, () => this.requireInstagram(userId)));
  }

  /**
   * Several posts at once, each with its own time (and caption, or the shared one) — e.g. the Reels made from photos +
   * audio, one a day. Every post is checked before any is created; if saving one fails, the ones already saved are
   * cancelled, so a batch is scheduled whole or not at all.
   */
  async scheduleBatch(userId: string, input: ScheduleMarketingPostsBatchInput): Promise<MarketingScheduledPost[]> {
    if (!input.posts?.length) throw new BadRequestException('Choose at least one post to schedule.');
    if (input.posts.length > MAX_BATCH_POSTS) {
      throw new BadRequestException(`Schedule up to ${MAX_BATCH_POSTS} posts at a time.`);
    }
    const keys = input.posts.map((p) => `${p.sourceType}:${p.sourceId}:${p.mediaType}:${p.sourceIndex ?? ''}`);
    if (new Set(keys).size !== keys.length)
      throw new BadRequestException('The same photo or video is in the list twice.');
    await this.requireInstagram(userId);
    const prepared: Omit<MarketingScheduledPost, 'id'>[] = [];
    for (const [i, post] of input.posts.entries()) {
      try {
        prepared.push(
          await this.preparePost(userId, {
            ...post,
            caption: post.caption ?? input.caption ?? '',
            options: post.options ?? input.options,
          }),
        );
      } catch (err) {
        if (err instanceof BadRequestException || err instanceof NotFoundException) {
          throw new BadRequestException(`Post ${i + 1}: ${err.message}`);
        }
        throw err;
      }
    }
    const created: MarketingScheduledPost[] = [];
    try {
      for (const post of prepared) created.push(await this.posts.create(post));
    } catch (err) {
      for (const post of created) await this.posts.cancelForUser(post.id, userId).catch(() => false);
      throw err;
    }
    return created;
  }

  private async requireInstagram(userId: string): Promise<void> {
    if (!(await this.instagram.status(userId)).connected) {
      throw new ConflictException('Connect your Instagram account before scheduling a post.');
    }
  }

  /**
   * One post, checked (time, caption limits, every photo / video ready and still stored), ready to save.
   * `beforeMedia` runs between the caption and the media checks.
   */
  private async preparePost(
    userId: string,
    input: ScheduleMarketingPostInput,
    beforeMedia?: () => Promise<void>,
  ): Promise<Omit<MarketingScheduledPost, 'id'>> {
    const scheduledAt = new Date(input.scheduledAt);
    if (!Number.isFinite(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now()) {
      throw new BadRequestException('Choose a time in the future.');
    }
    const caption = input.caption.trim();
    checkCaptionLimits(caption);
    await beforeMedia?.();

    const requested = input.items?.length ? input.items : [input];
    if (requested.length > 10) throw new BadRequestException('A carousel can have at most 10 photos or videos.');
    const keys = requested.map(
      (item) => `${item.sourceType}:${item.sourceId}:${item.mediaType}:${item.sourceIndex ?? ''}`,
    );
    if (new Set(keys).size !== keys.length) {
      throw new BadRequestException('The same photo or video is in the carousel twice.');
    }

    const items: MarketingScheduledPostItem[] = [];
    for (const item of requested) {
      const source = await this.resolveSource(userId, item);
      // A Reel with music still being made has no file yet: it is picked up at publish time.
      if (!source.pending && !(await this.storage.existsAsync(source.assetKey))) {
        throw new BadRequestException(`"${source.title}" is no longer available.`);
      }
      items.push({
        sourceType: item.sourceType,
        sourceId: item.sourceId,
        sourceIndex: item.sourceIndex ?? null,
        mediaType: item.mediaType,
        assetKey: source.assetKey,
        title: source.title,
      });
    }

    const first = items[0];
    const carousel = items.length > 1;
    const mediaType: MarketingScheduledPost['mediaType'] = carousel ? 'CAROUSEL' : first.mediaType;
    return {
      userId,
      sourceType: first.sourceType,
      sourceId: first.sourceId,
      sourceIndex: first.sourceIndex,
      sourceTitle: (carousel ? `${first.title} +${items.length - 1}` : first.title).slice(0, 255),
      assetKey: first.assetKey,
      items: carousel ? items : null,
      options: cleanOptions(input.options, mediaType),
      mediaType,
      caption,
      scheduledAt,
      status: 'SCHEDULED',
      instagramMediaId: null,
      error: null,
      warning: null,
      publishedAt: null,
    };
  }

  /** Places to tag on a post (Instagram location). */
  async searchPlaces(userId: string, query: string) {
    const q = query.trim();
    if (q.length < 2) return { available: true, places: [] };
    return this.instagram.searchPlaces(userId, q.slice(0, 80));
  }

  async cancel(userId: string, id: string): Promise<void> {
    const post = await this.posts.findForUser(id, userId);
    if (!post) throw new NotFoundException('Scheduled post not found.');
    if (post.status !== 'SCHEDULED') throw new ConflictException('Only scheduled posts can be cancelled.');
    if (!(await this.posts.cancelForUser(id, userId))) {
      throw new ConflictException('This post has already started publishing.');
    }
  }

  async publishDuePosts(): Promise<{ claimed: number; published: number; failed: number; waiting: number }> {
    const due = await this.posts.claimDue(new Date(), 1);
    let published = 0;
    let failed = 0;
    let waiting = 0;
    for (const post of due) {
      const uploadKeys: string[] = [];
      try {
        const listed = post.items?.length
          ? post.items
          : [
              {
                sourceType: post.sourceType,
                sourceId: post.sourceId,
                mediaType: post.mediaType === 'REEL' ? ('REEL' as const) : ('IMAGE' as const),
                assetKey: post.assetKey,
              },
            ];
        // Reels with music that were still being made when the post was scheduled: their video now.
        const items: { mediaType: 'IMAGE' | 'REEL'; assetKey: string }[] = [];
        for (const item of listed) {
          items.push(
            item.sourceType === 'imageReel' && !item.assetKey
              ? { ...item, assetKey: await this.musicReelVideo(post.userId, item.sourceId) }
              : item,
          );
        }
        const urls: { mediaType: 'IMAGE' | 'REEL'; url: string }[] = [];
        for (const [index, item] of items.entries()) {
          let key = item.assetKey;
          if (item.mediaType === 'IMAGE') {
            // Instagram feed photos (and every carousel card) at 4:5, 1080 × 1350.
            const cropped = await sharp(await this.storage.readAsync(item.assetKey))
              .resize(1080, 1350, { fit: 'cover', position: 'centre' })
              .jpeg({ quality: 90 })
              .toBuffer();
            // The logo goes on after the 4:5 crop, so it always sits in the visible top-left corner.
            const { image: normalized } = await this.branding.apply(post.userId, cropped, post.options?.logoOverlay);
            key = await this.storage.writeAsync(
              `instagram/${post.userId}/scheduled-${post.id}-${index}.jpg`,
              normalized,
              'image/jpeg',
            );
            uploadKeys.push(key);
          }
          urls.push({ mediaType: item.mediaType, url: await this.storage.getUrlAsync(key) });
        }
        const { mediaId, warnings } = await this.instagram.publishPost(post.userId, {
          mediaType: post.mediaType,
          items: urls,
          caption: post.caption,
          options: post.options,
        });
        await this.posts.update(post.id, {
          status: 'PUBLISHED',
          instagramMediaId: mediaId,
          publishedAt: new Date(),
          error: null,
          warning: warnings.length ? warnings.join(' ') : null,
        });
        published += 1;
      } catch (error) {
        if (error instanceof VideoNotReadyYet) {
          // Goes out as soon as its video is made (checked again in a couple of minutes).
          await this.posts.update(post.id, {
            status: 'SCHEDULED',
            scheduledAt: new Date(Date.now() + WAIT_FOR_VIDEO_MS),
          });
          waiting += 1;
          continue;
        }
        const message = (error instanceof Error ? error.message : String(error)).slice(0, 2000);
        await this.posts.update(post.id, { status: 'FAILED', error: message });
        this.logger.error({ postId: post.id, userId: post.userId, err: message }, 'Instagram scheduled post failed');
        failed += 1;
      } finally {
        for (const uploadKey of uploadKeys) {
          try {
            if (!(await this.storage.removeAsync(uploadKey))) {
              this.logger.warn({ postId: post.id, uploadKey }, 'Could not remove temporary Instagram image');
            }
          } catch (error) {
            this.logger.warn(
              { postId: post.id, uploadKey, err: error instanceof Error ? error.message : String(error) },
              'Could not remove temporary Instagram image',
            );
          }
        }
      }
    }
    return { claimed: due.length, published, failed, waiting };
  }

  /** The video of a Reel with music, made by now — or VideoNotReadyYet while it is still being made. */
  private async musicReelVideo(userId: string, reelId: string): Promise<string> {
    const reel = await this.imageReels.findForUser(reelId, userId);
    if (!reel) throw new Error('The reel with your music was deleted before it could be posted.');
    if (reel.status === EImageReelStatus.Ready && reel.videoKey) return reel.videoKey;
    if (reel.status === EImageReelStatus.Waiting || reel.status === EImageReelStatus.Rendering) {
      const queuedAt = reel.createdAt ? new Date(reel.createdAt).getTime() : Date.now();
      if (Date.now() - queuedAt < VIDEO_GIVE_UP_MS) throw new VideoNotReadyYet();
      throw new Error('The reel with your music took too long to make. Schedule it again.');
    }
    throw new Error(`The reel with your music could not be made${reel.error ? `: ${reel.error}` : ''}.`);
  }

  /** The stored file behind a library photo / video, after checking it belongs to the user and is finished. */
  async resolveSource(userId: string, input: ScheduleMarketingPostItemInput): Promise<ResolvedPostSource> {
    if (input.sourceType === 'campaign') {
      const campaign = await this.campaigns.findForUser(input.sourceId, userId);
      if (!campaign) throw new NotFoundException('Campaign not found.');
      if (input.mediaType === 'REEL') {
        // A reel is one scene's clip. Campaigns from before clips were the deliverable may still have a merged film.
        if (input.sourceIndex === undefined) {
          if (!campaign.mergedVideoKey) throw new BadRequestException('Choose a finished scene video.');
          const first = await this.scenes.findByIndex(campaign.id, 0);
          return {
            assetKey: campaign.mergedVideoKey,
            title: campaign.title,
            thumbnailKey: first?.imageKey || undefined,
          };
        }
        if (input.sourceIndex < 0 || input.sourceIndex > 4)
          throw new BadRequestException('Choose a finished scene video.');
        const clip = await this.scenes.findByIndex(campaign.id, input.sourceIndex);
        if (!clip?.videoKey || clip.videoStatus !== EAssetStatus.Ready) {
          throw new BadRequestException('This scene video is not ready to publish.');
        }
        return {
          assetKey: clip.videoKey,
          title: `${campaign.title} · Video ${clip.index + 1}`,
          thumbnailKey: clip.imageKey || undefined,
        };
      }
      if (input.sourceIndex === undefined || input.sourceIndex < 0 || input.sourceIndex > 4) {
        throw new BadRequestException('Choose a finished campaign image.');
      }
      const scene = await this.scenes.findByIndex(campaign.id, input.sourceIndex);
      if (!scene?.imageKey || scene.imageStatus !== EAssetStatus.Ready) {
        throw new BadRequestException('This campaign image is not ready to publish.');
      }
      return { assetKey: scene.imageKey, title: `${campaign.title} · Image ${scene.index + 1}` };
    }

    if (input.sourceType === 'imageReel') {
      if (input.mediaType !== 'REEL') throw new BadRequestException('A reel made from photos is posted as a reel.');
      const reel = await this.imageReels.findForUser(input.sourceId, userId);
      if (!reel) throw new NotFoundException('Reel not found.');
      const thumbnailKey = reel.photos[0]?.imageKey || undefined;
      if (reel.status === EImageReelStatus.Ready && reel.videoKey) {
        return { assetKey: reel.videoKey, title: reel.title, thumbnailKey };
      }
      // Still being made: the post waits for it (publishDuePosts).
      if (reel.status === EImageReelStatus.Waiting || reel.status === EImageReelStatus.Rendering) {
        return { assetKey: '', title: reel.title, thumbnailKey, pending: true };
      }
      throw new BadRequestException('This reel could not be made. Try it again first.');
    }

    if (input.mediaType !== 'IMAGE')
      throw new BadRequestException('Photoshoot images can only be published as images.');
    if (input.sourceIndex === undefined || input.sourceIndex < 0 || input.sourceIndex > 3) {
      throw new BadRequestException('Choose a finished photoshoot image.');
    }
    const shoot = await this.photoshoots.findForUser(input.sourceId, userId);
    if (!shoot) throw new NotFoundException('Photoshoot not found.');
    const shot = await this.shots.findByIndex(shoot.id, input.sourceIndex);
    if (!shot?.imageKey || shot.status !== EAssetStatus.Ready.toString()) {
      throw new BadRequestException('This photoshoot image is not ready to publish.');
    }
    return { assetKey: shot.imageKey, title: `${shoot.title} · Image ${shot.index + 1}` };
  }
}
