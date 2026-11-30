/** In-memory stand-ins for the vendors & purchases ports (the real repositories are checked on Postgres separately). */
import {
  IPurchasesRepository,
  IUnitOfWork,
  IVendorCatalogueRepository,
  IVendorStockPort,
  IVendorsRepository,
  LinkedStockItem,
  NewPurchase,
  NewPurchaseLine,
  Purchase,
  PurchasePatch,
  PurchasePayment,
  PurchaseReceipt,
  PurchasesService,
  Vendor,
  VendorCatalogueEntry,
  VendorCatalogueEntryPatch,
  VendorCatalogueRate,
} from '../../src/application';

export const SHOP = 'shop-1';
export const OTHER_SHOP = 'shop-2';
// eslint-disable-next-line @typescript-eslint/no-empty-function
const noop = (): void => {};
export const silentLogger = { info: noop, warn: noop, error: noop, debug: noop } as never;

let seq = 0;
const nextId = (prefix: string): string => `${prefix}-${++seq}`;
const clone = <T>(value: T): T => structuredClone(value);

export class FakeVendors implements Partial<IVendorsRepository> {
  rows: Vendor[] = [];
  add(shopId: string, name: string, isActive = true): Vendor {
    const vendor = { id: nextId('vendor'), shopId, name, isActive, tags: [] } as unknown as Vendor;
    this.rows.push(vendor);
    return vendor;
  }
  findById = async (shopId: string, id: string): Promise<Vendor | null> =>
    clone(this.rows.find((v) => v.shopId === shopId && v.id === id) ?? null);
}

export class FakeCatalogue implements Partial<IVendorCatalogueRepository> {
  rows: VendorCatalogueEntry[] = [];
  rates: VendorCatalogueRate[] = [];
  add(shopId: string, vendorId: string, fields: Partial<VendorCatalogueEntry>): VendorCatalogueEntry {
    const entry = {
      id: nextId('entry'),
      shopId,
      vendorId,
      name: 'Entry',
      vendorCode: null,
      rateBasis: 'piece',
      rate: 0,
      makingCharges: 0,
      approxWeightGrams: null,
      inventoryItemId: null,
      imageRefs: [],
      isActive: true,
      ...fields,
    } as VendorCatalogueEntry;
    this.rows.push(entry);
    return entry;
  }
  findById = async (shopId: string, id: string): Promise<VendorCatalogueEntry | null> =>
    clone(this.rows.find((e) => e.shopId === shopId && e.id === id) ?? null);
  findByIds = async (shopId: string, ids: string[]): Promise<VendorCatalogueEntry[]> =>
    clone(this.rows.filter((e) => e.shopId === shopId && ids.includes(e.id)));
  update = async (
    shopId: string,
    id: string,
    patch: VendorCatalogueEntryPatch,
  ): Promise<VendorCatalogueEntry | null> => {
    const entry = this.rows.find((e) => e.shopId === shopId && e.id === id);
    if (entry) Object.assign(entry, patch);
    return clone(entry ?? null);
  };
  addRate = async (_shopId: string, rate: Omit<VendorCatalogueRate, 'id' | 'createdAt'>): Promise<void> => {
    this.rates.unshift({ ...rate, id: nextId('rate'), createdAt: new Date() });
  };
  listRates = async (_shopId: string, entryId: string): Promise<VendorCatalogueRate[]> =>
    clone(this.rates.filter((r) => r.entryId === entryId));
}

export class FakePurchases implements IPurchasesRepository {
  rows: Purchase[] = [];
  nextPurchaseNumber = async (shopId: string): Promise<string> =>
    `PO-${String(this.rows.filter((p) => p.shopId === shopId).length + 1).padStart(6, '0')}`;
  create = async (purchase: NewPurchase, lines: NewPurchaseLine[]): Promise<string> => {
    const id = nextId('purchase');
    this.rows.push({
      ...purchase,
      id,
      vendorName: 'Vendor',
      cancelledAt: null,
      cancelReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      lines: lines.map((l) => ({ ...l, id: nextId('line'), receivedQuantity: 0 })),
      receipts: [],
      payments: [],
    });
    return id;
  };
  private row(shopId: string, id: string): Purchase | undefined {
    return this.rows.find((p) => p.shopId === shopId && p.id === id);
  }
  findById = async (shopId: string, id: string): Promise<Purchase | null> => clone(this.row(shopId, id) ?? null);
  update = async (shopId: string, id: string, patch: PurchasePatch): Promise<void> => {
    Object.assign(this.row(shopId, id) ?? {}, patch);
  };
  replaceLines = async (shopId: string, purchaseId: string, lines: NewPurchaseLine[]): Promise<void> => {
    const purchase = this.row(shopId, purchaseId);
    if (purchase) purchase.lines = lines.map((l) => ({ ...l, id: nextId('line'), receivedQuantity: 0 }));
  };
  setLineReceived = async (shopId: string, lineId: string, receivedQuantity: number): Promise<void> => {
    for (const p of this.rows.filter((r) => r.shopId === shopId)) {
      const line = p.lines.find((l) => l.id === lineId);
      if (line) line.receivedQuantity = receivedQuantity;
    }
  };
  addReceipt = async (
    shopId: string,
    purchaseId: string,
    receipt: Omit<PurchaseReceipt, 'id' | 'createdAt'>,
  ): Promise<void> => {
    this.row(shopId, purchaseId)?.receipts.push({ ...receipt, id: nextId('receipt'), createdAt: new Date() });
  };
  addPayment = async (shopId: string, payment: Omit<PurchasePayment, 'id' | 'createdAt'>): Promise<void> => {
    this.row(shopId, payment.purchaseId)?.payments.push({ ...payment, id: nextId('payment'), createdAt: new Date() });
  };
  deletePayment = async (shopId: string, purchaseId: string, paymentId: string): Promise<boolean> => {
    const purchase = this.row(shopId, purchaseId);
    const before = purchase?.payments.length ?? 0;
    if (purchase) purchase.payments = purchase.payments.filter((p) => p.id !== paymentId);
    return (purchase?.payments.length ?? 0) < before;
  };
  list = async (): Promise<{ items: Purchase[]; total: number }> => ({
    items: clone(this.rows),
    total: this.rows.length,
  });
}

export class FakeStock implements IVendorStockPort {
  items: (LinkedStockItem & { shopId: string })[] = [];
  add(shopId: string, itemName: string, stockQuantity: number, status = 'AVAILABLE'): LinkedStockItem {
    const item = { id: nextId('item'), shopId, sku: null, itemName, stockQuantity, status };
    this.items.push(item);
    return item;
  }
  findItems = async (shopId: string, ids: string[]): Promise<LinkedStockItem[]> =>
    clone(this.items.filter((i) => i.shopId === shopId && ids.includes(i.id)));
  addStock = async (shopId: string, itemId: string, quantity: number): Promise<boolean> => {
    const item = this.items.find((i) => i.shopId === shopId && i.id === itemId);
    if (!item) return false;
    item.stockQuantity += quantity;
    if (item.status === 'SOLD') item.status = 'AVAILABLE';
    return true;
  };
}

/** Runs the work as is; on failure puts the fakes back as they were (like a rolled-back transaction). */
export class FakeUnitOfWork implements IUnitOfWork {
  constructor(private readonly state: { purchases: FakePurchases; stock: FakeStock }) {}
  async runInTransaction<T>(work: () => Promise<T>): Promise<T> {
    const rows = clone(this.state.purchases.rows);
    const items = clone(this.state.stock.items);
    try {
      return await work();
    } catch (err) {
      this.state.purchases.rows = rows;
      this.state.stock.items = items;
      throw err;
    }
  }
}

export function purchasingWorld(): {
  vendors: FakeVendors;
  catalogue: FakeCatalogue;
  purchases: FakePurchases;
  stock: FakeStock;
  service: PurchasesService;
} {
  const vendors = new FakeVendors();
  const catalogue = new FakeCatalogue();
  const purchases = new FakePurchases();
  const stock = new FakeStock();
  const service = new PurchasesService(
    purchases,
    vendors as unknown as IVendorsRepository,
    catalogue as unknown as IVendorCatalogueRepository,
    stock,
    new FakeUnitOfWork({ purchases, stock }),
    silentLogger,
  );
  return { vendors, catalogue, purchases, stock, service };
}
