import { z } from 'zod';

import { AiPreviewChange, AiPreviewField, AiRecordRow, EAiIntent } from '../../domain';
import {
  AiBill,
  AiBillDocumentType,
  AiBillPatch,
  AiBillStockItem,
  AiBillTotals,
  AiMakingChargeMode,
  AiNewBill,
  AiNewBillLine,
  IAiBillsGateway,
} from '../../ports';
import { AiReadTool, AiToolContext, AiToolOutcome, AiWriteTool } from '../ai-tool';
import { isoDay, normalizePhone } from '../lending/lending-shared';

/**
 * Sales bills for the ChatGPT plugin (MCP only): find and read bills (with links to print, download or share them),
 * make a bill from stock items and edit one — priced exactly as the POS prices a line, totals and GST computed by the
 * billing service's own rules, and saved only after the person confirms the preview. Bills are never cancelled or
 * deleted here (that restores stock and is done in the app).
 */

export const BILL_PATHS = {
  list: '/bills',
  pos: '/pos',
  bill: (id: string) => `/bills/${id}`,
} as const;

const MAX_LINES = 30;
const MAX_RUPEES = 100_000_000;
const PAYMENT_MODES = ['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER'] as const;
const MAKING_MODES = ['FIXED', 'PERCENT', 'PER_PC', 'PER_GRAM'] as const;

const money = (n: number) => Math.round(n * 100) / 100;
const rupees = (n: number) =>
  `₹${n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const grams = (n: number) => `${Number(n.toFixed(3))} g`;

const amount = (what: string) => z.number().min(0).max(MAX_RUPEES).describe(`${what} in rupees (₹).`);

const billRef = z
  .string()
  .min(3)
  .max(64)
  .describe('The bill id from earlier results, or its bill number as the user says it (e.g. INV-2026-12-0007).');

// ------------------------------------------------------------------ pricing (same rule as the POS)

/** Making charge in ₹ for one unit: flat, % of the metal value, or ₹ per gram of net weight (as the POS computes). */
export function makingAmount(mode: AiMakingChargeMode, value: number, metalValue: number, netWeight: number): number {
  if (mode === 'PERCENT') return money(metalValue * (value / 100));
  if (mode === 'PER_GRAM') return money(value * netWeight);
  return money(value); // FIXED, PER_PC
}

const lineInput = z
  .strictObject({
    itemId: z.uuid().optional().describe('Stock item id from earlier results.'),
    sku: z.string().min(1).max(40).optional().describe('SKU or barcode the user gave.'),
    quantity: z.number().int().min(1).max(1000).optional().describe('Pieces (default 1).'),
    ratePerGram: amount('Today’s rate per gram for this item’s metal and purity, as the user said it')
      .optional()
      .describe('Rate per gram (₹) the user gave for this item’s metal / purity. Price = net weight × rate + making.'),
    price: amount('Final price of one piece, as the user said it').optional(),
    useTagPrice: z.boolean().optional().describe('true only when the user said to use the item’s stored (tag) price.'),
    making: z
      .strictObject({
        mode: z
          .enum(MAKING_MODES)
          .describe('FIXED ₹, PERCENT of metal value, PER_PC ₹ per piece, PER_GRAM ₹ per gram.'),
        value: z.number().min(0).max(MAX_RUPEES),
      })
      .optional()
      .describe('Only if the user changes the making charge; otherwise the item’s own making charge is used.'),
  })
  .refine((l) => !!l.itemId !== !!l.sku, 'Give either itemId or sku.')
  .refine((l) => [l.ratePerGram, l.price, l.useTagPrice].filter((v) => v !== undefined).length <= 1, {
    message: 'Give only one of ratePerGram, price or useTagPrice.',
  });
type LineInput = z.infer<typeof lineInput>;

type Priced =
  | { kind: 'priced'; line: AiNewBillLine; text: string }
  | { kind: 'ask'; field: string; question: string }
  | { kind: 'reject'; reject: string };

function priceLine(item: AiBillStockItem, input: LineInput, n: number): Priced {
  const label = `${item.itemName} (${item.sku})`;
  const quantity = input.quantity ?? 1;
  if (item.status && item.status !== 'AVAILABLE') {
    return { kind: 'reject', reject: `${label} is ${item.status.toLowerCase()}, not available to sell.` };
  }
  if (item.stockQuantity > 0 && quantity > item.stockQuantity) {
    return { kind: 'reject', reject: `Only ${item.stockQuantity} of ${label} in stock.` };
  }
  const net = item.netWeight ?? 0;
  const base: Omit<AiNewBillLine, 'sellingPrice' | 'makingCharges'> = {
    inventoryItemId: item.id,
    itemName: item.itemName,
    sku: item.sku,
    ...(item.barcode ? { barcode: item.barcode } : {}),
    metalType: item.metalType,
    ...(item.purity ? { purity: item.purity } : {}),
    ...(item.grossWeight !== null ? { grossWeight: item.grossWeight } : {}),
    ...(item.netWeight !== null ? { netWeight: item.netWeight } : {}),
    ...(item.lessWeight !== null ? { lessWeight: item.lessWeight } : {}),
    ...(item.huid ? { huid: item.huid } : {}),
    quantity,
  };
  const qty = quantity > 1 ? ` × ${quantity}` : '';

  if (input.ratePerGram !== undefined) {
    if (net <= 0) {
      return {
        kind: 'ask',
        field: `items.${n}.price`,
        question: `${label} has no net weight saved, so it can't be priced by rate. What is its final price?`,
      };
    }
    const metalValue = money(net * input.ratePerGram);
    const mode = input.making?.mode ?? item.makingChargeMode;
    const making = makingAmount(mode, input.making?.value ?? item.makingCharges, metalValue, net);
    const unit = money(metalValue + making);
    return {
      kind: 'priced',
      line: { ...base, ratePerGram: input.ratePerGram, makingCharges: making, sellingPrice: unit },
      text: `${label}: ${grams(net)} × ${rupees(input.ratePerGram)}/g = ${rupees(metalValue)} + making ${rupees(making)} = ${rupees(unit)}${qty}`,
    };
  }
  if (input.price !== undefined) {
    return {
      kind: 'priced',
      line: { ...base, makingCharges: 0, sellingPrice: money(input.price) },
      text: `${label}: ${rupees(input.price)} (price given)${qty}`,
    };
  }
  if (input.useTagPrice) {
    if (item.sellingPrice <= 0) {
      return {
        kind: 'ask',
        field: `items.${n}.ratePerGram`,
        question: `${label} has no tag price saved. What is today's rate per gram for ${purityText(item)}, or its final price?`,
      };
    }
    return {
      kind: 'priced',
      line: { ...base, makingCharges: 0, sellingPrice: money(item.sellingPrice) },
      text: `${label}: ${rupees(item.sellingPrice)} (tag price)${qty}`,
    };
  }
  return {
    kind: 'ask',
    field: `items.${n}.ratePerGram`,
    question:
      `What is today's rate per gram for ${purityText(item)} (${label}), or its final price?` +
      (item.sellingPrice > 0 ? ` Its tag price is ${rupees(item.sellingPrice)}.` : ''),
  };
}

const purityText = (item: AiBillStockItem) =>
  [item.purity, item.metalType.toLowerCase()].filter(Boolean).join(' ') || 'this metal';

function totalsFields(totals: AiBillTotals, documentType: AiBillDocumentType): AiPreviewField[] {
  const fields: AiPreviewField[] = [{ key: 'subtotal', label: 'Subtotal', value: rupees(totals.subtotal) }];
  if (totals.discount) fields.push({ key: 'discount', label: 'Discount', value: `− ${rupees(totals.discount)}` });
  if (documentType === 'NORMAL_BILL') {
    fields.push(
      { key: 'cgst', label: 'CGST 1.5%', value: rupees(totals.cgstAmount) },
      { key: 'sgst', label: 'SGST 1.5%', value: rupees(totals.sgstAmount) },
    );
  }
  if (totals.roundOff) fields.push({ key: 'roundOff', label: 'Round off', value: rupees(totals.roundOff) });
  fields.push({ key: 'grandTotal', label: 'Grand total', value: rupees(totals.grandTotal) });
  return fields;
}

/** What the model sees of a bill. */
function billView(bill: AiBill) {
  return {
    id: bill.id,
    billNumber: bill.billNumber,
    type: bill.documentType === 'INFORMAL_BILL' ? 'informal' : 'gst',
    status: bill.status,
    issuedAt: bill.issuedAt,
    customerName: bill.customerName,
    customerMobile: bill.customerMobile,
    paymentMode: bill.paymentMode,
    amountReceived: bill.amountReceived,
    totals: bill.totals,
    lines: bill.lines.map((l) => ({
      id: l.id,
      itemName: l.itemName,
      sku: l.sku,
      metalType: l.metalType,
      purity: l.purity,
      netWeight: l.netWeight,
      quantity: l.quantity,
      sellingPrice: l.sellingPrice,
      makingCharges: l.makingCharges,
      lineTotal: l.lineTotal,
    })),
  };
}

const billOut = z.object({
  id: z.string(),
  billNumber: z.string(),
  type: z.string(),
  status: z.string(),
  issuedAt: z.string().nullable(),
  customerName: z.string(),
  customerMobile: z.string().nullable(),
  paymentMode: z.string(),
  amountReceived: z.number().nullable(),
  totals: z.object({
    subtotal: z.number(),
    discount: z.number(),
    cgstAmount: z.number(),
    sgstAmount: z.number(),
    taxAmount: z.number(),
    roundOff: z.number(),
    grandTotal: z.number(),
  }),
  lines: z.array(
    z.object({
      id: z.string(),
      itemName: z.string(),
      sku: z.string(),
      metalType: z.string().nullable(),
      purity: z.string().nullable(),
      netWeight: z.number().nullable(),
      quantity: z.number(),
      sellingPrice: z.number(),
      makingCharges: z.number(),
      lineTotal: z.number(),
    }),
  ),
});

// ------------------------------------------------------------------ bills.search

const searchInput = z.strictObject({
  text: z.string().min(1).max(80).optional().describe('Customer name, mobile or bill number.'),
  customerId: z.uuid().optional().describe('Customer id from customers_search.'),
  from: isoDay.optional().describe('Bills issued on or after this day (YYYY-MM-DD).'),
  to: isoDay.optional().describe('Bills issued on or before this day (YYYY-MM-DD).'),
  limit: z.number().int().min(1).max(20).optional().describe('At most this many (default 10), newest first.'),
});

function billsSearchTool(bills: IAiBillsGateway): AiReadTool<z.infer<typeof searchInput>> {
  return {
    action: 'bills.search',
    intent: EAiIntent.Search,
    mcpOnly: true,
    confirmation: 'never',
    description:
      "Finds the shop's sales bills, newest first: by customer name, mobile or bill number, customer id, or date " +
      'range. Returns each bill’s number, customer (mobile partly hidden), total, payment and status, with a link ' +
      'to open it. Use bills_get for a bill’s lines and its print / PDF / WhatsApp links.',
    input: searchInput,
    output: z.object({ total: z.number(), bills: z.array(billOut) }),
    permission: { module: 'billing', level: 'view' },
    async run(input, ctx: AiToolContext): Promise<AiToolOutcome> {
      const found = await bills.search(ctx.actor.shopId, { ...input, limit: input.limit ?? 10 });
      const rows: AiRecordRow[] = found.bills.map((b) => ({
        id: b.id,
        title: `${b.billNumber} · ${b.customerName || 'Walk-in'}`,
        subtitle: b.issuedAt ? b.issuedAt.slice(0, 10) : null,
        amount: b.totals.grandTotal,
        amountLabel: 'Total',
        status: b.status,
        path: BILL_PATHS.bill(b.id),
      }));
      return {
        kind: 'result',
        data: { total: found.total, bills: found.bills.map(billView) },
        card: { type: 'records', entity: 'bill', title: 'Bills', total: found.total, rows, morePath: BILL_PATHS.list },
      };
    },
  };
}

// ------------------------------------------------------------------ bills.get

const getInput = z.strictObject({ bill: billRef });

function billsGetTool(bills: IAiBillsGateway): AiReadTool<z.infer<typeof getInput>> {
  return {
    action: 'bills.get',
    intent: EAiIntent.Query,
    mcpOnly: true,
    confirmation: 'never',
    description:
      'Opens one sales bill of the shop by id or bill number: its lines (item, weight, quantity, price, making), ' +
      'GST and totals, payment — and links to view it, print it, download it as a PDF or share it on WhatsApp in ' +
      'ByajBazaar. Nothing changes.',
    input: getInput,
    output: billOut,
    permission: { module: 'billing', level: 'view' },
    async run(input, ctx: AiToolContext): Promise<AiToolOutcome> {
      const bill = await bills.get(ctx.actor.shopId, input.bill);
      if (!bill) return { kind: 'rejected', message: 'That bill was not found in this shop.' };
      return {
        kind: 'result',
        data: billView(bill),
        card: { type: 'bill', billId: bill.id, billNumber: bill.billNumber },
      };
    },
  };
}

// ------------------------------------------------------------------ bills.create

const customerInput = z
  .strictObject({
    customerId: z.uuid().optional().describe('An existing customer’s id from customers_search.'),
    name: z.string().min(1).max(120).optional(),
    mobile: z.string().min(10).max(16).optional().describe('10-digit Indian mobile.'),
    address: z.string().min(1).max(300).optional(),
    gstin: z
      .string()
      .regex(/^[0-9]{2}[A-Z0-9]{13}$/i, 'A GSTIN has 15 characters.')
      .optional()
      .describe('Business customer’s GSTIN.'),
  })
  .describe('Leave out for a walk-in customer.');

const createInput = z.strictObject({
  items: z.array(lineInput).min(1).max(MAX_LINES).describe('Stock items being sold, one entry per item.'),
  customer: customerInput.optional(),
  billType: z
    .enum(['gst', 'informal'])
    .optional()
    .describe('gst = normal tax invoice with 3% GST (default); informal = estimate / kachha bill without GST.'),
  paymentMode: z.enum(PAYMENT_MODES).optional().describe('How the customer paid. Ask if the user did not say.'),
  discount: amount('Discount on the bill').optional(),
  amountReceived: amount('Amount received now, if less than the total').optional(),
});
type CreateInput = z.infer<typeof createInput>;

const newLine = z.strictObject({
  inventoryItemId: z.uuid(),
  itemName: z.string(),
  sku: z.string(),
  barcode: z.string().optional(),
  metalType: z.string().optional(),
  purity: z.string().optional(),
  grossWeight: z.number().optional(),
  netWeight: z.number().optional(),
  lessWeight: z.number().optional(),
  huid: z.string().optional(),
  makingCharges: z.number().min(0),
  sellingPrice: z.number().min(0),
  quantity: z.number().int().min(1),
  ratePerGram: z.number().min(0).optional(),
});
const createParams = z.strictObject({
  documentType: z.enum(['NORMAL_BILL', 'INFORMAL_BILL']),
  customerId: z.uuid().optional(),
  customerName: z.string().optional(),
  customerMobile: z.string().optional(),
  customerAddress: z.string().optional(),
  customerGstin: z.string().optional(),
  paymentMode: z.enum(PAYMENT_MODES),
  discount: z.number().min(0).optional(),
  amountReceived: z.number().min(0).optional(),
  lines: z.array(newLine).min(1).max(MAX_LINES),
  /** The grand total the person saw (the bill must come out the same). */
  expectedTotal: z.number(),
});

function billsCreateTool(bills: IAiBillsGateway): AiWriteTool<CreateInput, z.infer<typeof createParams>> {
  return {
    action: 'bills.create',
    intent: EAiIntent.Create,
    mcpOnly: true,
    confirmation: 'required',
    description:
      'Prepares a sales bill for stock items, priced like the ByajBazaar POS: net weight × the rate per gram the ' +
      'user gives + the item’s making charge (or a final price the user gives, or the item’s tag price if they ask ' +
      'for it). Adds 3% GST on a normal bill. Never guess a rate, price, discount or payment mode — ask. Saving the ' +
      'bill marks the items sold in stock.',
    input: createInput,
    parameters: createParams,
    output: billOut,
    permission: { module: 'billing', level: 'edit' },
    async prepare(input, ctx: AiToolContext): Promise<AiToolOutcome> {
      const lines: AiNewBillLine[] = [];
      const texts: string[] = [];
      const missing: { field: string; question: string }[] = [];
      const seen = new Set<string>();
      for (const [n, ref] of input.items.entries()) {
        const item = await bills.stockItem(ctx.actor.shopId, { itemId: ref.itemId, sku: ref.sku });
        if (!item) {
          return {
            kind: 'rejected',
            message: `No stock item ${ref.sku ? `with SKU ${ref.sku}` : 'with that id'} in this shop.`,
          };
        }
        if (seen.has(item.id)) return { kind: 'rejected', message: `${item.itemName} (${item.sku}) is listed twice.` };
        seen.add(item.id);
        const priced = priceLine(item, ref, n);
        if (priced.kind === 'reject') return { kind: 'rejected', message: priced.reject };
        if (priced.kind === 'ask') {
          missing.push({ field: priced.field, question: priced.question });
          continue;
        }
        lines.push(priced.line);
        texts.push(priced.text);
      }
      if (!input.paymentMode) {
        missing.push({
          field: 'paymentMode',
          question: 'How is the customer paying — cash, UPI, card or bank transfer?',
        });
      }
      if (missing.length) return { kind: 'needs_input', missing, known: {} };

      const documentType: AiBillDocumentType = input.billType === 'informal' ? 'INFORMAL_BILL' : 'NORMAL_BILL';
      const subtotal = money(lines.reduce((sum, l) => sum + bills.lineTotal(l.sellingPrice, l.quantity), 0));
      const discount = money(input.discount ?? 0);
      if (discount > subtotal) return { kind: 'rejected', message: 'The discount is more than the bill amount.' };
      const totals = bills.totals(documentType, subtotal, discount);
      const c = input.customer;
      const mobile = c?.mobile ? normalizePhone(c.mobile) : null;
      if (c?.mobile && !mobile) return { kind: 'rejected', message: 'That is not a 10-digit mobile number.' };

      const fields: AiPreviewField[] = [
        {
          key: 'type',
          label: 'Bill',
          value: documentType === 'NORMAL_BILL' ? 'Tax invoice (GST)' : 'Informal bill (no GST)',
        },
        {
          key: 'customer',
          label: 'Customer',
          value: c?.customerId ? 'Existing customer' : c?.name ? `${c.name}${mobile ? ` · ${mobile}` : ''}` : 'Walk-in',
        },
        ...texts.map((t, i) => ({ key: `line${i + 1}`, label: `Item ${i + 1}`, value: t })),
        ...totalsFields(totals, documentType),
        { key: 'payment', label: 'Payment', value: input.paymentMode.replace('_', ' ').toLowerCase() },
      ];
      const warnings = ['Saving the bill marks these items sold (stock goes down).'];
      if (input.amountReceived !== undefined && input.amountReceived < totals.grandTotal) {
        warnings.push(`${rupees(money(totals.grandTotal - input.amountReceived))} stays due on this bill.`);
      }
      return {
        kind: 'proposal',
        parameters: {
          documentType,
          ...(c?.customerId ? { customerId: c.customerId } : {}),
          ...(c?.name ? { customerName: c.name } : {}),
          ...(mobile ? { customerMobile: mobile } : {}),
          ...(c?.address ? { customerAddress: c.address } : {}),
          ...(c?.gstin ? { customerGstin: c.gstin.toUpperCase() } : {}),
          paymentMode: input.paymentMode,
          ...(discount ? { discount } : {}),
          ...(input.amountReceived !== undefined ? { amountReceived: money(input.amountReceived) } : {}),
          lines,
          expectedTotal: totals.grandTotal,
        },
        preview: {
          entity: 'bill',
          mode: 'create',
          title: `New bill · ${rupees(totals.grandTotal)}`,
          summary: `${lines.length} item${lines.length > 1 ? 's' : ''} for ${c?.name ?? (c?.customerId ? 'the customer' : 'a walk-in customer')}, ${rupees(totals.grandTotal)} in total.`,
          fields,
          warnings,
        },
      };
    },
    async execute(parameters, ctx: AiToolContext) {
      const { expectedTotal, ...bill } = parameters;
      const saved = await bills.create(ctx.actor.shopId, ctx.actor.actorUserId, bill as AiNewBill);
      return {
        summary:
          `Bill ${saved.billNumber} saved: ${rupees(saved.totals.grandTotal)}.` +
          (saved.totals.grandTotal !== expectedTotal ? ' (The total differs from the preview — check it.)' : ''),
        data: billView(saved),
        card: { type: 'bill', billId: saved.id, billNumber: saved.billNumber },
        entityType: 'sales_bill',
        entityId: saved.id,
      };
    },
  };
}

// ------------------------------------------------------------------ bills.update

const updateInput = z.strictObject({
  bill: billRef,
  customer: customerInput.optional().describe('New customer details (only what changes).'),
  paymentMode: z.enum(PAYMENT_MODES).optional(),
  discount: amount('New discount on the bill').optional(),
  amountReceived: amount('New amount received').optional(),
  lines: z
    .array(
      z
        .strictObject({
          lineId: z.uuid().optional().describe('The line id from bills_get.'),
          sku: z.string().min(1).max(40).optional().describe('Or the SKU on that line.'),
          price: amount('New price of one piece').optional(),
          ratePerGram: amount('New rate per gram (price = net weight × rate + the line’s making)').optional(),
          quantity: z.number().int().min(1).max(1000).optional(),
        })
        .refine((l) => !!l.lineId !== !!l.sku, 'Give either lineId or sku.')
        .refine((l) => !(l.price !== undefined && l.ratePerGram !== undefined), 'Give price or ratePerGram, not both.'),
    )
    .max(MAX_LINES)
    .optional()
    .describe('Changes to existing lines. Lines can’t be added or removed here — make a new bill instead.'),
});
type UpdateInput = z.infer<typeof updateInput>;

const updateParams = z.strictObject({
  billId: z.uuid(),
  patch: z.strictObject({
    customerName: z.string().optional(),
    customerMobile: z.string().optional(),
    customerAddress: z.string().optional(),
    customerGstin: z.string().optional(),
    paymentMode: z.enum(PAYMENT_MODES).optional(),
    discount: z.number().min(0).optional(),
    amountReceived: z.number().min(0).optional(),
    lines: z
      .array(
        z.strictObject({
          id: z.uuid(),
          sellingPrice: z.number().min(0).optional(),
          makingCharges: z.number().min(0).optional(),
          quantity: z.number().int().min(1).optional(),
        }),
      )
      .optional(),
  }),
  expectedTotal: z.number(),
});

function billsUpdateTool(bills: IAiBillsGateway): AiWriteTool<UpdateInput, z.infer<typeof updateParams>> {
  return {
    action: 'bills.update',
    intent: EAiIntent.Update,
    mcpOnly: true,
    confirmation: 'required',
    description:
      'Prepares changes to a sales bill: customer details, payment mode, amount received, discount, or the price / ' +
      'quantity of its lines (by a new price or a new rate per gram). Totals and GST are recalculated. It overwrites ' +
      'the bill (its history keeps the old values). Lines can’t be added or removed, and bills aren’t cancelled or ' +
      'deleted here.',
    input: updateInput,
    parameters: updateParams,
    output: billOut,
    permission: { module: 'billing', level: 'edit' },
    async prepare(input, ctx: AiToolContext): Promise<AiToolOutcome> {
      const bill = await bills.get(ctx.actor.shopId, input.bill);
      if (!bill) return { kind: 'rejected', message: 'That bill was not found in this shop.' };
      if (bill.status !== 'COMPLETED') {
        return {
          kind: 'rejected',
          message: `Bill ${bill.billNumber} is ${bill.status.toLowerCase()} and can’t be edited.`,
        };
      }
      const changes: AiPreviewChange[] = [];
      const patch: AiBillPatch = {};
      const c = input.customer;
      if (c?.customerId) {
        return {
          kind: 'rejected',
          message: 'To bill another saved customer, make a new bill. Here you can change the name and details.',
        };
      }
      const text = (key: keyof AiBillPatch, label: string, from: string | null, to: string | undefined) => {
        if (to === undefined || to === (from ?? '')) return;
        (patch as Record<string, unknown>)[key] = to;
        changes.push({ key, label, from: from ?? '—', to });
      };
      text('customerName', 'Customer', bill.customerName, c?.name);
      if (c?.mobile) {
        const mobile = normalizePhone(c.mobile);
        if (!mobile) return { kind: 'rejected', message: 'That is not a 10-digit mobile number.' };
        patch.customerMobile = mobile;
        changes.push({ key: 'customerMobile', label: 'Mobile', from: bill.customerMobile ?? '—', to: mobile });
      }
      text('customerAddress', 'Address', null, c?.address);
      text('customerGstin', 'GSTIN', null, c?.gstin?.toUpperCase());
      if (input.paymentMode && input.paymentMode !== bill.paymentMode) {
        patch.paymentMode = input.paymentMode;
        changes.push({ key: 'paymentMode', label: 'Payment', from: bill.paymentMode, to: input.paymentMode });
      }
      if (input.amountReceived !== undefined) {
        patch.amountReceived = money(input.amountReceived);
        changes.push({
          key: 'amountReceived',
          label: 'Amount received',
          from: bill.amountReceived === null ? '—' : rupees(bill.amountReceived),
          to: rupees(patch.amountReceived),
        });
      }

      const lineTotals = new Map(bill.lines.map((l) => [l.id, l.lineTotal]));
      for (const change of input.lines ?? []) {
        const line = change.lineId
          ? bill.lines.find((l) => l.id === change.lineId)
          : bill.lines.find((l) => l.sku.toLowerCase() === change.sku.toLowerCase());
        if (!line)
          return { kind: 'rejected', message: 'That line is not on this bill. Use bills_get to see its lines.' };
        let price = line.sellingPrice;
        if (change.price !== undefined) price = money(change.price);
        if (change.ratePerGram !== undefined) {
          if (!line.netWeight) {
            return {
              kind: 'rejected',
              message: `${line.itemName} has no net weight on the bill; give its new price instead.`,
            };
          }
          price = money(money(line.netWeight * change.ratePerGram) + line.makingCharges);
        }
        const quantity = change.quantity ?? line.quantity;
        if (price === line.sellingPrice && quantity === line.quantity) continue;
        (patch.lines ??= []).push({
          id: line.id,
          ...(price !== line.sellingPrice ? { sellingPrice: price } : {}),
          ...(quantity !== line.quantity ? { quantity } : {}),
        });
        lineTotals.set(line.id, bills.lineTotal(price, quantity));
        changes.push({
          key: `line:${line.id}`,
          label: line.itemName,
          from: `${rupees(line.sellingPrice)} × ${line.quantity}`,
          to: `${rupees(price)} × ${quantity}`,
        });
      }

      const subtotal = money([...lineTotals.values()].reduce((a, b) => a + b, 0));
      const discount = input.discount !== undefined ? money(input.discount) : bill.totals.discount;
      if (input.discount !== undefined && discount !== bill.totals.discount) {
        patch.discount = discount;
        changes.push({ key: 'discount', label: 'Discount', from: rupees(bill.totals.discount), to: rupees(discount) });
      }
      if (discount > subtotal) return { kind: 'rejected', message: 'The discount is more than the bill amount.' };
      if (!changes.length) return { kind: 'rejected', message: 'Nothing would change on this bill.' };
      const totals = bills.totals(bill.documentType, subtotal, discount);
      if (totals.grandTotal !== bill.totals.grandTotal) {
        changes.push({
          key: 'grandTotal',
          label: 'Grand total',
          from: rupees(bill.totals.grandTotal),
          to: rupees(totals.grandTotal),
        });
      }
      return {
        kind: 'proposal',
        parameters: { billId: bill.id, patch, expectedTotal: totals.grandTotal },
        preview: {
          entity: 'bill',
          mode: 'update',
          title: `Change bill ${bill.billNumber}`,
          summary: `${changes.length} change${changes.length > 1 ? 's' : ''}; total ${rupees(totals.grandTotal)}.`,
          fields: totalsFields(totals, bill.documentType),
          changes,
          warnings: ['This overwrites the bill; its history in ByajBazaar keeps the old values.'],
        },
      };
    },
    async execute(parameters, ctx: AiToolContext) {
      const saved = await bills.update(ctx.actor.shopId, ctx.actor.actorUserId, parameters.billId, parameters.patch);
      return {
        summary:
          `Bill ${saved.billNumber} updated: ${rupees(saved.totals.grandTotal)}.` +
          (saved.totals.grandTotal !== parameters.expectedTotal
            ? ' (The total differs from the preview — check it.)'
            : ''),
        data: billView(saved),
        card: { type: 'bill', billId: saved.id, billNumber: saved.billNumber },
        entityType: 'sales_bill',
        entityId: saved.id,
      };
    },
  };
}

/** Every bill tool (MCP only). */
export const billsTools = (bills: IAiBillsGateway) => [
  billsSearchTool(bills),
  billsGetTool(bills),
  billsCreateTool(bills),
  billsUpdateTool(bills),
];
