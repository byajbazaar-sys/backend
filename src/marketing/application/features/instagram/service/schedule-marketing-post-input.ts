import { InstagramPostOptions, MarketingPostSourceType } from '../../../shared';

export interface ScheduleMarketingPostItemInput {
  sourceType: MarketingPostSourceType;
  sourceId: string;
  sourceIndex?: number;
  mediaType: 'IMAGE' | 'REEL';
}

export interface ScheduleMarketingPostInput extends ScheduleMarketingPostItemInput {
  /** 2–10 items: a carousel post. */
  items?: ScheduleMarketingPostItemInput[];
  options?: InstagramPostOptions;
  caption: string;
  scheduledAt: string;
}

/** Several separate posts, each at its own time (and with its own caption, or the shared one). */
export interface ScheduleMarketingPostsBatchInput {
  posts: (ScheduleMarketingPostItemInput & { scheduledAt: string; caption?: string })[];
  /** Used by posts without their own caption. */
  caption?: string;
  options?: InstagramPostOptions;
}
