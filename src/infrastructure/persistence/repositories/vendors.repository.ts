import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ESortOrder } from '@shared-libs';
import { Repository } from 'typeorm';

import { IVendorsRepository, Vendor, VendorFields, VendorsFilterOptions, VendorsOverview } from '../../../application';
import { VendorEntity } from '../entities';

type Cell = string | number | boolean | Date | string[] | null | undefined;
type Row = Record<string, Cell>;
const num = (v: Cell): number => Number(v ?? 0) || 0;
const str = (v: Cell): string | null => (v === null || v === undefined ? null : `${v as string}`);
const text = (v: Cell): string => `${(v ?? '') as string}`;
const likeOf = (search: string): string => `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const dateText = (v: Cell): string | null =>
  v === null || v === undefined ? null : v instanceof Date ? v.toISOString().slice(0, 10) : text(v).slice(0, 10);

const OPEN = `('ordered','partially_received')`;

/** Vendors with their purchase totals (one lateral aggregate over non-cancelled purchases). */
const SELECT = `
  SELECT v.*, COUNT(*) OVER() AS total_rows,
    COALESCE(b.purchase_count, 0) AS purchase_count,
    COALESCE(b.open_count, 0) AS open_count,
    COALESCE(b.total_purchased, 0) AS total_purchased,
    COALESCE(b.total_paid, 0) AS total_paid,
    b.last_purchase_at,
    (SELECT COUNT(*) FROM vendor_catalogue_entries c WHERE c.vendor_id = v.id)::int AS catalogue_count
  FROM vendors v
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS purchase_count,
      (COUNT(*) FILTER (WHERE p.status IN ${OPEN}))::int AS open_count,
      SUM(p.total_amount) AS total_purchased,
      SUM(p.paid_amount) AS total_paid,
      MAX(p.order_date) AS last_purchase_at
    FROM purchases p WHERE p.vendor_id = v.id AND p.status <> 'cancelled'
  ) b ON true`;

const OUTSTANDING = `(COALESCE(b.total_purchased, 0) - COALESCE(b.total_paid, 0))`;
const SORT: Record<VendorsFilterOptions['sortField'], string> = {
  name: 'lower(v.name)',
  outstanding: OUTSTANDING,
  totalPurchased: 'COALESCE(b.total_purchased, 0)',
  lastPurchaseAt: 'b.last_purchase_at',
  createdAt: 'v.created_at',
};

const toDomain = (r: Row): Vendor => {
  const totalPurchased = num(r.total_purchased);
  const totalPaid = num(r.total_paid);
  return {
    id: text(r.id),
    shopId: text(r.shop_id),
    name: text(r.name),
    contactPerson: str(r.contact_person),
    phone: str(r.phone),
    alternatePhone: str(r.alternate_phone),
    email: str(r.email),
    gstin: str(r.gstin),
    pan: str(r.pan),
    addressLine: str(r.address_line),
    city: str(r.city),
    state: str(r.state),
    pincode: str(r.pincode),
    tags: Array.isArray(r.tags) ? r.tags : [],
    notes: str(r.notes),
    upiId: str(r.upi_id),
    bankAccountName: str(r.bank_account_name),
    bankAccountNumber: str(r.bank_account_number),
    bankIfsc: str(r.bank_ifsc),
    isActive: r.is_active === true,
    catalogueCount: num(r.catalogue_count),
    balance: {
      purchaseCount: num(r.purchase_count),
      openPurchaseCount: num(r.open_count),
      totalPurchased: Math.round(totalPurchased * 100) / 100,
      totalPaid: Math.round(totalPaid * 100) / 100,
      outstanding: Math.round((totalPurchased - totalPaid) * 100) / 100,
      lastPurchaseAt: dateText(r.last_purchase_at),
    },
    createdAt: new Date(r.created_at as string | Date),
    updatedAt: new Date(r.updated_at as string | Date),
  };
};

@Injectable()
export class VendorsRepository implements IVendorsRepository {
  constructor(@InjectRepository(VendorEntity) private readonly repo: Repository<VendorEntity>) {}

  async create(shopId: string, fields: VendorFields, createdBy: string | null): Promise<Vendor> {
    const saved = await this.repo.save(this.repo.create({ ...fields, shopId, createdBy }));
    return await this.findById(shopId, saved.id);
  }

  async findById(shopId: string, id: string): Promise<Vendor | null> {
    const rows: Row[] = await this.repo.query(`${SELECT} WHERE v.shop_id = $1 AND v.id = $2`, [shopId, id]);
    return rows[0] ? toDomain(rows[0]) : null;
  }

  async update(shopId: string, id: string, patch: Partial<VendorFields>): Promise<Vendor | null> {
    if (Object.keys(patch).length) await this.repo.update({ id, shopId }, patch);
    return this.findById(shopId, id);
  }

  async delete(shopId: string, id: string): Promise<void> {
    await this.repo.delete({ id, shopId });
  }

  async countPurchases(shopId: string, id: string): Promise<number> {
    const rows: Row[] = await this.repo.query(
      `SELECT COUNT(*)::int AS n FROM purchases WHERE shop_id = $1 AND vendor_id = $2`,
      [shopId, id],
    );
    return num(rows[0]?.n);
  }

  async list(o: VendorsFilterOptions): Promise<{ items: Vendor[]; total: number }> {
    const params: unknown[] = [o.shopId];
    const where = ['v.shop_id = $1'];
    const add = (sql: (p: string) => string, value: unknown): void => {
      params.push(value);
      where.push(sql(`$${params.length}`));
    };
    if (o.search) {
      add(
        (p) =>
          `(v.name ILIKE ${p} OR v.contact_person ILIKE ${p} OR v.phone ILIKE ${p} OR v.gstin ILIKE ${p} OR v.city ILIKE ${p}` +
          ` OR EXISTS (SELECT 1 FROM vendor_catalogue_entries c WHERE c.vendor_id = v.id AND (c.name ILIKE ${p} OR c.vendor_code ILIKE ${p})))`,
        likeOf(o.search),
      );
    }
    if (o.isActive !== undefined) add((p) => `v.is_active = ${p}`, o.isActive);
    if (o.tag) add((p) => `v.tags @> jsonb_build_array(${p}::text)`, o.tag);
    if (o.city) add((p) => `lower(v.city) = lower(${p})`, o.city);
    if (o.hasOutstanding !== undefined) where.push(o.hasOutstanding ? `${OUTSTANDING} > 0` : `${OUTSTANDING} <= 0`);

    const direction = o.sortOrder === ESortOrder.DESC ? 'DESC' : 'ASC';
    params.push(o.limit, (o.page - 1) * o.limit);
    const rows: Row[] = await this.repo.query(
      `${SELECT} WHERE ${where.join(' AND ')}
       ORDER BY ${SORT[o.sortField]} ${direction} NULLS LAST, v.id
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    return { items: rows.map(toDomain), total: num(rows[0]?.total_rows) };
  }

  async overview(shopId: string, today: string, monthStart: string): Promise<VendorsOverview> {
    const [row]: Row[] = await this.repo.query(
      `SELECT
        (SELECT COUNT(*) FROM vendors WHERE shop_id = $1)::int AS total_vendors,
        (SELECT COUNT(*) FROM vendors WHERE shop_id = $1 AND is_active)::int AS active_vendors,
        (SELECT COALESCE(SUM(total_amount - paid_amount), 0) FROM purchases WHERE shop_id = $1 AND status <> 'cancelled') AS outstanding,
        (SELECT COUNT(*) FROM purchases WHERE shop_id = $1 AND status IN ${OPEN})::int AS open_purchases,
        (SELECT COUNT(*) FROM purchases WHERE shop_id = $1 AND status IN ${OPEN} AND expected_date < $2::date)::int AS overdue_purchases,
        (SELECT COALESCE(SUM(total_amount), 0) FROM purchases WHERE shop_id = $1 AND status <> 'cancelled' AND order_date >= $3::date) AS purchased_this_month,
        (SELECT COALESCE(SUM(amount), 0) FROM purchase_payments WHERE shop_id = $1 AND paid_at >= ($3::date::timestamp AT TIME ZONE 'Asia/Kolkata')) AS paid_this_month`,
      [shopId, today, monthStart],
    );
    const tags: Row[] = await this.repo.query(
      `SELECT DISTINCT t.tag FROM vendors v, jsonb_array_elements_text(v.tags) AS t(tag) WHERE v.shop_id = $1 ORDER BY 1 LIMIT 200`,
      [shopId],
    );
    const cities: Row[] = await this.repo.query(
      `SELECT DISTINCT city FROM vendors WHERE shop_id = $1 AND city IS NOT NULL ORDER BY 1 LIMIT 200`,
      [shopId],
    );
    return {
      totalVendors: num(row?.total_vendors),
      activeVendors: num(row?.active_vendors),
      outstanding: Math.round(num(row?.outstanding) * 100) / 100,
      openPurchases: num(row?.open_purchases),
      overduePurchases: num(row?.overdue_purchases),
      purchasedThisMonth: Math.round(num(row?.purchased_this_month) * 100) / 100,
      paidThisMonth: Math.round(num(row?.paid_this_month) * 100) / 100,
      tags: tags.map((r) => text(r.tag)),
      cities: cities.map((r) => text(r.city)),
    };
  }
}
