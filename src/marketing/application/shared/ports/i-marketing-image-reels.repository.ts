import { MarketingImageReel } from '../domain';
export const MARKETING_IMAGE_REELS_REPOSITORY = 'MARKETING_IMAGE_REELS_REPOSITORY';

/** Reels made from marketing photos + an uploaded audio track. */
export interface IMarketingImageReelsRepository {
  createMany(reels: Omit<MarketingImageReel, 'id' | 'createdAt' | 'updatedAt'>[]): Promise<MarketingImageReel[]>;
  findById(id: string): Promise<MarketingImageReel | null>;
  findForUser(id: string, userId: string): Promise<MarketingImageReel | null>;
  findByIds(ids: string[]): Promise<MarketingImageReel[]>;
  /** Newest first. */
  listForUser(userId: string, limit: number): Promise<MarketingImageReel[]>;
  update(id: string, patch: Partial<MarketingImageReel>): Promise<MarketingImageReel | null>;
  delete(id: string): Promise<void>;
  countActiveForUser(userId: string): Promise<number>;
  /** Reels still to be made with this track (WAITING / RENDERING). */
  countActiveForTrack(trackId: string): Promise<number>;
  /** Reels of this track lose the link to it (they keep their own copy of its key). */
  detachTrack(trackId: string): Promise<void>;
  /** Failed Reels last changed before `before` (cleanup: their rows go). */
  listFailedBefore(before: Date, limit: number): Promise<MarketingImageReel[]>;
  /** Is this audio file still used by a Reel that is not finished? */
  audioKeyInUse(audioKey: string): Promise<boolean>;
}
