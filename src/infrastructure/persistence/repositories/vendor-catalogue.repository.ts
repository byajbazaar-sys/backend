import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ESortOrder } from '@shared-libs';
import { In, Repository } from 'typeorm';

import {
  EVendorRateBasis,
  IVendorCatalogueRepository,
  VendorCatalogueEntry,
  VendorCatalogueEntryFields,
  VendorCatalogueEntryPatch,
  VendorCatalogueFilterOptions,
  VendorCatalogueRate,
} from '../../../application';
import { VendorCatalogueEntryEntity, VendorCatalogueRateEntity } from '../entities';

const num = (v: unknown): number => Number(v ?? 0) || 0;
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const likeOf = (search: string): string => `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const toDomain = (e: VendorCatalogueEntryEntity): VendorCatalogueEntry => ({
  id: e.id,
  shopId: e.shopId,
  vendorId: e.vendorId,
  name: e.name,
  vendorCode: e.vendorCode,
  description: e.description,
  metalType: e.metalType,
  purity: e.purity,
  rateBasis: e.rateBasis as EVendorRateBasis,
  rate: num(e.rate),
  makingCharges: num(e.makingCharges),
  approxWeightGrams: numOrNull(e.approxWeightGrams),
  minOrderQuantity: e.minOrderQuantity,
  leadTimeDays: e.leadTimeDays,
  inventoryItemId: e.inventoryItemId,
  isActive: e.isActive,
  imageRefs: Array.isArray(e.imageRefs) ? e.imageRefs.filter(Boolean) : [],
  rateUpdatedAt: e.rateUpdatedAt,
  createdAt: e.createdAt,
  updatedAt: e.updatedAt,
});

const toEntity = (patch: VendorCatalogueEntryPatch): Partial<VendorCatalogueEntryEntity> => {
  const { rate, makingCharges, approxWeightGrams, ...rest } = patch;
  return {
    ...rest,
    ...(rate !== undefined ? { rate: String(rate) } : {}),
    ...(makingCharges !== undefined ? { makingCharges: String(makingCharges) } : {}),
    ...(approxWeightGrams !== undefined
      ? { approxWeightGrams: approxWeightGrams === null ? null : String(approxWeightGrams) }
      : {}),
  };
};

const SORT: Record<VendorCatalogueFilterOptions['sortField'], string> = {
  name: 'lower(e.name)',
  rate: 'e.rate',
  rateUpdatedAt: 'e.rate_updated_at',
  createdAt: 'e.created_at',
};

@Injectable()
export class VendorCatalogueRepository implements IVendorCatalogueRepository {
  constructor(
    @InjectRepository(VendorCatalogueEntryEntity) private readonly repo: Repository<VendorCatalogueEntryEntity>,
    @InjectRepository(VendorCatalogueRateEntity) private readonly rates: Repository<VendorCatalogueRateEntity>,
  ) {}

  async create(shopId: string, vendorId: string, fields: VendorCatalogueEntryFields): Promise<VendorCatalogueEntry> {
    const saved = await this.repo.save(
      this.repo.create({ ...toEntity(fields), shopId, vendorId, imageRefs: [], rateUpdatedAt: new Date() }),
    );
    return await this.findById(shopId, saved.id);
  }

  async findById(shopId: string, id: string): Promise<VendorCatalogueEntry | null> {
    const e = await this.repo.findOne({ where: { id, shopId } });
    return e ? toDomain(e) : null;
  }

  async findByIds(shopId: string, ids: string[]): Promise<VendorCatalogueEntry[]> {
    if (!ids.length) return [];
    return (await this.repo.find({ where: { shopId, id: In(ids) } })).map(toDomain);
  }

  async update(shopId: string, id: string, patch: VendorCatalogueEntryPatch): Promise<VendorCatalogueEntry | null> {
    if (Object.keys(patch).length) await this.repo.update({ id, shopId }, toEntity(patch));
    return this.findById(shopId, id);
  }

  async delete(shopId: string, id: string): Promise<void> {
    await this.repo.delete({ id, shopId });
  }

  async list(o: VendorCatalogueFilterOptions): Promise<{ items: VendorCatalogueEntry[]; total: number }> {
    const qb = this.repo
      .createQueryBuilder('e')
      .where('e.shop_id = :shopId AND e.vendor_id = :vendorId', { shopId: o.shopId, vendorId: o.vendorId });
    if (o.search) {
      qb.andWhere('(e.name ILIKE :s OR e.vendor_code ILIKE :s OR e.description ILIKE :s OR e.purity ILIKE :s)', {
        s: likeOf(o.search),
      });
    }
    if (o.link === 'linked') qb.andWhere('e.inventory_item_id IS NOT NULL');
    if (o.link === 'standalone') qb.andWhere('e.inventory_item_id IS NULL');
    if (o.isActive !== undefined) qb.andWhere('e.is_active = :active', { active: o.isActive });
    if (o.metalType) qb.andWhere('upper(e.metal_type) = upper(:metal)', { metal: o.metalType });
    if (o.rateBasis) qb.andWhere('e.rate_basis = :basis', { basis: o.rateBasis });
    const [rows, total] = await qb
      .addSelect(SORT[o.sortField], 'sort_key')
      .orderBy('sort_key', o.sortOrder === ESortOrder.DESC ? 'DESC' : 'ASC', 'NULLS LAST')
      .addOrderBy('e.id', 'ASC')
      .skip((o.page - 1) * o.limit)
      .take(o.limit)
      .getManyAndCount();
    return { items: rows.map(toDomain), total };
  }

  async addRate(shopId: string, rate: Omit<VendorCatalogueRate, 'id' | 'createdAt'>): Promise<void> {
    await this.rates.save(
      this.rates.create({
        shopId,
        entryId: rate.entryId,
        rateBasis: rate.rateBasis,
        rate: String(rate.rate),
        makingCharges: String(rate.makingCharges),
        note: rate.note,
        recordedBy: rate.recordedBy,
      }),
    );
  }

  async listRates(shopId: string, entryId: string, limit: number): Promise<VendorCatalogueRate[]> {
    const rows = await this.rates.find({ where: { shopId, entryId }, order: { createdAt: 'DESC' }, take: limit });
    return rows.map((r) => ({
      id: r.id,
      entryId: r.entryId,
      rateBasis: r.rateBasis as EVendorRateBasis,
      rate: num(r.rate),
      makingCharges: num(r.makingCharges),
      note: r.note,
      recordedBy: r.recordedBy,
      createdAt: r.createdAt,
    }));
  }
}
