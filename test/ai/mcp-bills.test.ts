/**
 * Sales bills over MCP (the ChatGPT plugin): lines priced like the POS (net weight × the rate the user gives + the
 * item's making charge by its mode, or a given / tag price), GST and totals by the billing service's own rules, never a
 * guessed rate or payment mode, stock checked — and nothing saved until confirm_action. Edits recalculate the total.
 * The adapter sends the bill API's own request models (validated) with the bill history channel.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';

import { assistant, SHOP, silentLogger, STAFF } from './fakes';
import {
  AiBill,
  AiBillDocumentType,
  AiBillPatch,
  AiBillStockItem,
  AiNewBill,
  IAiBillsGateway,
} from '../../src/ai/application';
import { makingAmount } from '../../src/ai/application/tools';
import { ByajBazaarBillsAdapter } from '../../src/ai/infrastructure/adapters/byajbazaar-bills.adapter';
import { AiMcpPrincipal, AiMcpToolsService, IAiMcpAccess } from '../../src/ai/mcp';
import {
  computeBillLineTotal,
  computeBillTotals,
  EDocumentType,
  oauthScopeIds,
  ROLE_PRESETS,
  scopedPermissions,
  scopeFor,
} from '../../src/application';

const WEB = 'https://www.byajbazaar.test';

class FakeAccess implements IAiMcpAccess {
  enabled = true;
  endpoints() {
    return { resource: 'https://api.test/api/v1/mcp', resourceMetadata: 'https://api.test/.well-known/x' };
  }
  async authenticate() {
    return null;
  }
  async planProblem() {
    return null;
  }
  scopeFor(module: string, level: 'view' | 'edit') {
    return scopeFor(module, level);
  }
  scopes() {
    return oauthScopeIds();
  }
  async profile() {
    return { shopName: 'Gupta Jewellers', personName: 'Ravi', email: null };
  }
  webUrl(path: string) {
    return `${WEB}${path}`;
  }
}

const stock = (over: Partial<AiBillStockItem> & { sku: string }): AiBillStockItem => ({
  id: randomUUID(),
  itemName: 'Gold Bangle',
  barcode: null,
  metalType: 'GOLD',
  purity: '22K',
  grossWeight: 10.8,
  netWeight: 10.5,
  lessWeight: 0.3,
  huid: 'AB12CD',
  makingCharges: 1500,
  makingChargeMode: 'FIXED',
  sellingPrice: 80_000,
  stockQuantity: 1,
  status: 'AVAILABLE',
  ...over,
});

/** Bills kept in memory; totals use the real billing rules. */
class MemoryBills implements IAiBillsGateway {
  readonly items: AiBillStockItem[] = [
    stock({ sku: 'AB-0012' }),
    stock({ sku: 'RG-7', itemName: 'Ruby Ring', makingCharges: 12, makingChargeMode: 'PERCENT', netWeight: 4 }),
    stock({
      sku: 'CH-3',
      itemName: 'Silver Chain',
      metalType: 'SILVER',
      purity: '92.5',
      makingChargeMode: 'PER_GRAM',
      makingCharges: 20,
      netWeight: 25,
      sellingPrice: 0,
    }),
    stock({ sku: 'OLD-1', itemName: 'Sold Kada', status: 'SOLD' }),
    stock({ sku: 'NW-1', itemName: 'Studs', netWeight: null, sellingPrice: 5000 }),
    stock({
      sku: 'TOE-1',
      itemName: 'Toe rings',
      stockQuantity: 3,
      makingCharges: 100,
      metalType: 'SILVER',
      purity: '92.5',
      netWeight: 2,
    }),
  ];
  readonly bills: AiBill[] = [];
  readonly created: AiNewBill[] = [];
  readonly updates: { id: string; patch: AiBillPatch }[] = [];

  async stockItem(_shopId: string, ref: { itemId?: string; sku?: string }) {
    return this.items.find((i) => i.id === ref.itemId || i.sku.toLowerCase() === ref.sku?.toLowerCase()) ?? null;
  }
  totals(documentType: AiBillDocumentType, subtotal: number, discount: number) {
    const t = computeBillTotals(documentType as EDocumentType, subtotal, discount);
    return { subtotal, discount, ...t };
  }
  lineTotal(price: number, qty: number) {
    return computeBillLineTotal(price, qty);
  }
  async search() {
    return { total: this.bills.length, bills: this.bills };
  }
  async get(_shopId: string, ref: string) {
    return this.bills.find((b) => b.id === ref || b.billNumber === ref) ?? null;
  }
  async create(_shopId: string, _actor: string, bill: AiNewBill) {
    this.created.push(bill);
    const lines = bill.lines.map((l) => ({
      id: randomUUID(),
      inventoryItemId: l.inventoryItemId,
      itemName: l.itemName,
      sku: l.sku,
      metalType: l.metalType ?? null,
      purity: l.purity ?? null,
      netWeight: l.netWeight ?? null,
      quantity: l.quantity,
      sellingPrice: l.sellingPrice,
      makingCharges: l.makingCharges,
      lineTotal: this.lineTotal(l.sellingPrice, l.quantity),
    }));
    const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
    const saved: AiBill = {
      id: randomUUID(),
      billNumber: `INV-2026-12-${String(this.bills.length + 1).padStart(4, '0')}`,
      documentType: bill.documentType,
      status: 'COMPLETED',
      issuedAt: new Date().toISOString(),
      customerName: bill.customerName ?? 'Walk-in',
      customerMobile: bill.customerMobile ? `••••${bill.customerMobile.slice(-4)}` : null,
      customerId: bill.customerId ?? null,
      paymentMode: bill.paymentMode,
      amountReceived: bill.amountReceived ?? null,
      totals: this.totals(bill.documentType, subtotal, bill.discount ?? 0),
      lines,
    };
    this.bills.push(saved);
    return saved;
  }
  async update(_shopId: string, _actor: string, id: string, patch: AiBillPatch) {
    this.updates.push({ id, patch });
    const bill = this.bills.find((b) => b.id === id)!;
    for (const p of patch.lines ?? []) {
      const line = bill.lines.find((l) => l.id === p.id)!;
      line.sellingPrice = p.sellingPrice ?? line.sellingPrice;
      line.quantity = p.quantity ?? line.quantity;
      line.lineTotal = this.lineTotal(line.sellingPrice, line.quantity);
    }
    if (patch.paymentMode) bill.paymentMode = patch.paymentMode;
    bill.totals = this.totals(
      bill.documentType,
      bill.lines.reduce((s, l) => s + l.lineTotal, 0),
      patch.discount ?? bill.totals.discount,
    );
    return bill;
  }
}

function principal(scopes: string[], role: Record<string, string> = ROLE_PRESETS.owner, actor = SHOP): AiMcpPrincipal {
  return {
    grantId: 'grant-1',
    clientName: 'ChatGPT',
    actor: {
      shopId: SHOP,
      actorUserId: actor,
      shopRole: actor === SHOP ? 'owner' : 'viewer',
      permissions: scopedPermissions({ ...role }, scopes),
      channel: 'mcp',
    },
    rolePermissions: { ...role },
    scopes,
  };
}

function world() {
  const bills = new MemoryBills();
  const a = assistant({ bills });
  const tools = new AiMcpToolsService(
    a.config,
    a.registry,
    a.actionsService,
    a.actions,
    a.audit,
    new FakeAccess(),
    silentLogger,
  );
  return { a, bills, tools };
}

/** The structured result of a bill tool call, as these tests read it. */
interface Result {
  status: string;
  error?: string;
  message: string;
  summary: string;
  url?: string;
  printUrl?: string;
  pdfUrl?: string;
  whatsappUrl?: string;
  actionId?: string;
  payloadHash?: string;
  missing: { field: string; question: string }[];
  preview: {
    title: string;
    fields: { label: string; value: string }[];
    changes?: { label: string; from: string; to: string }[];
    warnings: string[];
  };
  data: { billNumber: string; totals: { grandTotal: number } };
}
const sc = (r: { structuredContent: Record<string, unknown> }) => r.structuredContent as unknown as Result;
const noRequest = {} as never;
const WRITE = principal(['billing:write']);
const field = (r: Result, label: string) => r.preview.fields.find((f) => f.label === label)?.value;

async function call(tools: AiMcpToolsService, name: string, args: object, p = WRITE) {
  return sc(await tools.call(p, name, args, noRequest));
}
async function confirm(tools: AiMcpToolsService, preview: Result, p = WRITE) {
  return call(tools, 'confirm_action', { actionId: preview.actionId, payloadHash: preview.payloadHash }, p);
}

describe('MCP bills — tools and permissions', () => {
  it('billing:read lists search / get; billing:write adds create / update; never in the in-app assistant', () => {
    const { tools, a } = world();
    const read = tools.list(principal(['billing:read'])).map((t) => t.name);
    assert.ok(read.includes('bills_search') && read.includes('bills_get'));
    assert.ok(!read.includes('bills_create') && !read.includes('bills_update'));
    const write = tools.list(WRITE).map((t) => t.name);
    for (const n of ['bills_create', 'bills_update', 'confirm_action']) assert.ok(write.includes(n), n);
    const create = tools.list(WRITE).find((t) => t.name === 'bills_create')!;
    assert.deepEqual(create.securitySchemes, [{ type: 'oauth2', scopes: ['billing:write'] }]);
    assert.equal(create.annotations.readOnlyHint, true, 'a preview saves nothing');
    const viewer = tools.list(principal(oauthScopeIds(), ROLE_PRESETS.viewer, STAFF)).map((t) => t.name);
    assert.ok(!viewer.includes('bills_create'));
    const inApp = a.registry.forActor(principal(oauthScopeIds()).actor).map((t) => t.action);
    assert.ok(!inApp.some((x) => x.startsWith('bills.')));
  });
});

describe('MCP bills — pricing like the POS', () => {
  it('making charge by mode: fixed ₹, % of metal value, ₹ per gram', () => {
    assert.equal(makingAmount('FIXED', 1500, 75_600, 10.5), 1500);
    assert.equal(makingAmount('PER_PC', 250, 1000, 2), 250);
    assert.equal(makingAmount('PERCENT', 12, 28_800, 4), 3456);
    assert.equal(makingAmount('PER_GRAM', 20, 2250, 25), 500);
  });

  it('rate per gram: net weight × rate + making; GST and totals as the billing service computes them', async () => {
    const { tools, bills } = world();
    const preview = await call(tools, 'bills_create', {
      items: [
        { sku: 'AB-0012', ratePerGram: 7200 },
        { sku: 'rg-7', ratePerGram: 7200 },
        { sku: 'CH-3', ratePerGram: 90 },
      ],
      customer: { name: 'Sunita Sharma', mobile: '+91 98765 43210' },
      paymentMode: 'UPI',
      discount: 1000,
    });
    assert.equal(preview.status, 'awaiting_confirmation', JSON.stringify(preview));
    // 10.5 × 7200 = 75,600 + 1,500 = 77,100 · 4 × 7200 = 28,800 + 12% = 32,256 · 25 × 90 = 2,250 + 500 = 2,750
    assert.match(field(preview, 'Item 1')!, /10\.5 g × ₹7,200\/g = ₹75,600 \+ making ₹1,500 = ₹77,100/);
    assert.match(field(preview, 'Item 2')!, /= ₹32,256$/);
    assert.match(field(preview, 'Item 3')!, /= ₹2,750$/);
    const expected = computeBillTotals(EDocumentType.NormalBill, 77_100 + 32_256 + 2_750, 1000);
    assert.equal(field(preview, 'Subtotal'), '₹1,12,106');
    assert.equal(field(preview, 'Grand total'), `₹${expected.grandTotal.toLocaleString('en-IN')}`);
    assert.ok(field(preview, 'CGST 1.5%'));
    assert.equal(field(preview, 'Customer'), 'Sunita Sharma · 9876543210');
    assert.match(preview.preview.warnings[0], /marks these items sold/);
    assert.equal(bills.created.length, 0, 'a preview saves nothing');

    const done = await confirm(tools, preview);
    assert.equal(done.status, 'completed', JSON.stringify(done));
    assert.match(done.summary, /^Bill INV-2026-12-0001 saved/);
    const saved = bills.created[0];
    assert.equal(saved.paymentMode, 'UPI');
    assert.equal(saved.customerMobile, '9876543210');
    assert.deepEqual(
      saved.lines.map((l) => [l.sku, l.sellingPrice, l.makingCharges, l.ratePerGram]),
      [
        ['AB-0012', 77_100, 1500, 7200],
        ['RG-7', 32_256, 3456, 7200],
        ['CH-3', 2750, 500, 90],
      ],
    );
    assert.equal(done.url, `${WEB}/bills/${bills.bills[0].id}?shop=${SHOP}`);
    assert.equal(done.printUrl, `${WEB}/bills/${bills.bills[0].id}?print=1&shop=${SHOP}`);
    assert.equal(done.pdfUrl, `${WEB}/bills/${bills.bills[0].id}?download=1&shop=${SHOP}`);
    assert.equal(done.whatsappUrl, `${WEB}/bills/${bills.bills[0].id}?whatsapp=1&shop=${SHOP}`);

    await confirm(tools, preview);
    assert.equal(bills.created.length, 1, 'confirming again does not bill twice');
  });

  it('never guesses: asks for the rate (mentioning the tag price) and the payment mode', async () => {
    const { tools, bills } = world();
    const r = await call(tools, 'bills_create', { items: [{ sku: 'AB-0012' }] });
    assert.equal(r.status, 'needs_input');
    assert.deepEqual(
      r.missing.map((m) => m.field),
      ['items.0.ratePerGram', 'paymentMode'],
    );
    assert.match(r.missing[0].question, /rate per gram for 22K gold .*tag price is ₹80,000/);
    const noTag = await call(tools, 'bills_create', {
      items: [{ sku: 'CH-3', useTagPrice: true }],
      paymentMode: 'CASH',
    });
    assert.match(noTag.missing[0].question, /no tag price saved/);
    const noWeight = await call(tools, 'bills_create', {
      items: [{ sku: 'NW-1', ratePerGram: 7000 }],
      paymentMode: 'CASH',
    });
    assert.match(noWeight.missing[0].question, /no net weight saved/);
    assert.equal(bills.created.length, 0);
  });

  it('a given price, the tag price, quantities and an informal bill without GST', async () => {
    const { tools, bills } = world();
    const preview = await call(tools, 'bills_create', {
      items: [
        { sku: 'NW-1', useTagPrice: true },
        { sku: 'TOE-1', price: 450, quantity: 3 },
      ],
      billType: 'informal',
      paymentMode: 'CASH',
      amountReceived: 5000,
    });
    assert.equal(preview.status, 'awaiting_confirmation', JSON.stringify(preview));
    assert.match(field(preview, 'Item 1')!, /₹5,000 \(tag price\)/);
    assert.match(field(preview, 'Item 2')!, /₹450 \(price given\) × 3/);
    assert.equal(field(preview, 'Grand total'), '₹6,350');
    assert.equal(field(preview, 'CGST 1.5%'), undefined, 'no GST on an informal bill');
    assert.match(preview.preview.warnings[1], /₹1,350 stays due/);
    await confirm(tools, preview);
    assert.equal(bills.created[0].documentType, 'INFORMAL_BILL');
  });

  it('refused before a preview: unknown or sold items, too many pieces, listed twice, discount over the total', async () => {
    const { tools } = world();
    const reject = async (args: object, pattern: RegExp) => {
      const r = await call(tools, 'bills_create', { paymentMode: 'CASH', ...args });
      assert.equal(r.status, 'rejected', JSON.stringify(r));
      assert.match(r.message, pattern);
    };
    await reject({ items: [{ sku: 'NOPE', price: 10 }] }, /No stock item with SKU NOPE/);
    await reject({ items: [{ sku: 'OLD-1', price: 10 }] }, /is sold, not available/);
    await reject({ items: [{ sku: 'TOE-1', price: 10, quantity: 5 }] }, /Only 3 of Toe rings/);
    await reject(
      {
        items: [
          { sku: 'AB-0012', price: 10 },
          { sku: 'ab-0012', price: 10 },
        ],
      },
      /listed twice/,
    );
    await reject({ items: [{ sku: 'AB-0012', price: 1000 }], discount: 2000 }, /discount is more than/);
    await reject({ items: [{ sku: 'AB-0012', price: 1000 }], customer: { mobile: '12345678901' } }, /10-digit mobile/);
    const both = await tools.call(
      WRITE,
      'bills_create',
      { items: [{ sku: 'AB-0012', price: 1, ratePerGram: 2 }] },
      noRequest,
    );
    assert.equal(sc(both).error, 'invalid_input');
  });
});

describe('MCP bills — reading and editing', () => {
  async function savedBill(tools: AiMcpToolsService, bills: MemoryBills) {
    const preview = await call(tools, 'bills_create', {
      items: [
        { sku: 'AB-0012', ratePerGram: 7200 },
        { sku: 'TOE-1', price: 450, quantity: 2 },
      ],
      paymentMode: 'CASH',
    });
    await confirm(tools, preview);
    return bills.bills.at(-1)!;
  }

  it('get by bill number: lines, totals and print / PDF / WhatsApp links', async () => {
    const { tools, bills } = world();
    const bill = await savedBill(tools, bills);
    const got = await call(tools, 'bills_get', { bill: bill.billNumber }, principal(['billing:read']));
    assert.equal(got.status, 'ok');
    assert.equal(got.data.billNumber, 'INV-2026-12-0001');
    assert.match(got.printUrl!, /\?print=1&shop=/);
    const missing = await call(tools, 'bills_get', { bill: 'INV-2026-12-9999' }, principal(['billing:read']));
    assert.match(missing.message, /not found/);
  });

  it('edit: a new rate on a line and a discount — changes shown from → to, total recalculated, saved on confirm', async () => {
    const { tools, bills } = world();
    const bill = await savedBill(tools, bills);
    const preview = await call(tools, 'bills_update', {
      bill: bill.billNumber,
      lines: [{ sku: 'AB-0012', ratePerGram: 7300 }],
      discount: 500,
      paymentMode: 'UPI',
    });
    assert.equal(preview.status, 'awaiting_confirmation', JSON.stringify(preview));
    // 10.5 × 7300 = 76,650 + making 1,500 = 78,150
    const line = preview.preview.changes!.find((c) => c.label === 'Gold Bangle')!;
    assert.deepEqual([line.from, line.to], ['₹77,100 × 1', '₹78,150 × 1']);
    const total = computeBillTotals(EDocumentType.NormalBill, 78_150 + 900, 500).grandTotal;
    assert.equal(field(preview, 'Grand total'), `₹${total.toLocaleString('en-IN')}`);
    assert.equal(bills.updates.length, 0);
    const done = await confirm(tools, preview);
    assert.equal(done.status, 'completed', JSON.stringify(done));
    assert.equal(bills.updates[0].patch.lines![0].sellingPrice, 78_150);
    assert.equal(bills.updates[0].patch.paymentMode, 'UPI');
    assert.equal(bills.bills[0].totals.grandTotal, total);
    assert.match(done.summary, new RegExp(`updated: ₹${total.toLocaleString('en-IN')}\\.$`));
  });

  it('edit refused: nothing changes, unknown line, cancelled bill, another saved customer', async () => {
    const { tools, bills } = world();
    const bill = await savedBill(tools, bills);
    let r = await call(tools, 'bills_update', { bill: bill.billNumber, paymentMode: 'CASH' });
    assert.match(r.message, /Nothing would change/);
    r = await call(tools, 'bills_update', { bill: bill.billNumber, lines: [{ sku: 'XX-1', price: 5 }] });
    assert.match(r.message, /not on this bill/);
    r = await call(tools, 'bills_update', { bill: bill.billNumber, customer: { customerId: randomUUID() } });
    assert.match(r.message, /make a new bill/);
    bills.bills[0].status = 'CANCELLED';
    r = await call(tools, 'bills_update', { bill: bill.billNumber, discount: 10 });
    assert.match(r.message, /cancelled and can’t be edited/);
  });
});

describe('Bills adapter — the bill API’s own request models', () => {
  it('create: validated CreateSalesBillRequestModel, bill history channel and the person who did it', async () => {
    const calls: { dto: Record<string, unknown>; shopId: string; context: unknown }[] = [];
    const service = {
      create: async (dto: Record<string, unknown>, shopId: string, context: unknown) => {
        calls.push({ dto, shopId, context });
        return {
          id: randomUUID(),
          billNumber: 'INV-2026-12-0042',
          documentType: 'NORMAL_BILL',
          customerName: 'Walk-in',
          customerMobile: '9876543210',
          subtotal: 1000,
          discount: 0,
          taxAmount: 30,
          cgstAmount: 15,
          sgstAmount: 15,
          roundOff: 0,
          grandTotal: 1030,
          paymentMode: 'CASH',
          status: 'COMPLETED',
          issuedAt: new Date(),
          items: [],
        };
      },
    };
    const adapter = new ByajBazaarBillsAdapter(service as never, {} as never);
    const saved = await adapter.create(SHOP, STAFF, {
      documentType: 'NORMAL_BILL',
      paymentMode: 'CASH',
      lines: [
        {
          inventoryItemId: randomUUID(),
          itemName: 'Ring',
          sku: 'R-1',
          makingCharges: 100,
          sellingPrice: 1000,
          quantity: 1,
          ratePerGram: 7000,
        },
      ],
    });
    assert.equal(calls[0].shopId, SHOP);
    assert.deepEqual(calls[0].context, { performedBy: STAFF, channel: 'chatgpt' });
    assert.equal(saved.customerMobile, '••••3210', 'phones partly hidden');
    assert.equal(saved.totals.grandTotal, 1030);
    await assert.rejects(
      adapter.create(SHOP, STAFF, {
        documentType: 'NORMAL_BILL',
        paymentMode: 'CASH',
        lines: [
          { inventoryItemId: 'not-a-uuid', itemName: 'X', sku: 'X', makingCharges: 0, sellingPrice: 1, quantity: 1 },
        ],
      }),
      /not valid/,
    );
  });

  it('totals are exactly the billing service’s (GST 1.5% + 1.5%, rounded to the rupee)', () => {
    const adapter = new ByajBazaarBillsAdapter({} as never, {} as never);
    const t = adapter.totals('NORMAL_BILL', 112_106, 1000);
    assert.equal(t.cgstAmount, 1666.59);
    assert.equal(t.grandTotal, Math.round(111_106 * 1.03));
    assert.equal(adapter.totals('INFORMAL_BILL', 6350.4, 0).grandTotal, 6350);
  });
});
