import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { IPurchasesRepository, PURCHASES_REPOSITORY, PurchasePatch } from './i-purchases.repository';
import { IVendorCatalogueRepository, VENDOR_CATALOGUE_REPOSITORY } from './i-vendor-catalogue.repository';
import { IVendorStockPort, VENDOR_STOCK_PORT } from './i-vendor-stock.port';
import { IVendorsRepository, VENDORS_REPOSITORY } from './i-vendors.repository';
import { IUnitOfWork, UNIT_OF_WORK } from '../../../shared';
import {
  NewPurchaseLine,
  Purchase,
  PurchaseHeader,
  PurchaseLine,
  PurchaseReceiptLine,
  PurchaseView,
  VendorCatalogueEntry,
} from '../domain';
import { EPurchasePaymentMethod, EPurchaseStatus, EVendorRateBasis } from '../enums';
import {
  CancelPurchaseRequestModel,
  CreatePurchaseRequestModel,
  ListPurchasesQueryModel,
  PurchaseLineRequestModel,
  PurchasePaymentRequestModel,
  ReceivePurchaseRequestModel,
  UpdatePurchaseRequestModel,
} from '../models';
import {
  cleanText,
  indiaDate,
  purchaseLineAmount,
  purchaseTotalsOf,
  purchaseViewOf,
  roundGrams,
  roundMoney,
} from '../utils';

const rupees = (value: number): string => `₹${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/**
 * Purchases from vendors: ordering (rates copied from the vendor's catalogue), deliveries that may come in parts —
 * only the pieces received are added to linked stock items — and payments that may come in parts too.
 */
@Injectable()
export class PurchasesService {
  constructor(
    @Inject(PURCHASES_REPOSITORY) private readonly purchases: IPurchasesRepository,
    @Inject(VENDORS_REPOSITORY) private readonly vendors: IVendorsRepository,
    @Inject(VENDOR_CATALOGUE_REPOSITORY) private readonly catalogue: IVendorCatalogueRepository,
    @Inject(VENDOR_STOCK_PORT) private readonly stock: IVendorStockPort,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: IUnitOfWork,
    @InjectPinoLogger(PurchasesService.name) private readonly logger: PinoLogger,
  ) {}

  async list(
    shopId: string,
    query: ListPurchasesQueryModel,
    now = new Date(),
  ): Promise<{ items: PurchaseView[]; total: number }> {
    const today = indiaDate(now);
    const result = await this.purchases.list({
      shopId,
      page: query.page ?? 1,
      limit: query.limit ?? 20,
      search: query.search?.trim() || undefined,
      vendorId: query.vendorId,
      status: query.status,
      paymentStatus: query.paymentStatus,
      dateFrom: query.dateFrom,
      dateTo: query.dateTo,
      overdue: query.overdue,
      hasBalance: query.hasBalance,
      today,
      sortField: query.sortField ?? 'orderDate',
      sortOrder: query.sortOrder,
    });
    return { items: result.items.map((p) => purchaseViewOf(p, today)), total: result.total };
  }

  async get(shopId: string, id: string, now = new Date()): Promise<PurchaseView> {
    return purchaseViewOf(await this.find(shopId, id), indiaDate(now));
  }

  async create(
    shopId: string,
    body: CreatePurchaseRequestModel,
    actorId: string | null,
    now = new Date(),
  ): Promise<PurchaseView> {
    const vendor = await this.vendors.findById(shopId, body.vendorId);
    if (!vendor) throw new NotFoundException('Vendor not found');
    if (!vendor.isActive) throw new BadRequestException('This vendor is inactive. Mark it active to buy from it.');
    const lines = await this.resolveLines(shopId, body.vendorId, body.lines);
    const header: PurchaseHeader = {
      orderDate: body.orderDate ?? indiaDate(now),
      expectedDate: body.expectedDate ?? null,
      vendorReference: cleanText(body.vendorReference, 100),
      notes: cleanText(body.notes, 2000),
      discountAmount: roundMoney(body.discountAmount ?? 0),
      taxAmount: roundMoney(body.taxAmount ?? 0),
      otherCharges: roundMoney(body.otherCharges ?? 0),
    };
    const totals = purchaseTotalsOf(
      lines.map((l) => ({ ...l, receivedQuantity: 0 })),
      header,
      0,
      false,
    );
    if (totals.totalAmount < 0) throw new BadRequestException('The discount is more than the purchase total.');

    const id = await this.unitOfWork.runInTransaction(async () => {
      const purchaseNumber = await this.purchases.nextPurchaseNumber(shopId);
      const newId = await this.purchases.create(
        { ...header, ...totals, shopId, vendorId: body.vendorId, purchaseNumber, createdBy: actorId },
        lines,
      );
      if (body.receiveAll) {
        await this.receiveLocked(shopId, newId, { receiveAll: true, receivedAt: now.toISOString() }, actorId);
      }
      if (body.payment) await this.payLocked(shopId, newId, body.payment, actorId, now);
      return newId;
    });
    this.logger.info({ shopId, purchaseId: id, vendorId: body.vendorId }, 'Purchase created');
    return this.get(shopId, id, now);
  }

  async update(shopId: string, id: string, body: UpdatePurchaseRequestModel, now = new Date()): Promise<PurchaseView> {
    // Catalogue lookups happen before the row is locked; the lines are only written if nothing was received.
    const existing = await this.find(shopId, id);
    const newLines = body.lines ? await this.resolveLines(shopId, existing.vendorId, body.lines) : null;
    await this.unitOfWork.runInTransaction(async () => {
      const purchase = await this.find(shopId, id, true);
      this.assertNotCancelled(purchase);
      if (newLines && purchase.receivedQuantity > 0) {
        throw new ConflictException('Items cannot change after delivery has started. Change the amounts instead.');
      }
      const header: PurchaseHeader = {
        orderDate: body.orderDate ?? purchase.orderDate,
        expectedDate: body.expectedDate !== undefined ? (body.expectedDate ?? null) : purchase.expectedDate,
        vendorReference:
          body.vendorReference !== undefined ? cleanText(body.vendorReference, 100) : purchase.vendorReference,
        notes: body.notes !== undefined ? cleanText(body.notes, 2000) : purchase.notes,
        discountAmount: body.discountAmount !== undefined ? roundMoney(body.discountAmount) : purchase.discountAmount,
        taxAmount: body.taxAmount !== undefined ? roundMoney(body.taxAmount) : purchase.taxAmount,
        otherCharges: body.otherCharges !== undefined ? roundMoney(body.otherCharges) : purchase.otherCharges,
      };
      const lines = newLines ? newLines.map((l) => ({ ...l, receivedQuantity: 0 })) : purchase.lines;
      const totals = purchaseTotalsOf(lines, header, purchase.paidAmount, false);
      if (totals.totalAmount < 0) throw new BadRequestException('The discount is more than the purchase total.');
      if (totals.totalAmount < purchase.paidAmount) {
        throw new BadRequestException(
          `The new total (${rupees(totals.totalAmount)}) is less than what was already paid (${rupees(purchase.paidAmount)}). Remove a payment first.`,
        );
      }
      if (newLines) await this.purchases.replaceLines(shopId, id, newLines);
      await this.purchases.update(shopId, id, { ...header, ...totals });
    });
    return this.get(shopId, id, now);
  }

  /** Cancels a purchase nothing was received or paid for yet. */
  async cancel(shopId: string, id: string, body: CancelPurchaseRequestModel, now = new Date()): Promise<PurchaseView> {
    await this.unitOfWork.runInTransaction(async () => {
      const purchase = await this.find(shopId, id, true);
      if (purchase.status === EPurchaseStatus.Cancelled) return;
      if (purchase.receivedQuantity > 0) {
        throw new ConflictException('Items of this purchase were already received, so it cannot be cancelled.');
      }
      if (purchase.paidAmount > 0) {
        throw new ConflictException('This purchase has payments. Remove them before cancelling it.');
      }
      const patch: PurchasePatch = {
        status: EPurchaseStatus.Cancelled,
        cancelledAt: now,
        cancelReason: cleanText(body.reason, 500),
      };
      await this.purchases.update(shopId, id, patch);
    });
    this.logger.info({ shopId, purchaseId: id }, 'Purchase cancelled');
    return this.get(shopId, id, now);
  }

  /** Records a delivery: all of what is pending, or some pieces per line. Linked stock grows by those pieces only. */
  async receive(
    shopId: string,
    id: string,
    body: ReceivePurchaseRequestModel,
    actorId: string | null,
    now = new Date(),
  ): Promise<PurchaseView> {
    await this.unitOfWork.runInTransaction(() =>
      this.receiveLocked(shopId, id, { ...body, receivedAt: body.receivedAt ?? now.toISOString() }, actorId),
    );
    return this.get(shopId, id, now);
  }

  async addPayment(
    shopId: string,
    id: string,
    body: PurchasePaymentRequestModel,
    actorId: string | null,
    now = new Date(),
  ): Promise<PurchaseView> {
    await this.unitOfWork.runInTransaction(() => this.payLocked(shopId, id, body, actorId, now));
    return this.get(shopId, id, now);
  }

  /** Removes a payment entered by mistake. */
  async deletePayment(shopId: string, id: string, paymentId: string, now = new Date()): Promise<PurchaseView> {
    await this.unitOfWork.runInTransaction(async () => {
      const purchase = await this.find(shopId, id, true);
      const payment = purchase.payments.find((p) => p.id === paymentId);
      if (!payment || !(await this.purchases.deletePayment(shopId, id, paymentId))) {
        throw new NotFoundException('Payment not found');
      }
      const paid = roundMoney(purchase.paidAmount - payment.amount);
      const totals = purchaseTotalsOf(purchase.lines, purchase, Math.max(0, paid), false);
      await this.purchases.update(shopId, id, {
        paidAmount: totals.paidAmount,
        paymentStatus: totals.paymentStatus,
      });
    });
    this.logger.info({ shopId, purchaseId: id, paymentId }, 'Purchase payment removed');
    return this.get(shopId, id, now);
  }

  private async receiveLocked(
    shopId: string,
    id: string,
    body: ReceivePurchaseRequestModel & { receivedAt: string },
    actorId: string | null,
  ): Promise<void> {
    const purchase = await this.find(shopId, id, true);
    this.assertNotCancelled(purchase);
    const pending = (line: PurchaseLine): number => Math.max(0, line.quantity - line.receivedQuantity);

    const wanted = new Map<string, number>();
    if (body.receiveAll) {
      for (const line of purchase.lines) if (pending(line) > 0) wanted.set(line.id, pending(line));
    } else {
      for (const item of body.lines ?? []) wanted.set(item.lineId, (wanted.get(item.lineId) ?? 0) + item.quantity);
    }
    if (!wanted.size) {
      throw new BadRequestException(
        body.receiveAll ? 'Everything on this purchase was already received.' : 'Choose what was received.',
      );
    }

    const receiptLines: PurchaseReceiptLine[] = [];
    const updatedLines: PurchaseLine[] = [];
    for (const line of purchase.lines) {
      const quantity = wanted.get(line.id);
      if (quantity === undefined) {
        updatedLines.push(line);
        continue;
      }
      wanted.delete(line.id);
      if (quantity > pending(line)) {
        throw new BadRequestException(
          `Only ${pending(line)} of "${line.description}" are still to come (${quantity} entered).`,
        );
      }
      await this.purchases.setLineReceived(shopId, line.id, line.receivedQuantity + quantity);
      const stockApplied = line.inventoryItemId
        ? await this.stock.addStock(shopId, line.inventoryItemId, quantity)
        : false;
      receiptLines.push({ purchaseLineId: line.id, quantity, inventoryItemId: line.inventoryItemId, stockApplied });
      updatedLines.push({ ...line, receivedQuantity: line.receivedQuantity + quantity });
    }
    if (wanted.size) throw new BadRequestException('A received line does not belong to this purchase.');

    await this.purchases.addReceipt(shopId, id, {
      receivedAt: new Date(body.receivedAt),
      note: cleanText(body.note, 500),
      createdBy: actorId,
      lines: receiptLines,
    });
    const totals = purchaseTotalsOf(updatedLines, purchase, purchase.paidAmount, false);
    await this.purchases.update(shopId, id, {
      receivedQuantity: totals.receivedQuantity,
      status: totals.status,
    });
    this.logger.info(
      { shopId, purchaseId: id, pieces: receiptLines.reduce((s, l) => s + l.quantity, 0) },
      'Purchase delivery received',
    );
  }

  private async payLocked(
    shopId: string,
    id: string,
    body: PurchasePaymentRequestModel,
    actorId: string | null,
    now: Date,
  ): Promise<void> {
    const purchase = await this.find(shopId, id, true);
    this.assertNotCancelled(purchase);
    const amount = roundMoney(body.amount);
    const balance = roundMoney(purchase.totalAmount - purchase.paidAmount);
    if (amount <= 0) throw new BadRequestException('Enter an amount.');
    if (amount > balance) {
      throw new BadRequestException(
        balance > 0 ? `Only ${rupees(balance)} is left to pay on this purchase.` : 'This purchase is fully paid.',
      );
    }
    await this.purchases.addPayment(shopId, {
      purchaseId: id,
      vendorId: purchase.vendorId,
      amount,
      paidAt: body.paidAt ? new Date(body.paidAt) : now,
      method: body.method ?? EPurchasePaymentMethod.Cash,
      reference: cleanText(body.reference, 100),
      note: cleanText(body.note, 500),
      createdBy: actorId,
    });
    const totals = purchaseTotalsOf(purchase.lines, purchase, purchase.paidAmount + amount, false);
    await this.purchases.update(shopId, id, { paidAmount: totals.paidAmount, paymentStatus: totals.paymentStatus });
  }

  /** Lines with the catalogue's name, code, rate and stock link copied in (the vendor's own entries only). */
  private async resolveLines(
    shopId: string,
    vendorId: string,
    input: PurchaseLineRequestModel[],
  ): Promise<NewPurchaseLine[]> {
    const ids = [...new Set(input.map((l) => l.catalogueEntryId).filter((v): v is string => !!v))];
    const entries = new Map<string, VendorCatalogueEntry>(
      (await this.catalogue.findByIds(shopId, ids)).filter((e) => e.vendorId === vendorId).map((e) => [e.id, e]),
    );
    return input.map((line, index) => {
      const entry = line.catalogueEntryId ? entries.get(line.catalogueEntryId) : undefined;
      if (line.catalogueEntryId && !entry) {
        throw new BadRequestException(`Line ${index + 1}: the catalogue entry is not this vendor's.`);
      }
      const description = cleanText(line.description, 200) ?? entry?.name ?? null;
      if (!description) throw new BadRequestException(`Line ${index + 1}: enter what is being bought.`);
      const rate = line.rate ?? entry?.rate;
      if (rate === undefined) throw new BadRequestException(`Line ${index + 1}: enter a rate.`);
      const rateBasis = line.rateBasis ?? entry?.rateBasis ?? EVendorRateBasis.Piece;
      const perPieceWeight = entry?.approxWeightGrams ?? null;
      const weightGrams =
        line.weightGrams !== undefined && line.weightGrams !== null
          ? roundGrams(line.weightGrams)
          : perPieceWeight !== null
            ? roundGrams(perPieceWeight * line.quantity)
            : null;
      if (rateBasis === EVendorRateBasis.Gram && !(weightGrams && weightGrams > 0)) {
        throw new BadRequestException(`Line ${index + 1}: enter the weight — it is priced per gram.`);
      }
      const units = rateBasis === EVendorRateBasis.Gram ? (weightGrams ?? 0) : line.quantity;
      const makingCharges = roundMoney(line.makingCharges ?? (entry ? entry.makingCharges * units : 0));
      const resolved = {
        position: index + 1,
        catalogueEntryId: entry?.id ?? null,
        inventoryItemId: entry?.inventoryItemId ?? null,
        description,
        vendorCode: line.vendorCode !== undefined ? cleanText(line.vendorCode, 60) : (entry?.vendorCode ?? null),
        rateBasis,
        rate: roundMoney(rate),
        quantity: line.quantity,
        weightGrams,
        makingCharges,
      };
      return { ...resolved, amount: purchaseLineAmount(resolved) };
    });
  }

  private async find(shopId: string, id: string, lock = false): Promise<Purchase> {
    const purchase = await this.purchases.findById(shopId, id, { lock });
    if (!purchase) throw new NotFoundException('Purchase not found');
    return purchase;
  }

  private assertNotCancelled(purchase: Purchase): void {
    if (purchase.status === EPurchaseStatus.Cancelled) throw new ConflictException('This purchase was cancelled.');
  }
}
