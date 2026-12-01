import { HttpException, Inject, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';

import { assertValid, businessCall, num } from './byajbazaar-calls';
import {
  computeBillLineTotal,
  computeBillTotals,
  CreateSalesBillRequestModel,
  EDocumentType,
  IInventoryItemService,
  INVENTORY_ITEM_SERVICE,
  InventoryItem,
  ISalesBillService,
  ListInventoryItemsQueryModel,
  ListSalesBillsQueryModel,
  SALES_BILL_SERVICE,
  SalesBill,
  UpdateSalesBillRequestModel,
} from '../../../application';
import {
  AiBill,
  AiBillDocumentType,
  AiBillPatch,
  AiBillStockItem,
  AiBillTotals,
  AiMakingChargeMode,
  AiNewBill,
  IAiBillsGateway,
} from '../../application';

/** Bill history label for changes made from ChatGPT (MCP). */
const CHANNEL = 'chatgpt';
const MAKING_MODES = new Set(['FIXED', 'PERCENT', 'PER_PC', 'PER_GRAM']);
const BILL_NUMBER = /^[A-Z]{2,4}-\d{4}-\d{2}-\d{3,6}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const maskPhone = (phone?: string | null): string | null => {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 4 ? `••••${digits.slice(-4)}` : null;
};

/**
 * The assistant's bills gateway: ByajBazaar's own billing service and the bill API's request models and validation —
 * so a bill made from ChatGPT gets the same number series, GST, stock deduction and history as one made at the POS.
 */
@Injectable()
export class ByajBazaarBillsAdapter implements IAiBillsGateway {
  constructor(
    @Inject(SALES_BILL_SERVICE) private readonly bills: ISalesBillService,
    @Inject(INVENTORY_ITEM_SERVICE) private readonly items: IInventoryItemService,
  ) {}

  async stockItem(shopId: string, ref: { itemId?: string; sku?: string }): Promise<AiBillStockItem | null> {
    if (ref.itemId) {
      try {
        return toStockItem(await this.items.getById(ref.itemId, shopId));
      } catch (err) {
        if (err instanceof HttpException && [400, 403, 404].includes(err.getStatus())) return null;
        throw err;
      }
    }
    const code = ref.sku?.trim().toLowerCase();
    if (!code) return null;
    const paged = await this.items.getAll(
      shopId,
      plainToInstance(ListInventoryItemsQueryModel, { search: ref.sku.trim(), pageSize: 20 }),
    );
    const item = paged.items.find(
      (i) => i.sku?.toLowerCase() === code || i.barcode?.toLowerCase() === code || i.itemCode?.toLowerCase() === code,
    );
    return item ? toStockItem(item) : null;
  }

  totals(documentType: AiBillDocumentType, subtotal: number, discount: number): AiBillTotals {
    const t = computeBillTotals(documentType as EDocumentType, subtotal, discount);
    return {
      subtotal,
      discount,
      cgstAmount: t.cgstAmount,
      sgstAmount: t.sgstAmount,
      taxAmount: t.taxAmount,
      roundOff: t.roundOff,
      grandTotal: t.grandTotal,
    };
  }

  lineTotal(sellingPrice: number, quantity: number): number {
    return computeBillLineTotal(sellingPrice, quantity);
  }

  async search(
    shopId: string,
    query: { text?: string; customerId?: string; from?: string; to?: string; limit: number },
  ): Promise<{ total: number; bills: AiBill[] }> {
    const listQuery = plainToInstance(ListSalesBillsQueryModel, {
      search: query.text,
      customerId: query.customerId,
      dateFrom: query.from,
      dateTo: query.to,
      pageSize: Math.min(Math.max(query.limit, 1), 20),
      sortField: 'createdAt',
      sortOrder: 'desc',
    });
    const paged = await this.bills.list(shopId, listQuery);
    return { total: paged.totalCount ?? paged.items.length, bills: paged.items.map(toBill) };
  }

  async get(shopId: string, idOrNumber: string): Promise<AiBill | null> {
    const ref = idOrNumber.trim();
    if (UUID.test(ref)) {
      try {
        return toBill(await this.bills.getById(ref, shopId));
      } catch (err) {
        if (err instanceof HttpException && [403, 404].includes(err.getStatus())) return null;
        throw err;
      }
    }
    if (!BILL_NUMBER.test(ref)) return null;
    const paged = await this.bills.list(
      shopId,
      plainToInstance(ListSalesBillsQueryModel, { search: ref, pageSize: 5 }),
    );
    const match = paged.items.find((b) => b.billNumber.toLowerCase() === ref.toLowerCase());
    // The list leaves lines out: read the full bill.
    return match?.id ? toBill(await this.bills.getById(match.id, shopId)) : null;
  }

  async create(shopId: string, actorUserId: string, bill: AiNewBill): Promise<AiBill> {
    const dto = plainToInstance(CreateSalesBillRequestModel, {
      documentType: bill.documentType,
      customerId: bill.customerId,
      customerName: bill.customerName,
      customerMobile: bill.customerMobile,
      customerAddress: bill.customerAddress,
      customerGstin: bill.customerGstin,
      paymentMode: bill.paymentMode,
      discount: bill.discount,
      amountReceived: bill.amountReceived,
      items: bill.lines.map((l) => ({ ...l })),
    });
    await assertValid(dto);
    const saved = await businessCall(() =>
      this.bills.create(dto, shopId, { performedBy: actorUserId, channel: CHANNEL }),
    );
    return toBill(saved);
  }

  async update(shopId: string, actorUserId: string, id: string, patch: AiBillPatch): Promise<AiBill> {
    const dto = plainToInstance(UpdateSalesBillRequestModel, {
      ...patch,
      ...(patch.lines ? { items: patch.lines } : {}),
      lines: undefined,
    });
    delete (dto as unknown as Record<string, unknown>).lines;
    await assertValid(dto);
    const saved = await businessCall(() =>
      this.bills.update(id, dto, shopId, { performedBy: actorUserId, channel: CHANNEL }),
    );
    return toBill(saved);
  }
}

function toStockItem(item: InventoryItem): AiBillStockItem {
  const mode = String(item.makingChargeMode ?? 'FIXED');
  return {
    id: item.id,
    itemName: item.itemName,
    sku: item.sku ?? '',
    barcode: item.barcode ?? null,
    metalType: String(item.metalType),
    purity: item.purity ?? null,
    grossWeight: num(item.grossWeight),
    netWeight: num(item.netWeight),
    lessWeight: num(item.lessWeight),
    huid: item.huid ?? null,
    makingCharges: num(item.makingCharges) ?? 0,
    makingChargeMode: (MAKING_MODES.has(mode) ? mode : 'FIXED') as AiMakingChargeMode,
    sellingPrice: num(item.sellingPrice) ?? 0,
    stockQuantity: num(item.stockQuantity) ?? 0,
    status: item.status ? String(item.status) : null,
  };
}

function toBill(bill: SalesBill): AiBill {
  return {
    id: bill.id,
    billNumber: bill.billNumber,
    documentType: bill.documentType === EDocumentType.InformalBill ? 'INFORMAL_BILL' : 'NORMAL_BILL',
    status: String(bill.status),
    issuedAt: bill.issuedAt ? new Date(bill.issuedAt).toISOString() : null,
    customerName: bill.customerName ?? '',
    customerMobile: maskPhone(bill.customerMobile),
    customerId: bill.customerId ?? null,
    paymentMode: String(bill.paymentMode),
    amountReceived: num(bill.amountReceived),
    totals: {
      subtotal: num(bill.subtotal) ?? 0,
      discount: num(bill.discount) ?? 0,
      cgstAmount: num(bill.cgstAmount) ?? 0,
      sgstAmount: num(bill.sgstAmount) ?? 0,
      taxAmount: num(bill.taxAmount) ?? 0,
      roundOff: num(bill.roundOff) ?? 0,
      grandTotal: num(bill.grandTotal) ?? 0,
    },
    lines: (bill.items ?? []).map((l) => ({
      id: l.id,
      inventoryItemId: l.inventoryItemId ?? null,
      itemName: l.itemName,
      sku: l.sku,
      metalType: l.metalType ?? null,
      purity: l.purity ?? null,
      netWeight: num(l.netWeight),
      quantity: num(l.quantity) ?? 1,
      sellingPrice: num(l.sellingPrice) ?? 0,
      makingCharges: num(l.makingCharges) ?? 0,
      lineTotal: num(l.lineTotal) ?? 0,
    })),
  };
}
