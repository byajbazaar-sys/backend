import { Injectable, Type } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

import { businessCall } from './byajbazaar-calls';
import {
  CampaignView,
  ECampaignStatus,
  EImageReelStatus,
  MarketingCampaignsService,
  MarketingCaptionService,
  MarketingImageReelsService,
  MarketingInstagramService,
  MarketingPhotoshootService,
  MarketingPublishingService,
  MarketingScheduledPost,
} from '../../../marketing';
import {
  AiBusinessError,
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
} from '../../application';

/** Finished campaigns whose scenes are read for the library (newest first): each needs its own scene lookup. */
const CAMPAIGNS_WITH_SCENES = 15;
const FINISHED_CAMPAIGN = new Set<string>([ECampaignStatus.Completed, ECampaignStatus.Partial]);

const iso = (value?: Date | string | null): string | null => (value ? new Date(value).toISOString() : null);
const mediaKey = (ref: AiMarketingMediaRef) =>
  `${ref.sourceType}:${ref.sourceId}:${ref.mediaType}:${ref.sourceIndex ?? ''}`;

/**
 * The assistant's Marketing gateway (MCP / ChatGPT plugin): Marketing's own services, so a post scheduled from ChatGPT
 * goes through exactly the checks of the schedule dialog. Marketing data is keyed by the shop id.
 */
@Injectable()
export class ByajBazaarMarketingAdapter implements IAiMarketingGateway {
  constructor(private readonly modules: ModuleRef) {}

  /**
   * Marketing's services, looked up on first use (Marketing is its own module with its own database; the AI module
   * doesn't import it, so it also runs without it — the Marketing tools then explain they're unavailable).
   */
  private service<T>(type: Type<T>): T {
    try {
      return this.modules.get(type, { strict: false });
    } catch {
      throw new AiBusinessError('Marketing is not available right now. Try again later.', 'CONFLICT');
    }
  }
  private get campaigns() {
    return this.service(MarketingCampaignsService);
  }
  private get photoshoots() {
    return this.service(MarketingPhotoshootService);
  }
  private get publishing() {
    return this.service(MarketingPublishingService);
  }
  private get instagramService() {
    return this.service(MarketingInstagramService);
  }
  private get captions() {
    return this.service(MarketingCaptionService);
  }
  private get reels() {
    return this.service(MarketingImageReelsService);
  }

  async library(shopId: string): Promise<{ media: AiMarketingMedia[]; working: AiMarketingWork[] }> {
    const [campaigns, shoots, reels] = await Promise.all([
      this.campaigns.list(shopId),
      this.photoshoots.list(shopId),
      this.reels.list(shopId),
    ]);
    const media: AiMarketingMedia[] = [];
    const working: AiMarketingWork[] = [];
    const add = (ref: AiMarketingMediaRef, rest: Omit<AiMarketingMedia, 'key' | 'ref'>) =>
      media.push({ key: mediaKey(ref), ref, ...rest });

    for (const reel of reels) {
      if (reel.status === EImageReelStatus.Ready && reel.videoUrl) {
        add(
          { sourceType: 'imageReel', sourceId: reel.id, mediaType: 'REEL' },
          {
            title: reel.title,
            subtitle:
              reel.mode === 'slideshow'
                ? `Slideshow · ${reel.photos.length} photos · music`
                : reel.mode === 'video'
                  ? 'Reel · music added'
                  : 'Photo reel · music',
            inventoryItemId: null,
            thumbnailUrl: reel.thumbnailUrl ?? null,
            videoUrl: reel.videoUrl,
            createdAt: iso(reel.createdAt),
          },
        );
      } else if (reel.status === EImageReelStatus.Waiting || reel.status === EImageReelStatus.Rendering) {
        working.push({
          kind: 'music_reel',
          id: reel.id,
          title: reel.title,
          status: reel.status,
          progress: reel.progress ?? null,
          inventoryItemId: null,
          error: null,
        });
      }
    }

    const finished = campaigns.filter((c) => FINISHED_CAMPAIGN.has(c.status)).slice(0, CAMPAIGNS_WITH_SCENES);
    const withScenes = await Promise.all(
      finished.map((c) => this.campaigns.get(shopId, c.id).catch((): CampaignView | null => null)),
    );
    for (const campaign of withScenes) {
      if (!campaign) continue;
      const at = iso(campaign.createdAt);
      const item = campaign.inventoryItemId ?? null;
      if (campaign.mergedVideoUrl) {
        add(
          { sourceType: 'campaign', sourceId: campaign.id, mediaType: 'REEL' },
          {
            title: campaign.title,
            subtitle: 'Reel',
            inventoryItemId: item,
            thumbnailUrl: campaign.coverImageUrl ?? null,
            videoUrl: campaign.mergedVideoUrl,
            createdAt: at,
          },
        );
      }
      for (const scene of campaign.scenes ?? []) {
        if (scene.videoUrl) {
          add(
            { sourceType: 'campaign', sourceId: campaign.id, sourceIndex: scene.index, mediaType: 'REEL' },
            {
              title: campaign.title,
              subtitle: `Reel · scene ${scene.index + 1}`,
              inventoryItemId: item,
              thumbnailUrl: scene.imageUrl ?? null,
              videoUrl: scene.videoUrl,
              createdAt: at,
            },
          );
        }
        if (scene.imageUrl) {
          add(
            { sourceType: 'campaign', sourceId: campaign.id, sourceIndex: scene.index, mediaType: 'IMAGE' },
            {
              title: campaign.title,
              subtitle: `Scene ${scene.index + 1} photo`,
              inventoryItemId: item,
              thumbnailUrl: scene.imageUrl,
              videoUrl: null,
              createdAt: at,
            },
          );
        }
      }
    }
    for (const campaign of campaigns) {
      if (FINISHED_CAMPAIGN.has(campaign.status) || campaign.status === ECampaignStatus.Failed) continue;
      working.push({
        kind: 'reel',
        id: campaign.id,
        title: campaign.title,
        status: campaign.status,
        progress: campaign.progress ?? null,
        inventoryItemId: campaign.inventoryItemId ?? null,
        error: null,
      });
    }

    for (const shoot of shoots) {
      const at = iso(shoot.createdAt);
      for (const shot of shoot.shots) {
        if (!shot.imageUrl) continue;
        add(
          { sourceType: 'photoshoot', sourceId: shoot.id, sourceIndex: shot.index, mediaType: 'IMAGE' },
          {
            title: shoot.title,
            subtitle: `Photo ${shot.index + 1}`,
            inventoryItemId: shoot.inventoryItemId ?? null,
            thumbnailUrl: shot.imageUrl,
            videoUrl: null,
            createdAt: at,
          },
        );
      }
      if (shoot.status === 'GENERATING') {
        working.push({
          kind: 'photoshoot',
          id: shoot.id,
          title: shoot.title,
          status: shoot.status,
          progress: shoot.imageJob?.progress ?? null,
          inventoryItemId: shoot.inventoryItemId ?? null,
          error: null,
        });
      }
    }

    media.sort((a, b) => Date.parse(b.createdAt ?? '') - Date.parse(a.createdAt ?? '') || 0);
    return { media, working };
  }

  async instagram(shopId: string): Promise<AiInstagramStatus> {
    const status = await this.instagramService.status(shopId);
    return { connected: status.connected, username: status.username, requiresReconnect: status.requiresReconnect };
  }

  async posts(shopId: string): Promise<AiMarketingPost[]> {
    return (await this.publishing.list(shopId)).map(toPost);
  }

  async musicTracks(shopId: string): Promise<AiMusicTrack[]> {
    return (await this.reels.listAudio(shopId)).map((t) => ({
      id: t.id,
      name: t.name,
      durationSeconds: t.durationSeconds ?? null,
    }));
  }

  async caption(shopId: string, input: Parameters<IAiMarketingGateway['caption']>[1]): Promise<AiCaption> {
    const view = await businessCall(() =>
      this.captions.write(shopId, {
        items: input.items,
        language: input.language as Parameters<MarketingCaptionService['write']>[1]['language'],
        tone: input.tone as Parameters<MarketingCaptionService['write']>[1]['tone'],
        scheduledAt: input.scheduledAt,
        occasion: input.occasion,
        occasionText: input.occasionText,
      }),
    );
    return { text: view.text, occasion: view.occasion, source: view.source };
  }

  async createPhotoshoots(
    shopId: string,
    input: { inventoryItemIds: string[]; setting?: string; aspect?: string; imageMode?: string },
  ): Promise<{ id: string; title: string }[]> {
    const made = await businessCall(() =>
      this.photoshoots.createMany(shopId, {
        products: input.inventoryItemIds.map((inventoryItemId) => ({ inventoryItemId })),
        setting: input.setting,
        aspect: input.aspect,
        imageMode: input.imageMode,
      } as Parameters<MarketingPhotoshootService['createMany']>[1]),
    );
    return made.map((p) => ({ id: p.id, title: p.title }));
  }

  async createReels(
    shopId: string,
    input: { inventoryItemIds: string[]; style?: string; quality?: string; videoEngine?: string },
  ): Promise<{ id: string; title: string }[]> {
    const made = await businessCall(() =>
      this.campaigns.createMany(shopId, {
        products: input.inventoryItemIds.map((inventoryItemId) => ({ inventoryItemId })),
        style: input.style,
        quality: input.quality,
        videoEngine: input.videoEngine,
      } as Parameters<MarketingCampaignsService['createMany']>[1]),
    );
    return made.map((c) => ({ id: c.id, title: c.title }));
  }

  async schedule(
    shopId: string,
    input: { posts: AiScheduledPostInput[]; options?: AiPostOptions; music?: AiPostMusic },
  ): Promise<AiMarketingPost[]> {
    const options = input.options ? { ...input.options } : undefined;
    if (input.music) {
      const music = input.music;
      const saved = await businessCall(() =>
        this.reels.scheduleWithMusic(shopId, {
          posts: input.posts.map((p) => ({ items: p.items, scheduledAt: p.scheduledAt, caption: p.caption })),
          music: {
            audioTrackId: music.trackId,
            audioStartSeconds: music.startSeconds ?? 0,
            reelSeconds: music.reelSeconds ?? 10,
            secondsPerPhoto: music.secondsPerPhoto ?? 3,
            keepOriginalAudio: music.keepOriginalSound !== false,
          },
          options,
        }),
      );
      return saved.map(toPost);
    }
    if (input.posts.length === 1) {
      const [post] = input.posts;
      const [first] = post.items;
      const saved = await businessCall(() =>
        this.publishing.schedule(shopId, {
          ...first,
          ...(post.items.length > 1 ? { items: post.items } : {}),
          caption: post.caption,
          scheduledAt: post.scheduledAt,
          options,
        }),
      );
      return [toPost(saved)];
    }
    const saved = await businessCall(() =>
      this.publishing.scheduleBatch(shopId, {
        posts: input.posts.map((p) => ({ ...p.items[0], scheduledAt: p.scheduledAt, caption: p.caption })),
        options,
      }),
    );
    return saved.map(toPost);
  }

  async cancelPost(shopId: string, postId: string): Promise<void> {
    await businessCall(() => this.publishing.cancel(shopId, postId));
  }
}

function toPost(post: MarketingScheduledPost): AiMarketingPost {
  const items: AiMarketingMediaRef[] = (
    post.items?.length
      ? post.items
      : [
          {
            sourceType: post.sourceType,
            sourceId: post.sourceId,
            sourceIndex: post.sourceIndex ?? null,
            mediaType: post.mediaType === 'REEL' ? ('REEL' as const) : ('IMAGE' as const),
          },
        ]
  ).map((i) => ({
    sourceType: i.sourceType,
    sourceId: i.sourceId,
    ...(i.sourceIndex !== null && i.sourceIndex !== undefined ? { sourceIndex: i.sourceIndex } : {}),
    mediaType: i.mediaType,
  }));
  return {
    id: post.id,
    status: post.status as AiMarketingPost['status'],
    mediaType: post.mediaType,
    title: post.sourceTitle,
    caption: post.caption,
    scheduledAt: new Date(post.scheduledAt).toISOString(),
    publishedAt: iso(post.publishedAt),
    error: post.error ?? null,
    warning: post.warning ?? null,
    items,
  };
}
