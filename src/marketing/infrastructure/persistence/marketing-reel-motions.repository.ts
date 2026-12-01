import { Injectable } from '@nestjs/common';
import { Repository } from 'typeorm';

import { MarketingReelMotionEntity } from './entities';
import { MarketingDatabase } from './marketing-database';
import { IMarketingReelMotionsRepository, SavedReelMotion } from '../../application';

@Injectable()
export class MarketingReelMotionsRepository implements IMarketingReelMotionsRepository {
  constructor(private readonly db: MarketingDatabase) {}

  private repo(): Promise<Repository<MarketingReelMotionEntity>> {
    return this.db.repository(MarketingReelMotionEntity);
  }

  async listForUser(userId: string): Promise<SavedReelMotion[]> {
    return (await (await this.repo()).find({ where: { userId }, order: { createdAt: 'ASC' } })) as SavedReelMotion[];
  }

  async findForUser(id: string, userId: string): Promise<SavedReelMotion | null> {
    return (await (await this.repo()).findOne({ where: { id, userId } })) as SavedReelMotion | null;
  }

  async countForUser(userId: string): Promise<number> {
    return (await this.repo()).count({ where: { userId } });
  }

  async create(motion: Omit<SavedReelMotion, 'id' | 'createdAt' | 'updatedAt'>): Promise<SavedReelMotion> {
    const repo = await this.repo();
    return (await repo.save(repo.create(motion as Partial<MarketingReelMotionEntity>))) as SavedReelMotion;
  }

  async update(
    id: string,
    userId: string,
    patch: Partial<Pick<SavedReelMotion, 'name' | 'camera' | 'strength' | 'ambience'>>,
  ): Promise<SavedReelMotion | null> {
    await (await this.repo()).update({ id, userId }, patch as Partial<MarketingReelMotionEntity>);
    return this.findForUser(id, userId);
  }

  async delete(id: string, userId: string): Promise<boolean> {
    return !!(await (await this.repo()).delete({ id, userId })).affected;
  }
}
