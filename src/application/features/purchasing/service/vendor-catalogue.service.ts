import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { normalizeImageBufferForStorageOrThrow } from '@shared-libs';
import { createHash, randomUUID } from 'crypto';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import {
  IVendorCatalogueRepository,
  VENDOR_CATALOGUE_REPOSITORY,
  VendorCatalogueEntryPatch,
} from './i-vendor-catalogue.repository';
import { IVendorStockPort, VENDOR_STOCK_PORT } from './i-vendor-stock.port';
import { IVendorsRepository, VENDORS_REPOSITORY } from './i-vendors.repository';
import { IUsersFileStorage, USERS_FILE_STORAGE } from '../../../shared';
import { PURCHASING_LIMITS } from '../constants';
import { VendorCatalogueEntry, VendorCatalogueEntryFields, VendorCatalogueRate } from '../domain';
import { EVendorRateBasis } from '../enums';
import {
  CreateVendorCatalogueEntryRequestModel,
  ListVendorCatalogueQueryModel,
  UpdateVendorCatalogueEntryRequestModel,
} from '../models';
import { cleanText, roundGrams, roundMoney } from '../utils';

/**
 * What each vendor supplies: entries with photos and rates (every rate change is kept as history). An entry can be
 * linked to a stock item — receiving it then adds to that item's stock — or stay standalone.
 */
@Injectable()
export class VendorCatalogueService {
  constructor(
    @Inject(VENDOR_CATALOGUE_REPOSITORY) private readonly catalogue: IVendorCatalogueRepository,
    @Inject(VENDORS_REPOSITORY) private readonly vendors: IVendorsRepository,
    @Inject(VENDOR_STOCK_PORT) private readonly stock: IVendorStockPort,
    @Inject(USERS_FILE_STORAGE) private readonly fileStorage: IUsersFileStorage,
    @InjectPinoLogger(VendorCatalogueService.name) private readonly logger: PinoLogger,
  ) {}

  async list(
    shopId: string,
    vendorId: string,
    query: ListVendorCatalogueQueryModel,
  ): Promise<{ items: VendorCatalogueEntry[]; total: number }> {
    await this.assertVendor(shopId, vendorId);
    const result = await this.catalogue.list({
      shopId,
      vendorId,
      page: query.page ?? 1,
      limit: query.limit ?? 50,
      search: query.search?.trim() || undefined,
      link: query.link,
      isActive: query.isActive,
      metalType: query.metalType?.trim() || undefined,
      rateBasis: query.rateBasis,
      sortField: query.sortField ?? 'name',
      sortOrder: query.sortOrder,
    });
    return { items: await this.present(shopId, result.items), total: result.total };
  }

  async get(shopId: string, vendorId: string, id: string): Promise<VendorCatalogueEntry> {
    const [entry] = await this.present(shopId, [await this.find(shopId, vendorId, id)]);
    return entry;
  }

  async create(
    shopId: string,
    vendorId: string,
    body: CreateVendorCatalogueEntryRequestModel,
    actorId: string | null,
  ): Promise<VendorCatalogueEntry> {
    await this.assertVendor(shopId, vendorId);
    const inventoryItemId = body.inventoryItemId ?? null;
    if (inventoryItemId) await this.assertStockItem(shopId, inventoryItemId);
    const fields: VendorCatalogueEntryFields = {
      name: body.name.trim(),
      vendorCode: cleanText(body.vendorCode, 60),
      description: cleanText(body.description, 2000),
      metalType: cleanText(body.metalType, 30)?.toUpperCase() ?? null,
      purity: cleanText(body.purity, 30),
      rateBasis: body.rateBasis ?? EVendorRateBasis.Piece,
      rate: roundMoney(body.rate),
      makingCharges: roundMoney(body.makingCharges ?? 0),
      approxWeightGrams:
        body.approxWeightGrams === undefined || body.approxWeightGrams === null
          ? null
          : roundGrams(body.approxWeightGrams),
      minOrderQuantity: body.minOrderQuantity ?? null,
      leadTimeDays: body.leadTimeDays ?? null,
      inventoryItemId,
      isActive: body.isActive ?? true,
    };
    const entry = await this.catalogue.create(shopId, vendorId, fields);
    await this.catalogue.addRate(shopId, {
      entryId: entry.id,
      rateBasis: fields.rateBasis,
      rate: fields.rate,
      makingCharges: fields.makingCharges,
      note: cleanText(body.rateNote, 200),
      recordedBy: actorId,
    });
    this.logger.info({ shopId, vendorId, entryId: entry.id }, 'Vendor catalogue entry created');
    return this.get(shopId, vendorId, entry.id);
  }

  async update(
    shopId: string,
    vendorId: string,
    id: string,
    body: UpdateVendorCatalogueEntryRequestModel,
    actorId: string | null,
  ): Promise<VendorCatalogueEntry> {
    const existing = await this.find(shopId, vendorId, id);
    const patch: VendorCatalogueEntryPatch = {};
    if (body.name !== undefined) {
      if (!body.name?.trim()) throw new BadRequestException('Name cannot be empty.');
      patch.name = body.name.trim();
    }
    if (body.vendorCode !== undefined) patch.vendorCode = cleanText(body.vendorCode, 60);
    if (body.description !== undefined) patch.description = cleanText(body.description, 2000);
    if (body.metalType !== undefined) patch.metalType = cleanText(body.metalType, 30)?.toUpperCase() ?? null;
    if (body.purity !== undefined) patch.purity = cleanText(body.purity, 30);
    if (body.rateBasis !== undefined) patch.rateBasis = body.rateBasis;
    if (body.rate !== undefined) patch.rate = roundMoney(body.rate);
    if (body.makingCharges !== undefined) patch.makingCharges = roundMoney(body.makingCharges ?? 0);
    if (body.approxWeightGrams !== undefined) {
      patch.approxWeightGrams =
        body.approxWeightGrams === undefined || body.approxWeightGrams === null
          ? null
          : roundGrams(body.approxWeightGrams);
    }
    if (body.minOrderQuantity !== undefined) patch.minOrderQuantity = body.minOrderQuantity ?? null;
    if (body.leadTimeDays !== undefined) patch.leadTimeDays = body.leadTimeDays ?? null;
    if (body.isActive !== undefined) patch.isActive = body.isActive;
    if (body.inventoryItemId !== undefined) {
      if (body.inventoryItemId && body.inventoryItemId !== existing.inventoryItemId) {
        await this.assertStockItem(shopId, body.inventoryItemId);
      }
      patch.inventoryItemId = body.inventoryItemId ?? null;
    }

    const next = { ...existing, ...patch };
    const rateChanged =
      next.rate !== existing.rate ||
      next.makingCharges !== existing.makingCharges ||
      next.rateBasis !== existing.rateBasis;
    if (rateChanged) patch.rateUpdatedAt = new Date();
    await this.catalogue.update(shopId, id, patch);
    if (rateChanged) {
      await this.catalogue.addRate(shopId, {
        entryId: id,
        rateBasis: next.rateBasis,
        rate: next.rate,
        makingCharges: next.makingCharges,
        note: cleanText(body.rateNote, 200),
        recordedBy: actorId,
      });
    }
    return this.get(shopId, vendorId, id);
  }

  async delete(shopId: string, vendorId: string, id: string): Promise<void> {
    const entry = await this.find(shopId, vendorId, id);
    await this.catalogue.delete(shopId, id);
    await Promise.all(entry.imageRefs.map((ref) => this.removeStoredImage(ref)));
    this.logger.info({ shopId, vendorId, entryId: id }, 'Vendor catalogue entry deleted');
  }

  async rates(shopId: string, vendorId: string, id: string): Promise<VendorCatalogueRate[]> {
    await this.find(shopId, vendorId, id);
    return this.catalogue.listRates(shopId, id, 100);
  }

  /** Adds one photo after the others (or first, as the cover). Photos are stored as uploaded. */
  async addImage(
    shopId: string,
    vendorId: string,
    id: string,
    file: Express.Multer.File | undefined,
    asCover: boolean,
  ): Promise<VendorCatalogueEntry> {
    const entry = await this.find(shopId, vendorId, id);
    if (entry.imageRefs.length >= PURCHASING_LIMITS.catalogueImages) {
      throw new BadRequestException(`An entry can have at most ${PURCHASING_LIMITS.catalogueImages} photos.`);
    }
    if (!file?.buffer?.length) throw new BadRequestException('Image file is required');
    const normalized = await normalizeImageBufferForStorageOrThrow(file.buffer, file.mimetype, file.originalname);
    const key = await this.fileStorage.writeAsync(
      `vendors/${shopId}/catalogue/${id}/photo-${randomUUID()}.${normalized.fileExtension}`,
      normalized.buffer,
      normalized.mimetype,
    );
    // Re-read: another photo may have been added while this one was stored.
    const latest = (await this.catalogue.findById(shopId, id))?.imageRefs ?? entry.imageRefs;
    const refs = asCover ? [key, ...latest] : [...latest, key];
    await this.catalogue.update(shopId, id, { imageRefs: refs.slice(0, PURCHASING_LIMITS.catalogueImages) });
    return this.get(shopId, vendorId, id);
  }

  async removeImage(shopId: string, vendorId: string, id: string, imageId: string): Promise<VendorCatalogueEntry> {
    const entry = await this.find(shopId, vendorId, id);
    const target = entry.imageRefs.find((ref) => this.imageIdOf(ref) === imageId);
    if (!target) throw new NotFoundException('Photo not found');
    await this.catalogue.update(shopId, id, { imageRefs: entry.imageRefs.filter((ref) => ref !== target) });
    await this.removeStoredImage(target);
    return this.get(shopId, vendorId, id);
  }

  async reorderImages(shopId: string, vendorId: string, id: string, imageIds: string[]): Promise<VendorCatalogueEntry> {
    const entry = await this.find(shopId, vendorId, id);
    const byId = new Map(entry.imageRefs.map((ref) => [this.imageIdOf(ref), ref]));
    const ordered = [...new Set(imageIds)].map((imageId) => byId.get(imageId)).filter((ref): ref is string => !!ref);
    if (ordered.length !== entry.imageRefs.length) {
      throw new BadRequestException('The photo list changed — reload the entry and try again.');
    }
    await this.catalogue.update(shopId, id, { imageRefs: ordered });
    return this.get(shopId, vendorId, id);
  }

  /** Photo URLs and ids, and the linked stock item, for responses. */
  async present(shopId: string, entries: VendorCatalogueEntry[]): Promise<VendorCatalogueEntry[]> {
    const linkedIds = [...new Set(entries.map((e) => e.inventoryItemId).filter((v): v is string => !!v))];
    const linked = new Map((await this.stock.findItems(shopId, linkedIds)).map((item) => [item.id, item]));
    return Promise.all(
      entries.map(async (entry) => ({
        ...entry,
        imageUrls: await Promise.all(entry.imageRefs.map((ref) => this.urlOf(ref))),
        imageIds: entry.imageRefs.map((ref) => this.imageIdOf(ref)),
        linkedItem: entry.inventoryItemId ? (linked.get(entry.inventoryItemId) ?? null) : null,
      })),
    );
  }

  private async find(shopId: string, vendorId: string, id: string): Promise<VendorCatalogueEntry> {
    const entry = await this.catalogue.findById(shopId, id);
    if (entry?.vendorId !== vendorId) throw new NotFoundException('Catalogue entry not found');
    return entry;
  }

  private async assertVendor(shopId: string, vendorId: string): Promise<void> {
    if (!(await this.vendors.findById(shopId, vendorId))) throw new NotFoundException('Vendor not found');
  }

  private async assertStockItem(shopId: string, itemId: string): Promise<void> {
    const [item] = await this.stock.findItems(shopId, [itemId]);
    if (!item) throw new BadRequestException('The stock item to link was not found in this shop.');
  }

  private isStorageKey(ref: string): boolean {
    return !!ref && !ref.startsWith('http');
  }

  private imageIdOf(ref: string): string {
    if (this.isStorageKey(ref)) return ref.slice(ref.lastIndexOf('/') + 1);
    return `u-${createHash('sha1').update(ref).digest('hex').slice(0, 12)}`;
  }

  private async urlOf(ref: string): Promise<string> {
    if (!this.isStorageKey(ref)) return ref;
    return (await this.fileStorage.getUrlAsync(ref)) ?? ref;
  }

  private async removeStoredImage(ref: string): Promise<void> {
    if (!this.isStorageKey(ref)) return;
    try {
      await this.fileStorage.removeAsync(ref);
    } catch (err) {
      this.logger.warn({ err, key: ref }, 'Failed to delete vendor catalogue photo');
    }
  }
}
