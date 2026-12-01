import { SavedReelMotion } from '../domain';
export const MARKETING_REEL_MOTIONS_REPOSITORY = 'MARKETING_REEL_MOTIONS_REPOSITORY';

/** Reel motions a jeweller saved (always looked up with the owner's id). */
export interface IMarketingReelMotionsRepository {
  listForUser(userId: string): Promise<SavedReelMotion[]>;
  findForUser(id: string, userId: string): Promise<SavedReelMotion | null>;
  countForUser(userId: string): Promise<number>;
  create(motion: Omit<SavedReelMotion, 'id' | 'createdAt' | 'updatedAt'>): Promise<SavedReelMotion>;
  update(
    id: string,
    userId: string,
    patch: Partial<Pick<SavedReelMotion, 'name' | 'camera' | 'strength' | 'ambience'>>,
  ): Promise<SavedReelMotion | null>;
  delete(id: string, userId: string): Promise<boolean>;
}
