import { z } from 'zod';

import { ITEM_STATUSES, METAL_TYPES, normalizePurity, titleCase } from './inventory-terms';
import { AiLabelPrintItem, EAiIntent } from '../../domain';
import { AiInventoryItem, IAiInventoryGateway } from '../../ports';
import { AiReadTool, AiToolContext, AiToolOutcome } from '../ai-tool';
import { isoDay } from '../lending/lending-shared';

/** The label designer prints at most this many different items at once (its barcode preview API takes 50). */
export const MAX_LABEL_ITEMS = 50;
const MAX_COPIES = 20;

/** The web app's label designer (fe-byajbazaar: app/(protected)/inventory/label-designer). */
export const LABEL_DESIGNER_PATH = '/inventory/label-designer';

/** Built-in label stocks of the designer (fe-byajbazaar: lib/labels/presetCatalog.ts). */
export const LABEL_TEMPLATE_IDS = {
  batch: 'builtin-jewellery-batch-50x100',
  roll: 'builtin-jewellery-roll-50x25',
} as const;
export type LabelTemplateChoice = keyof typeof LABEL_TEMPLATE_IDS;

/**
 * The designer link that opens with these items selected, the copies set and printing started:
 * `/inventory/label-designer?ids=…&qty=…&template=…&print=1`.
 */
export function labelDesignerPath(
  items: Pick<AiLabelPrintItem, 'id' | 'copies'>[],
  template: LabelTemplateChoice | null,
): string {
  const params = new URLSearchParams({ ids: items.map((i) => i.id).join(',') });
  if (items.some((i) => i.copies > 1)) params.set('qty', items.map((i) => i.copies).join(','));
  if (template) params.set('template', LABEL_TEMPLATE_IDS[template]);
  params.set('print', '1');
  return `${LABEL_DESIGNER_PATH}?${params.toString()}`;
}

/** Today in India (YYYY-MM-DD) — the day the inventory list's "added" filter uses. */
const istDay = (now: Date): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

const input = z.strictObject({
  itemIds: z
    .array(z.uuid())
    .min(1)
    .max(MAX_LABEL_ITEMS)
    .optional()
    .describe('Item ids, when they came from earlier results in this conversation.'),
  skus: z
    .array(z.string().min(1).max(30))
    .min(1)
    .max(MAX_LABEL_ITEMS)
    .optional()
    .describe('SKUs / barcodes the person gave.'),
  text: z.string().min(1).max(80).optional().describe('Words to find items by name, e.g. "payal".'),
  metalType: z.enum(METAL_TYPES).optional(),
  purity: z.string().min(1).max(20).optional().describe('Purity as the shop says it: "22K", "916", "70%".'),
  categoryName: z.string().min(1).max(80).optional(),
  status: z.enum(ITEM_STATUSES).optional().describe('Default AVAILABLE when finding items by name, date or metal.'),
  addedToday: z.boolean().optional().describe('Only items added to stock today.'),
  addedFrom: isoDay.optional().describe('Items added on or after this day (YYYY-MM-DD).'),
  addedTo: isoDay.optional().describe('Items added on or before this day (YYYY-MM-DD).'),
  latest: z
    .number()
    .int()
    .min(1)
    .max(MAX_LABEL_ITEMS)
    .optional()
    .describe('Only the N items added most recently ("last 5 items").'),
  copies: z.number().int().min(1).max(MAX_COPIES).optional().describe('Labels per item (default 1).'),
  template: z
    .enum(['batch', 'roll'])
    .optional()
    .describe(
      'Label stock, only if the person named one: batch = 50×100 jewellery tag sheet, roll = 50×25 thermal roll.',
    ),
});
type Input = z.infer<typeof input>;

const labelItem = z.object({
  id: z.string(),
  sku: z.string().nullable(),
  itemName: z.string(),
  metalType: z.string(),
  purity: z.string().nullable(),
  grossWeight: z.number().nullable(),
  netWeight: z.number().nullable(),
  copies: z.number(),
});
const output = z.object({
  total: z.number(),
  labels: z.number(),
  copies: z.number(),
  template: z.enum(['batch', 'roll']).nullable(),
  path: z.string(),
  truncated: z.boolean(),
  notFound: z.array(z.string()),
  items: z.array(labelItem),
});

const toLabelItem = (item: AiInventoryItem, copies: number): AiLabelPrintItem => ({
  id: item.id,
  sku: item.sku ?? null,
  itemName: item.itemName,
  metalType: item.metalType,
  purity: item.purity ?? null,
  grossWeight: item.grossWeight ?? null,
  netWeight: item.netWeight ?? null,
  copies,
});

/**
 * labels.print — "print labels for today's items", "AB-0012 ka tag 3 copy". Finds the items and returns a card whose
 * button opens the label designer with them selected and starts printing on the shop's label printer. Reads only:
 * printing happens in the person's browser, with the label stock they choose there.
 */
export function labelsPrintTool(gateway: IAiInventoryGateway): AiReadTool<Input> {
  return {
    action: 'labels.print',
    intent: EAiIntent.Navigate,
    description:
      'Print barcode labels / tags for inventory items ("label print karo", "tag nikalo", "print labels for ' +
      'today\'s new items"). Finds the items and gives the person a Print labels button that opens the label designer ' +
      'with them selected and starts printing. Identify items by itemIds from earlier results, SKUs, a name / metal / ' +
      `purity / category, items added today or between dates, or the latest N added. At most ${MAX_LABEL_ITEMS} items; ` +
      'copies = labels per item.',
    input,
    output,
    permission: { module: 'inventory', level: 'view' },
    confirmation: 'never',
    auditReads: true,

    async run(args: Input, ctx: AiToolContext): Promise<AiToolOutcome> {
      const shopId = ctx.actor.shopId;
      const copies = args.copies ?? 1;
      const notFound: string[] = [];
      let items: AiInventoryItem[] = [];
      let total = 0;

      if (args.itemIds?.length) {
        const ids = [...new Set(args.itemIds)];
        const found = await Promise.all(ids.map((id) => gateway.get(shopId, id)));
        found.forEach((item, i) => (item ? items.push(item) : notFound.push(ids[i])));
        total = items.length;
      } else if (args.skus?.length) {
        const skus = [...new Set(args.skus.map((s) => s.trim()).filter(Boolean))];
        const found = await Promise.all(
          skus.map(async (sku) => {
            const { items: hits } = await gateway.search(shopId, { search: sku, limit: 5 });
            return hits.find((i) => i.sku?.toLowerCase() === sku.toLowerCase()) ?? null;
          }),
        );
        found.forEach((item, i) => (item ? items.push(item) : notFound.push(skus[i])));
        total = items.length;
      } else if (
        args.text ||
        args.metalType ||
        args.purity ||
        args.categoryName ||
        args.status ||
        args.addedToday ||
        args.addedFrom ||
        args.addedTo ||
        args.latest
      ) {
        let categoryId: string | undefined;
        if (args.categoryName) {
          const wanted = args.categoryName.trim().toLowerCase();
          const match = (await gateway.listCategories(shopId)).find(
            (c) => c.name.trim().toLowerCase().replace(/s$/, '') === wanted.replace(/s$/, ''),
          );
          if (!match) return { kind: 'rejected', message: `There is no category "${args.categoryName.trim()}".` };
          categoryId = match.id;
        }
        const today = args.addedToday ? istDay(ctx.now) : undefined;
        const limit = Math.min(args.latest ?? MAX_LABEL_ITEMS, MAX_LABEL_ITEMS);
        // Newest first: "the latest 5" are the first 5.
        const result = await gateway.search(shopId, {
          search: args.text,
          metalType: args.metalType,
          purity: normalizePurity(args.purity),
          status: args.status ?? 'AVAILABLE',
          categoryId,
          addedFrom: today ?? args.addedFrom,
          addedTo: today ?? args.addedTo,
          limit,
        });
        items = result.items.slice(0, limit);
        total = args.latest ? items.length : result.total;
      } else {
        return {
          kind: 'needs_input',
          missing: [
            {
              field: 'items',
              question:
                'Which items should I print labels for? Tell me the SKUs, a name (e.g. payal), or say "today\'s new items".',
            },
          ],
          known: args.copies ? { copies: args.copies } : {},
        };
      }

      items = [...new Map(items.map((i) => [i.id, i] as const)).values()].slice(0, MAX_LABEL_ITEMS);
      if (!items.length) {
        return {
          kind: 'rejected',
          message: notFound.length
            ? `No item in this shop has ${notFound.length === 1 ? 'that SKU' : 'these SKUs'}: ${notFound.join(', ')}.`
            : 'No items match. Check the name, SKU or date.',
        };
      }

      const labelItems = items.map((item) => toLabelItem(item, copies));
      const template = args.template ?? null;
      const labels = labelItems.length * copies;
      return {
        kind: 'result',
        data: {
          total,
          labels,
          copies,
          template,
          path: labelDesignerPath(labelItems, template),
          truncated: total > labelItems.length,
          notFound,
          items: labelItems,
        },
        card: {
          type: 'label_print',
          title:
            labelItems.length === 1
              ? `${titleCase(labelItems[0].itemName)}${labelItems[0].sku ? ` (${labelItems[0].sku})` : ''}`
              : `${labelItems.length} items`,
          labels,
          template,
          items: labelItems,
        },
      };
    },
  };
}
