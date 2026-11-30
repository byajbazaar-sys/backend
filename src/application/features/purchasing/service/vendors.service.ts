import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { IVendorsRepository, VENDORS_REPOSITORY } from './i-vendors.repository';
import { Vendor, VendorFields, VendorsOverview } from '../domain';
import { CreateVendorRequestModel, ListVendorsQueryModel, UpdateVendorRequestModel } from '../models';
import { cleanTags, cleanText, indiaDate } from '../utils';

const TEXT_LIMITS: Partial<Record<keyof VendorFields, number>> = {
  contactPerson: 120,
  phone: 20,
  alternatePhone: 20,
  email: 200,
  gstin: 15,
  pan: 10,
  addressLine: 300,
  city: 100,
  state: 100,
  pincode: 10,
  notes: 2000,
  upiId: 100,
  bankAccountName: 120,
  bankAccountNumber: 34,
  bankIfsc: 11,
};

/** The shop's vendors (suppliers, karigars, wholesalers) and what is owed to them. */
@Injectable()
export class VendorsService {
  constructor(
    @Inject(VENDORS_REPOSITORY) private readonly vendors: IVendorsRepository,
    @InjectPinoLogger(VendorsService.name) private readonly logger: PinoLogger,
  ) {}

  async list(shopId: string, query: ListVendorsQueryModel): Promise<{ items: Vendor[]; total: number }> {
    return this.vendors.list({
      shopId,
      page: query.page ?? 1,
      limit: query.limit ?? 20,
      search: query.search?.trim() || undefined,
      isActive: query.isActive,
      tag: query.tag?.trim().toLowerCase() || undefined,
      city: query.city?.trim() || undefined,
      hasOutstanding: query.hasOutstanding,
      sortField: query.sortField ?? 'name',
      sortOrder: query.sortOrder,
    });
  }

  overview(shopId: string, now = new Date()): Promise<VendorsOverview> {
    const today = indiaDate(now);
    return this.vendors.overview(shopId, today, `${today.slice(0, 8)}01`);
  }

  async get(shopId: string, id: string): Promise<Vendor> {
    const vendor = await this.vendors.findById(shopId, id);
    if (!vendor) throw new NotFoundException('Vendor not found');
    return vendor;
  }

  async create(shopId: string, body: CreateVendorRequestModel, actorId: string | null): Promise<Vendor> {
    const empty = Object.fromEntries(Object.keys(TEXT_LIMITS).map((key) => [key, null]));
    const fields = {
      ...empty,
      ...this.fieldsFrom(body),
      name: body.name.trim(),
      tags: cleanTags(body.tags),
      isActive: body.isActive ?? true,
    } as VendorFields;
    const vendor = await this.vendors.create(shopId, fields, actorId);
    this.logger.info({ shopId, vendorId: vendor.id }, 'Vendor created');
    return vendor;
  }

  async update(shopId: string, id: string, body: UpdateVendorRequestModel): Promise<Vendor> {
    await this.get(shopId, id);
    const patch = this.fieldsFrom(body);
    if (body.name !== undefined) patch.name = body.name.trim();
    if (body.isActive !== undefined) patch.isActive = body.isActive;
    const vendor = await this.vendors.update(shopId, id, patch);
    if (!vendor) throw new NotFoundException('Vendor not found');
    return vendor;
  }

  /** Only a vendor without purchases can be deleted; others are marked inactive instead. */
  async delete(shopId: string, id: string): Promise<void> {
    await this.get(shopId, id);
    if ((await this.vendors.countPurchases(shopId, id)) > 0) {
      throw new ConflictException('This vendor has purchases. Mark the vendor inactive instead of deleting it.');
    }
    await this.vendors.delete(shopId, id);
    this.logger.info({ shopId, vendorId: id }, 'Vendor deleted');
  }

  /** The optional text fields that were sent (undefined = not sent, '' / null = cleared). */
  private fieldsFrom(body: UpdateVendorRequestModel): Partial<VendorFields> {
    const patch: Partial<VendorFields> = {};
    for (const [key, max] of Object.entries(TEXT_LIMITS) as [keyof VendorFields, number][]) {
      const value = (body as Record<string, unknown>)[key];
      if (value !== undefined) (patch as Record<string, unknown>)[key] = cleanText(value as string | null, max);
    }
    if (body.tags !== undefined) patch.tags = cleanTags(body.tags);
    return patch;
  }
}
