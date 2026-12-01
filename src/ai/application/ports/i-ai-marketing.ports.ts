/**
 * What ByajBazaar AI may do in Marketing (MCP / ChatGPT plugin): read the finished photos and reels, Instagram posts and
 * music tracks; start AI photoshoots and reels from stock items; write captions; schedule and cancel Instagram posts.
 * Implemented by infrastructure/adapters/byajbazaar-marketing.adapter.ts (Marketing keys its data by shop id).
 */
export const AI_MARKETING_GATEWAY = 'AI_MARKETING_GATEWAY';

/** One finished photo or reel, as the schedule API names it. */
export interface AiMarketingMediaRef {
  /** campaign = an AI reel / campaign; photoshoot = AI photoshoot; imageReel = a reel with music. */
  sourceType: 'campaign' | 'photoshoot' | 'imageReel';
  sourceId: string;
  /** Scene / photo number; absent for a reel with music and an older whole campaign film. */
  sourceIndex?: number;
  mediaType: 'IMAGE' | 'REEL';
}

export interface AiMarketingMedia {
  /** Stable key for this media: `sourceType:sourceId:mediaType:sourceIndex`. */
  key: string;
  ref: AiMarketingMediaRef;
  title: string;
  /** e.g. "Photo 2", "Reel · scene 3", "Slideshow · 4 photos · music". */
  subtitle: string;
  inventoryItemId: string | null;
  thumbnailUrl: string | null;
  videoUrl: string | null;
  createdAt: string | null;
}

/** Photoshoots and reels still being made (they become media when finished). */
export interface AiMarketingWork {
  kind: 'photoshoot' | 'reel' | 'music_reel';
  id: string;
  title: string;
  status: string;
  /** 0–100 when known. */
  progress: number | null;
  inventoryItemId: string | null;
  error: string | null;
}

export interface AiMarketingPost {
  id: string;
  status: 'SCHEDULED' | 'PUBLISHING' | 'PUBLISHED' | 'FAILED' | 'CANCELLED';
  mediaType: 'IMAGE' | 'REEL' | 'CAROUSEL';
  title: string;
  caption: string;
  scheduledAt: string;
  publishedAt: string | null;
  error: string | null;
  warning: string | null;
  /** The posted media (first item of a carousel). */
  items: AiMarketingMediaRef[];
}

export interface AiInstagramStatus {
  connected: boolean;
  username: string | null;
  /** Connected before, but its access expired. */
  requiresReconnect: boolean;
}

export interface AiMusicTrack {
  id: string;
  name: string;
  durationSeconds: number | null;
}

export interface AiPostMusic {
  trackId: string;
  startSeconds?: number;
  /** A reel made from one photo: its length. */
  reelSeconds?: number;
  /** A slideshow: each photo's time on screen. */
  secondsPerPhoto?: number;
  /** Reels: keep their own sound (voiceover) with the music under it. */
  keepOriginalSound?: boolean;
}

export interface AiPostOptions {
  shareToFeed?: boolean;
  firstComment?: string;
  commentsDisabled?: boolean;
  altText?: string;
  logoOverlay?: boolean;
}

/** One post to schedule: one item, or 2–10 items (a carousel, or with music a slideshow reel). */
export interface AiScheduledPostInput {
  items: AiMarketingMediaRef[];
  scheduledAt: string;
  caption: string;
}

export interface AiCaption {
  text: string;
  occasion: string | null;
  /** 'template' when the caption model was busy. */
  source: 'ai' | 'template';
}

export interface IAiMarketingGateway {
  /** Finished media (newest first) and what is still being made. */
  library(shopId: string): Promise<{ media: AiMarketingMedia[]; working: AiMarketingWork[] }>;
  instagram(shopId: string): Promise<AiInstagramStatus>;
  /** Newest scheduled time first. */
  posts(shopId: string): Promise<AiMarketingPost[]>;
  musicTracks(shopId: string): Promise<AiMusicTrack[]>;
  caption(
    shopId: string,
    input: {
      items: AiMarketingMediaRef[];
      language: string;
      tone?: string;
      scheduledAt?: string;
      occasion?: 'auto' | 'none' | 'custom';
      occasionText?: string;
    },
  ): Promise<AiCaption>;
  /** Starts one AI photoshoot per stock item (4 photos each). */
  createPhotoshoots(
    shopId: string,
    input: { inventoryItemIds: string[]; setting?: string; aspect?: string; imageMode?: string },
  ): Promise<{ id: string; title: string }[]>;
  /** Starts one AI reel campaign per stock item (5 scene photos + 5 short videos each). */
  createReels(
    shopId: string,
    input: { inventoryItemIds: string[]; style?: string; quality?: string; videoEngine?: string },
  ): Promise<{ id: string; title: string }[]>;
  /** Schedules posts at their own times, all or none; with music each becomes a reel made in the background. */
  schedule(
    shopId: string,
    input: { posts: AiScheduledPostInput[]; options?: AiPostOptions; music?: AiPostMusic },
  ): Promise<AiMarketingPost[]>;
  cancelPost(shopId: string, postId: string): Promise<void>;
}
