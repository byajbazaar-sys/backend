import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';

import {
  IMarketingReelMotionsRepository,
  MARKETING_REEL_MOTIONS_REPOSITORY,
  MAX_SAVED_REEL_MOTIONS,
  ReelMotion,
  SavedReelMotion,
} from '../../../shared';
import { parseReelMotion } from '../utils/reel-motion';

/** A reel motion from a request, or a 400 with the reason (ambience that moves the piece, people, unknown move). */
export function requireReelMotion(raw: unknown): ReelMotion {
  const parsed = parseReelMotion(raw);
  if ('problem' in parsed) throw new BadRequestException(parsed.problem);
  return parsed.motion;
}

/** The jeweller's saved reel motions: the moves that worked well for them, picked again for new reels. */
@Injectable()
export class MarketingReelMotionsService {
  constructor(@Inject(MARKETING_REEL_MOTIONS_REPOSITORY) private readonly motions: IMarketingReelMotionsRepository) {}

  list(userId: string): Promise<SavedReelMotion[]> {
    return this.motions.listForUser(userId);
  }

  async save(userId: string, input: { name: string } & Record<string, unknown>): Promise<SavedReelMotion> {
    const name = this.name(input.name);
    const motion = requireReelMotion(input);
    if ((await this.motions.countForUser(userId)) >= MAX_SAVED_REEL_MOTIONS) {
      throw new BadRequestException(
        `You can save up to ${MAX_SAVED_REEL_MOTIONS} motions. Delete one you no longer use.`,
      );
    }
    await this.assertFreeName(userId, name);
    return this.motions.create({ userId, name, ...motion, ambience: motion.ambience ?? null });
  }

  async update(
    userId: string,
    id: string,
    input: { name: string } & Record<string, unknown>,
  ): Promise<SavedReelMotion> {
    const existing = await this.motions.findForUser(id, userId);
    if (!existing) throw new NotFoundException('Motion not found');
    const name = this.name(input.name);
    const motion = requireReelMotion(input);
    await this.assertFreeName(userId, name, id);
    const updated = await this.motions.update(id, userId, { name, ...motion, ambience: motion.ambience ?? null });
    if (!updated) throw new NotFoundException('Motion not found');
    return updated;
  }

  async remove(userId: string, id: string): Promise<void> {
    if (!(await this.motions.delete(id, userId))) throw new NotFoundException('Motion not found');
  }

  private name(raw: unknown): string {
    const name = (typeof raw === 'string' ? raw : '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!name) throw new BadRequestException('Give the motion a name.');
    return name;
  }

  private async assertFreeName(userId: string, name: string, exceptId?: string): Promise<void> {
    const taken = (await this.motions.listForUser(userId)).some(
      (m) => m.id !== exceptId && m.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken) throw new ConflictException(`You already have a motion called “${name}”.`);
  }
}
