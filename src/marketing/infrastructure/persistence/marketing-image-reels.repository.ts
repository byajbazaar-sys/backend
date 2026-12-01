import { Injectable } from '@nestjs/common';
import { In, LessThan, Repository } from 'typeorm';

import { MarketingAudioTrackEntity, MarketingImageReelEntity } from './entities';
import { MarketingDatabase } from './marketing-database';
import {
  EAudioTrackStatus,
  EImageReelStatus,
  IMarketingAudioTracksRepository,
  IMarketingImageReelsRepository,
  MarketingAudioTrack,
  MarketingImageReel,
} from '../../application';

const ACTIVE = [EImageReelStatus.Waiting, EImageReelStatus.Rendering];

@Injectable()
export class MarketingAudioTracksRepository implements IMarketingAudioTracksRepository {
  constructor(private readonly db: MarketingDatabase) {}

  private repo(): Promise<Repository<MarketingAudioTrackEntity>> {
    return this.db.repository(MarketingAudioTrackEntity);
  }

  async create(track: Omit<MarketingAudioTrack, 'id' | 'createdAt' | 'updatedAt'>): Promise<MarketingAudioTrack> {
    const repo = await this.repo();
    return (await repo.save(
      repo.create(track as unknown as Partial<MarketingAudioTrackEntity>),
    )) as unknown as MarketingAudioTrack;
  }

  async findForUser(id: string, userId: string): Promise<MarketingAudioTrack | null> {
    return (await (await this.repo()).findOne({ where: { id, userId } })) as unknown as MarketingAudioTrack | null;
  }

  async listForUser(userId: string): Promise<MarketingAudioTrack[]> {
    return (await (
      await this.repo()
    ).find({ where: { userId }, order: { createdAt: 'DESC' }, take: 100 })) as unknown as MarketingAudioTrack[];
  }

  async update(id: string, patch: Partial<MarketingAudioTrack>): Promise<MarketingAudioTrack | null> {
    await (await this.repo()).update({ id }, patch as unknown as Partial<MarketingAudioTrackEntity>);
    return (await (await this.repo()).findOne({ where: { id } })) as unknown as MarketingAudioTrack | null;
  }

  async delete(id: string): Promise<void> {
    await (await this.repo()).delete({ id });
  }

  async listUnfinished(before: Date, limit: number): Promise<MarketingAudioTrack[]> {
    return (await (
      await this.repo()
    ).find({
      where: { status: EAudioTrackStatus.Uploading, createdAt: LessThan(before) },
      order: { createdAt: 'ASC' },
      take: limit,
    })) as unknown as MarketingAudioTrack[];
  }
}

@Injectable()
export class MarketingImageReelsRepository implements IMarketingImageReelsRepository {
  constructor(private readonly db: MarketingDatabase) {}

  private repo(): Promise<Repository<MarketingImageReelEntity>> {
    return this.db.repository(MarketingImageReelEntity);
  }

  async createMany(reels: Omit<MarketingImageReel, 'id' | 'createdAt' | 'updatedAt'>[]): Promise<MarketingImageReel[]> {
    const repo = await this.repo();
    // One INSERT: a batch is created whole or not at all.
    return (await repo.save(
      reels.map((reel) => repo.create(reel as unknown as Partial<MarketingImageReelEntity>)),
    )) as unknown as MarketingImageReel[];
  }

  async findById(id: string): Promise<MarketingImageReel | null> {
    return (await (await this.repo()).findOne({ where: { id } })) as unknown as MarketingImageReel | null;
  }

  async findForUser(id: string, userId: string): Promise<MarketingImageReel | null> {
    return (await (await this.repo()).findOne({ where: { id, userId } })) as unknown as MarketingImageReel | null;
  }

  async findByIds(ids: string[]): Promise<MarketingImageReel[]> {
    if (!ids.length) return [];
    return (await (await this.repo()).find({ where: { id: In(ids) } })) as unknown as MarketingImageReel[];
  }

  async listForUser(userId: string, limit: number): Promise<MarketingImageReel[]> {
    return (await (
      await this.repo()
    ).find({ where: { userId }, order: { createdAt: 'DESC' }, take: limit })) as unknown as MarketingImageReel[];
  }

  async update(id: string, patch: Partial<MarketingImageReel>): Promise<MarketingImageReel | null> {
    await (await this.repo()).update({ id }, patch as unknown as Partial<MarketingImageReelEntity>);
    return this.findById(id);
  }

  async delete(id: string): Promise<void> {
    await (await this.repo()).delete({ id });
  }

  async countActiveForUser(userId: string): Promise<number> {
    return (await this.repo()).count({ where: { userId, status: In(ACTIVE) } });
  }

  async countActiveForTrack(trackId: string): Promise<number> {
    return (await this.repo()).count({ where: { audioTrackId: trackId, status: In(ACTIVE) } });
  }

  async detachTrack(trackId: string): Promise<void> {
    await (await this.repo()).update({ audioTrackId: trackId }, { audioTrackId: null });
  }

  async listFailedBefore(before: Date, limit: number): Promise<MarketingImageReel[]> {
    return (await (
      await this.repo()
    ).find({
      where: { status: EImageReelStatus.Failed, updatedAt: LessThan(before) },
      order: { updatedAt: 'ASC' },
      take: limit,
    })) as unknown as MarketingImageReel[];
  }

  async audioKeyInUse(audioKey: string): Promise<boolean> {
    return (await (await this.repo()).count({ where: { audioKey, status: In(ACTIVE) } })) > 0;
  }
}
