import { MarketingAudioTrack } from '../domain';
export const MARKETING_AUDIO_TRACKS_REPOSITORY = 'MARKETING_AUDIO_TRACKS_REPOSITORY';

/** Audio tracks uploaded for Reels (always looked up with the owner's id, except the cleanup). */
export interface IMarketingAudioTracksRepository {
  create(track: Omit<MarketingAudioTrack, 'id' | 'createdAt' | 'updatedAt'>): Promise<MarketingAudioTrack>;
  findForUser(id: string, userId: string): Promise<MarketingAudioTrack | null>;
  /** Newest first. */
  listForUser(userId: string): Promise<MarketingAudioTrack[]>;
  update(id: string, patch: Partial<MarketingAudioTrack>): Promise<MarketingAudioTrack | null>;
  delete(id: string): Promise<void>;
  /** Uploads never finished (UPLOADING) since before `before`. */
  listUnfinished(before: Date, limit: number): Promise<MarketingAudioTrack[]>;
}
