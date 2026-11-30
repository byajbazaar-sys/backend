import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ESortOrder } from '@shared-libs';
import { DataSource, EntityManager, In } from 'typeorm';

import {
  EPurchasePaymentMethod,
  EPurchasePaymentStatus,
  EPurchaseStatus,
  EVendorRateBasis,
  IPurchasesRepository,
  NewPurchase,
  NewPurchaseLine,
  Purchase,
  PURCHASE_NUMBER_PREFIX,
  PurchasePatch,
  PurchasePayment,
  PurchaseReceipt,
  PurchasesFilterOptions,
} from '../../../application';
import {
  PurchaseEntity,
  PurchaseLineEntity,
  PurchasePaymentEntity,
  PurchaseReceiptEntity,
  VendorEntity,
} from '../entities';
import { TransactionalContext } from '../transactional-context';

const num = (v: unknown): number => Number(v ?? 0) || 0;
const likeOf = (search: string): string => `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const dateText = (v: string | Date | null): string | null =>
  v === null || v === undefined ? null : v instanceof Date ? v.toISOString().slice(0, 10) : v.slice(0, 10);
const money = (v: number | undefined): string | undefined => (v === undefined ? undefined : String(v));

const SORT: Record<PurchasesFilterOptions['sortField'], string> = {
  orderDate: 'p.order_date',
  expectedDate: 'p.expected_date',
  totalAmount: 'p.total_amount',
  balance: "(CASE WHEN p.status = 'cancelled' THEN 0 ELSE p.total_amount - p.paid_amount END)",
  createdAt: 'p.created_at',
};
const OPEN = [EPurchaseStatus.Ordered, EPurchaseStatus.PartiallyReceived];

const toPurchase = (e: PurchaseEntity, vendorName: string): Purchase => ({
  id: e.id,
  shopId: e.shopId,
  vendorId: e.vendorId,
  vendorName,
  purchaseNumber: e.purchaseNumber,
  status: e.status as EPurchaseStatus,
  paymentStatus: e.paymentStatus as EPurchasePaymentStatus,
  orderDate: dateText(e.orderDate),
  expectedDate: dateText(e.expectedDate),
  vendorReference: e.vendorReference,
  notes: e.notes,
  subtotal: num(e.subtotal),
  discountAmount: num(e.discountAmount),
  taxAmount: num(e.taxAmount),
  otherCharges: num(e.otherCharges),
  totalAmount: num(e.totalAmount),
  paidAmount: num(e.paidAmount),
  totalQuantity: e.totalQuantity,
  receivedQuantity: e.receivedQuantity,
  cancelledAt: e.cancelledAt,
  cancelReason: e.cancelReason,
  createdBy: e.createdBy,
  createdAt: e.createdAt,
  updatedAt: e.updatedAt,
  lines: [],
  receipts: [],
  payments: [],
});

/** Writes run on the caller's transaction when there is one (see TransactionalContext). */
@Injectable()
export class PurchasesRepository implements IPurchasesRepository {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  private get manager(): EntityManager {
    return TransactionalContext.getManager() ?? this.dataSource.manager;
  }

  /** Next PO-number of the shop; serialised per shop for the rest of the transaction. */
  async nextPurchaseNumber(shopId: string): Promise<string> {
    const m = this.manager;
    await m.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`purchases:${shopId}`]);
    const rows: { n: number | null }[] = await m.query(
      `SELECT MAX(CAST(substring(purchase_number FROM ${PURCHASE_NUMBER_PREFIX.length + 1}) AS integer)) AS n
       FROM purchases WHERE shop_id = $1 AND purchase_number ~ $2`,
      [shopId, `^${PURCHASE_NUMBER_PREFIX}[0-9]+$`],
    );
    return `${PURCHASE_NUMBER_PREFIX}${String(num(rows[0]?.n) + 1).padStart(6, '0')}`;
  }

  async create(purchase: NewPurchase, lines: NewPurchaseLine[]): Promise<string> {
    const m = this.manager;
    const saved = await m.getRepository(PurchaseEntity).save(
      m.getRepository(PurchaseEntity).create({
        shopId: purchase.shopId,
        vendorId: purchase.vendorId,
        purchaseNumber: purchase.purchaseNumber,
        status: purchase.status,
        paymentStatus: purchase.paymentStatus,
        orderDate: purchase.orderDate,
        expectedDate: purchase.expectedDate,
        vendorReference: purchase.vendorReference,
        notes: purchase.notes,
        subtotal: String(purchase.subtotal),
        discountAmount: String(purchase.discountAmount),
        taxAmount: String(purchase.taxAmount),
        otherCharges: String(purchase.otherCharges),
        totalAmount: String(purchase.totalAmount),
        paidAmount: String(purchase.paidAmount),
        totalQuantity: purchase.totalQuantity,
        receivedQuantity: purchase.receivedQuantity,
        createdBy: purchase.createdBy,
      }),
    );
    await this.insertLines(m, purchase.shopId, saved.id, lines);
    return saved.id;
  }

  async findById(shopId: string, id: string, options?: { lock?: boolean }): Promise<Purchase | null> {
    const m = this.manager;
    const qb = m.getRepository(PurchaseEntity).createQueryBuilder('p').where('p.id = :id AND p.shop_id = :shopId', {
      id,
      shopId,
    });
    if (options?.lock && TransactionalContext.getManager()) qb.setLock('pessimistic_write');
    const e = await qb.getOne();
    if (!e) return null;
    // One after another: inside a transaction they share one connection.
    const vendor = await m.getRepository(VendorEntity).findOne({ where: { id: e.vendorId }, select: ['id', 'name'] });
    const lines = await m
      .getRepository(PurchaseLineEntity)
      .find({ where: { purchaseId: id }, order: { position: 'ASC' } });
    const receipts = await m
      .getRepository(PurchaseReceiptEntity)
      .find({ where: { purchaseId: id }, order: { receivedAt: 'ASC' } });
    const payments = await m
      .getRepository(PurchasePaymentEntity)
      .find({ where: { purchaseId: id }, order: { paidAt: 'ASC' } });
    return {
      ...toPurchase(e, vendor?.name ?? ''),
      lines: lines.map((l) => ({
        id: l.id,
        position: l.position,
        catalogueEntryId: l.catalogueEntryId,
        inventoryItemId: l.inventoryItemId,
        description: l.description,
        vendorCode: l.vendorCode,
        rateBasis: l.rateBasis as EVendorRateBasis,
        rate: num(l.rate),
        quantity: l.quantity,
        weightGrams: l.weightGrams === null ? null : Number(l.weightGrams),
        makingCharges: num(l.makingCharges),
        amount: num(l.amount),
        receivedQuantity: l.receivedQuantity,
      })),
      receipts: receipts.map(
        (r): PurchaseReceipt => ({
          id: r.id,
          receivedAt: r.receivedAt,
          note: r.note,
          createdBy: r.createdBy,
          lines: Array.isArray(r.lines) ? r.lines : [],
          createdAt: r.createdAt,
        }),
      ),
      payments: payments.map(
        (p): PurchasePayment => ({
          id: p.id,
          purchaseId: p.purchaseId,
          vendorId: p.vendorId,
          amount: num(p.amount),
          paidAt: p.paidAt,
          method: p.method as EPurchasePaymentMethod,
          reference: p.reference,
          note: p.note,
          createdBy: p.createdBy,
          createdAt: p.createdAt,
        }),
      ),
    };
  }

  async update(shopId: string, id: string, patch: PurchasePatch): Promise<void> {
    const { subtotal, discountAmount, taxAmount, otherCharges, totalAmount, paidAmount, ...rest } = patch;
    const values: Partial<PurchaseEntity> = {
      ...rest,
      subtotal: money(subtotal),
      discountAmount: money(discountAmount),
      taxAmount: money(taxAmount),
      otherCharges: money(otherCharges),
      totalAmount: money(totalAmount),
      paidAmount: money(paidAmount),
    };
    for (const key of Object.keys(values) as (keyof PurchaseEntity)[]) {
      if (values[key] === undefined) delete values[key];
    }
    if (Object.keys(values).length) await this.manager.getRepository(PurchaseEntity).update({ id, shopId }, values);
  }

  async replaceLines(shopId: string, purchaseId: string, lines: NewPurchaseLine[]): Promise<void> {
    const m = this.manager;
    await m.getRepository(PurchaseLineEntity).delete({ purchaseId, shopId });
    await this.insertLines(m, shopId, purchaseId, lines);
  }

  async setLineReceived(shopId: string, lineId: string, receivedQuantity: number): Promise<void> {
    await this.manager.getRepository(PurchaseLineEntity).update({ id: lineId, shopId }, { receivedQuantity });
  }

  async addReceipt(
    shopId: string,
    purchaseId: string,
    receipt: Omit<PurchaseReceipt, 'id' | 'createdAt'>,
  ): Promise<void> {
    const repo = this.manager.getRepository(PurchaseReceiptEntity);
    await repo.save(
      repo.create({
        shopId,
        purchaseId,
        receivedAt: receipt.receivedAt,
        note: receipt.note,
        lines: receipt.lines,
        createdBy: receipt.createdBy,
      }),
    );
  }

  async addPayment(shopId: string, payment: Omit<PurchasePayment, 'id' | 'createdAt'>): Promise<void> {
    const repo = this.manager.getRepository(PurchasePaymentEntity);
    await repo.save(repo.create({ ...payment, shopId, amount: String(payment.amount) }));
  }

  async deletePayment(shopId: string, purchaseId: string, paymentId: string): Promise<boolean> {
    const result = await this.manager
      .getRepository(PurchasePaymentEntity)
      .delete({ id: paymentId, purchaseId, shopId });
    return (result.affected ?? 0) > 0;
  }

  async list(o: PurchasesFilterOptions): Promise<{ items: Purchase[]; total: number }> {
    const m = this.manager;
    const qb = m
      .getRepository(PurchaseEntity)
      .createQueryBuilder('p')
      .where('p.shop_id = :shopId', { shopId: o.shopId });
    if (o.search) {
      qb.andWhere(
        `(p.purchase_number ILIKE :s OR p.vendor_reference ILIKE :s
          OR EXISTS (SELECT 1 FROM vendors v WHERE v.id = p.vendor_id AND v.name ILIKE :s)
          OR EXISTS (SELECT 1 FROM purchase_lines l WHERE l.purchase_id = p.id AND (l.description ILIKE :s OR l.vendor_code ILIKE :s)))`,
        { s: likeOf(o.search) },
      );
    }
    if (o.vendorId) qb.andWhere('p.vendor_id = :vendorId', { vendorId: o.vendorId });
    if (o.status) qb.andWhere('p.status = :status', { status: o.status });
    if (o.paymentStatus) {
      qb.andWhere("p.payment_status = :pay AND p.status <> 'cancelled'", { pay: o.paymentStatus });
    }
    if (o.dateFrom) qb.andWhere('p.order_date >= :from', { from: o.dateFrom });
    if (o.dateTo) qb.andWhere('p.order_date <= :to', { to: o.dateTo });
    if (o.overdue) {
      qb.andWhere('p.status IN (:...open) AND p.expected_date < :today', { open: OPEN, today: o.today });
    }
    if (o.hasBalance === true) qb.andWhere("p.status <> 'cancelled' AND p.total_amount > p.paid_amount");
    if (o.hasBalance === false) qb.andWhere("(p.status = 'cancelled' OR p.total_amount <= p.paid_amount)");

    const [rows, total] = await qb
      .addSelect(SORT[o.sortField], 'sort_key')
      .orderBy('sort_key', o.sortOrder === ESortOrder.ASC ? 'ASC' : 'DESC', 'NULLS LAST')
      .addOrderBy('p.created_at', 'DESC')
      .skip((o.page - 1) * o.limit)
      .take(o.limit)
      .getManyAndCount();
    const vendorIds = [...new Set(rows.map((r) => r.vendorId))];
    const vendors = vendorIds.length
      ? await m.getRepository(VendorEntity).find({ where: { id: In(vendorIds) }, select: ['id', 'name'] })
      : [];
    const names = new Map(vendors.map((v) => [v.id, v.name]));
    return { items: rows.map((r) => toPurchase(r, names.get(r.vendorId) ?? '')), total };
  }

  private async insertLines(
    m: EntityManager,
    shopId: string,
    purchaseId: string,
    lines: NewPurchaseLine[],
  ): Promise<void> {
    if (!lines.length) return;
    const repo = m.getRepository(PurchaseLineEntity);
    await repo.save(
      lines.map((l) =>
        repo.create({
          purchaseId,
          shopId,
          position: l.position,
          catalogueEntryId: l.catalogueEntryId,
          inventoryItemId: l.inventoryItemId,
          description: l.description,
          vendorCode: l.vendorCode,
          rateBasis: l.rateBasis,
          rate: String(l.rate),
          quantity: l.quantity,
          weightGrams: l.weightGrams === null ? null : String(l.weightGrams),
          makingCharges: String(l.makingCharges),
          amount: String(l.amount),
          receivedQuantity: 0,
        }),
      ),
    );
  }
}
