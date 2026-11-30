/**
 * ByajBazaar AI label printing (labels.print): which items it picks, the designer link it builds, and that it reads
 * only — within the person's shop, with their inventory access.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assistant, callTool, lastToolResults, OTHER_SHOP, owner, say, SHOP, STAFF, viewer } from './fakes';
import { AiActor, AiCard } from '../../src/ai/application/domain';
import {
  labelDesignerPath,
  labelsPrintTool,
  LABEL_TEMPLATE_IDS,
  MAX_LABEL_ITEMS,
} from '../../src/ai/application/tools';

type LabelCard = Extract<AiCard, { type: 'label_print' }>;
interface LabelResult {
  status: string;
  data: { path: string; labels: number; notFound: string[]; truncated: boolean; items: { id: string }[] };
}

describe('ByajBazaar AI — printing labels', () => {
  it('"AB-0012 aur AB-0013 ke 3 label" → a print card and the label designer link, nothing changed', async () => {
    const a = assistant();
    const payal = a.inventory.add(SHOP, { itemName: 'Payal', metalType: 'SILVER', sku: 'AB-0012', grossWeight: 20 });
    const ring = a.inventory.add(SHOP, { itemName: 'Ring', metalType: 'GOLD', sku: 'AB-0013' });
    a.model.script(
      callTool('labels_print', { skus: ['AB-0012', 'ab-0013', 'XX-9'], copies: 3 }),
      say('Tap Print labels to print 6 labels.'),
    );
    const res = await a.orchestrator.chat(owner(), { message: 'AB-0012 aur AB-0013 ke 3 label print karo' });

    const card = res.cards.find((c): c is LabelCard => c.type === 'label_print');
    assert.ok(card, 'a label_print card');
    assert.equal(card.labels, 6);
    assert.deepEqual(
      card.items.map((i) => [i.sku, i.copies]),
      [
        ['AB-0012', 3],
        ['AB-0013', 3],
      ],
    );
    const result = lastToolResults(a.model)[0] as unknown as LabelResult;
    assert.equal(result.status, 'ok');
    assert.deepEqual(result.data.notFound, ['XX-9']);
    const url = new URL(result.data.path, 'https://www.byajbazaar.com');
    assert.equal(url.pathname, '/inventory/label-designer');
    assert.equal(url.searchParams.get('ids'), `${payal.id},${ring.id}`);
    assert.equal(url.searchParams.get('qty'), '3,3');
    assert.equal(url.searchParams.get('print'), '1');
    assert.equal(url.searchParams.get('template'), null, 'the shop keeps its usual label stock');
    assert.equal(res.actions.length, 0, 'printing needs no confirmation');
    assert.ok(!a.inventory.calls.some((c) => c.method === 'create' || c.method === 'update'), 'nothing is changed');
    assert.ok(a.audit.events().includes('TOOL_EXECUTED'), 'the read is audited');
  });

  it("today's new items: the India date and available stock", async () => {
    const a = assistant();
    a.inventory.add(SHOP, { itemName: 'Bichhiya', metalType: 'SILVER' });
    const tool = labelsPrintTool(a.inventory);
    // 20:00 UTC on 30 Nov is already 1 Dec in India.
    const outcome = await tool.run(
      { addedToday: true, template: 'roll' },
      { actor: owner(), conversationId: 'c', now: new Date('2026-11-30T20:00:00Z') },
    );
    const search = a.inventory.calls.find((c) => c.method === 'search')?.args as Record<string, unknown>;
    assert.equal(search.addedFrom, '2026-12-01');
    assert.equal(search.addedTo, '2026-12-01');
    assert.equal(search.status, 'AVAILABLE');
    assert.equal(outcome.kind, 'result');
    const path = (outcome as { data: { path: string } }).data.path;
    assert.equal(new URL(path, 'https://x').searchParams.get('template'), LABEL_TEMPLATE_IDS.roll);
    assert.equal(new URL(path, 'https://x').searchParams.get('qty'), null, 'one copy each: no qty');
  });

  it('asks which items when nothing identifies them, and says so when nothing matches', async () => {
    const a = assistant();
    const tool = labelsPrintTool(a.inventory);
    const ctx = { actor: owner(), conversationId: 'c', now: new Date() };
    assert.equal((await tool.run({ copies: 2 }, ctx)).kind, 'needs_input');
    const none = await tool.run({ text: 'kangan' }, ctx);
    assert.equal(none.kind, 'rejected');
  });

  it("never prints another shop's items (ids from elsewhere are not found)", async () => {
    const a = assistant();
    const theirs = a.inventory.add(OTHER_SHOP, { itemName: 'Kada', metalType: 'GOLD' });
    const outcome = await labelsPrintTool(a.inventory).run(
      { itemIds: [theirs.id] },
      { actor: owner(SHOP), conversationId: 'c', now: new Date() },
    );
    assert.equal(outcome.kind, 'rejected');
    assert.ok(
      a.inventory.calls.every((c) => c.shopId === SHOP),
      'only the actor’s shop is read',
    );
  });

  it('caps a print at the designer limit and says it was cut', async () => {
    const a = assistant();
    for (let i = 0; i < MAX_LABEL_ITEMS + 5; i++)
      a.inventory.add(SHOP, { itemName: `Chain ${i}`, metalType: 'SILVER' });
    a.inventory.search = async (shopId, q) => {
      const items = a.inventory.items.filter((i) => i.shopId === shopId);
      return { total: items.length, items: items.slice(0, q.limit) };
    };
    const outcome = await labelsPrintTool(a.inventory).run(
      { metalType: 'SILVER' },
      { actor: owner(), conversationId: 'c', now: new Date() },
    );
    const data = (outcome as unknown as LabelResult).data;
    assert.equal(data.items.length, MAX_LABEL_ITEMS);
    assert.equal(data.truncated, true);
  });

  it('is offered to view-only members, not to members without inventory access', async () => {
    const a = assistant();
    a.model.script(say('ok'));
    await a.orchestrator.chat(viewer(), { message: 'labels' });
    assert.ok(
      a.model.requests[0].tools.some((t) => t.name === 'labels_print'),
      'viewers can print labels',
    );

    const whatsappOnly: AiActor = {
      shopId: SHOP,
      actorUserId: STAFF,
      shopRole: 'whatsapp',
      permissions: { customers: 'view', whatsapp: 'edit', inventory: 'none' },
    };
    a.model.script(say('ok'));
    await a.orchestrator.chat(whatsappOnly, { message: 'labels' });
    assert.ok(!a.model.requests[1].tools.some((t) => t.name === 'labels_print'));
  });

  it('labelDesignerPath: copies per item and the label stock', () => {
    const path = labelDesignerPath(
      [
        { id: 'a', copies: 2 },
        { id: 'b', copies: 1 },
      ],
      'batch',
    );
    const url = new URL(path, 'https://x');
    assert.equal(url.searchParams.get('ids'), 'a,b');
    assert.equal(url.searchParams.get('qty'), '2,1');
    assert.equal(url.searchParams.get('template'), LABEL_TEMPLATE_IDS.batch);
  });
});
