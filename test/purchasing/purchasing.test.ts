/**
 * Vendors & purchases: the money (line amounts, totals, balances), partial deliveries that add only the pieces
 * received to linked stock, partial payments, and who may use the area.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { OTHER_SHOP, purchasingWorld, SHOP } from './purchasing-fakes';
import {
  EPurchasePaymentMethod,
  EVendorRateBasis,
  PurchaseView,
  purchaseLineAmount,
  purchaseTotalsOf,
} from '../../src/application/features/purchasing';
import { accessRuleFor } from '../../src/application/features/shops/domain/shop-permissions';

const NOW = new Date('2026-11-30T06:00:00Z');

/** A vendor with a linked payal (stock item sold out) and a standalone silver chain priced per gram. */
function shopWithVendor(): ReturnType<typeof purchasingWorld> & {
  vendorId: string;
  payalEntryId: string;
  chainEntryId: string;
  payalItemId: string;
  order: () => Promise<PurchaseView>;
} {
  const world = purchasingWorld();
  const vendor = world.vendors.add(SHOP, 'Shree Ganesh');
  const payalItem = world.stock.add(SHOP, 'Payal', 0, 'SOLD');
  const payal = world.catalogue.add(SHOP, vendor.id, {
    name: 'Heavy payal',
    vendorCode: 'GP-11',
    rate: 470,
    makingCharges: 50,
    inventoryItemId: payalItem.id,
  });
  const chain = world.catalogue.add(SHOP, vendor.id, {
    name: 'Silver chain',
    rateBasis: EVendorRateBasis.Gram,
    rate: 95.5,
    makingCharges: 8,
    approxWeightGrams: 12.5,
  });
  const order = (): Promise<PurchaseView> =>
    world.service.create(
      SHOP,
      {
        vendorId: vendor.id,
        orderDate: '2026-11-20',
        expectedDate: '2026-11-25',
        discountAmount: 20.5,
        taxAmount: 100,
        lines: [
          { catalogueEntryId: payal.id, quantity: 5 },
          { catalogueEntryId: chain.id, quantity: 2 },
          { description: 'Packing boxes', rate: 10, quantity: 3 },
        ],
      },
      'actor',
      NOW,
    );
  return {
    ...world,
    vendorId: vendor.id,
    payalEntryId: payal.id,
    chainEntryId: chain.id,
    payalItemId: payalItem.id,
    order,
  };
}

describe('purchase amounts', () => {
  it('prices per piece or per gram, plus making, then discount, tax and other charges', () => {
    assert.equal(
      purchaseLineAmount({
        rateBasis: EVendorRateBasis.Piece,
        rate: 470,
        quantity: 5,
        weightGrams: null,
        makingCharges: 250,
      }),
      2600,
    );
    assert.equal(
      purchaseLineAmount({
        rateBasis: EVendorRateBasis.Gram,
        rate: 95.5,
        quantity: 2,
        weightGrams: 25,
        makingCharges: 200,
      }),
      2587.5,
    );
    const totals = purchaseTotalsOf(
      [
        { amount: 0.1, quantity: 1, receivedQuantity: 1 },
        { amount: 0.2, quantity: 3, receivedQuantity: 0 },
      ],
      { discountAmount: 0, taxAmount: 0.03, otherCharges: 0 },
      0.33,
      false,
    );
    assert.deepEqual(
      [totals.subtotal, totals.totalAmount, totals.status, totals.paymentStatus],
      [0.3, 0.33, 'partially_received', 'paid'],
    );
  });

  it('copies name, code, rate and stock link from the catalogue when the purchase is made', async () => {
    const w = shopWithVendor();
    const po = await w.order();
    assert.equal(po.purchaseNumber, 'PO-000001');
    assert.deepEqual(
      po.lines.map((l) => [l.description, l.vendorCode, l.rate, l.weightGrams, l.makingCharges, l.amount]),
      [
        ['Heavy payal', 'GP-11', 470, null, 250, 2600],
        ['Silver chain', null, 95.5, 25, 200, 2587.5],
        ['Packing boxes', null, 10, null, 0, 30],
      ],
    );
    assert.equal(po.lines[0].inventoryItemId, w.payalItemId);
    assert.equal(po.lines[1].inventoryItemId, null, 'standalone entry');
    assert.deepEqual([po.totalAmount, po.balance, po.status, po.isOverdue], [5297, 5297, 'ordered', true]);

    // A later catalogue rate change does not touch the purchase.
    w.catalogue.rows[0].rate = 999;
    assert.equal((await w.service.get(SHOP, po.id, NOW)).lines[0].rate, 470);
  });

  it("refuses another vendor's catalogue entries and per-gram lines without a weight", async () => {
    const w = shopWithVendor();
    const other = w.vendors.add(SHOP, 'Kumar');
    await assert.rejects(
      w.service.create(SHOP, { vendorId: other.id, lines: [{ catalogueEntryId: w.payalEntryId, quantity: 1 }] }, 'a'),
      /not this vendor's/,
    );
    await assert.rejects(
      w.service.create(
        SHOP,
        {
          vendorId: w.vendorId,
          lines: [{ description: 'Gold', rateBasis: EVendorRateBasis.Gram, rate: 7000, quantity: 1 }],
        },
        'a',
      ),
      /priced per gram/,
    );
    await assert.rejects(w.service.create(SHOP, { vendorId: w.vendorId, lines: [{ quantity: 1 }] }, 'a'), /enter what/);
    const inactive = w.vendors.add(SHOP, 'Old supplier', false);
    await assert.rejects(
      w.service.create(SHOP, { vendorId: inactive.id, lines: [{ description: 'x', rate: 1, quantity: 1 }] }, 'a'),
      /inactive/,
    );
    await assert.rejects(
      w.service.create(OTHER_SHOP, { vendorId: w.vendorId, lines: [{ description: 'x', rate: 1, quantity: 1 }] }, 'a'),
      /Vendor not found/,
    );
  });
});

describe('partial deliveries', () => {
  it('adds only the pieces received to the linked stock item, and nothing for standalone lines', async () => {
    const w = shopWithVendor();
    const po = await w.order();
    const after = await w.service.receive(
      SHOP,
      po.id,
      {
        lines: [
          { lineId: po.lines[0].id, quantity: 2 },
          { lineId: po.lines[1].id, quantity: 1 },
        ],
      },
      'actor',
      NOW,
    );
    const item = w.stock.items.find((i) => i.id === w.payalItemId);
    assert.deepEqual([item?.stockQuantity, item?.status], [2, 'AVAILABLE'], 'sold-out item back in stock with 2');
    assert.equal(w.stock.items.length, 1, 'no stock item created for the standalone chain');
    assert.deepEqual([after.status, after.receivedQuantity, after.totalQuantity], ['partially_received', 3, 10]);
    assert.deepEqual(
      after.receipts[0].lines.map((l) => [l.quantity, l.stockApplied]),
      [
        [2, true],
        [1, false],
      ],
    );

    const done = await w.service.receive(SHOP, po.id, { receiveAll: true }, 'actor', NOW);
    assert.equal(w.stock.items[0].stockQuantity, 5);
    assert.deepEqual([done.status, done.isOverdue, done.receipts.length], ['received', false, 2]);
  });

  it('refuses more than is still to come, and changes nothing when it does', async () => {
    const w = shopWithVendor();
    const po = await w.order();
    await w.service.receive(SHOP, po.id, { lines: [{ lineId: po.lines[0].id, quantity: 4 }] }, 'a', NOW);
    await assert.rejects(
      w.service.receive(
        SHOP,
        po.id,
        {
          lines: [
            { lineId: po.lines[2].id, quantity: 3 },
            { lineId: po.lines[0].id, quantity: 2 },
          ],
        },
        'a',
        NOW,
      ),
      /Only 1 of "Heavy payal"/,
    );
    assert.equal(w.stock.items[0].stockQuantity, 4);
    assert.equal((await w.service.get(SHOP, po.id)).lines[2].receivedQuantity, 0, 'the other line was rolled back');
    await assert.rejects(
      w.service.receive(SHOP, po.id, { lines: [{ lineId: 'not-a-line', quantity: 1 }] }, 'a', NOW),
      /does not belong/,
    );
    await assert.rejects(w.service.receive(SHOP, po.id, {}, 'a', NOW), /Choose what was received/);
  });

  it('locks the items once delivery has started, but the header and amounts can still change', async () => {
    const w = shopWithVendor();
    const po = await w.order();
    const edited = await w.service.update(
      SHOP,
      po.id,
      { lines: [{ catalogueEntryId: w.payalEntryId, quantity: 1, rate: 400 }] },
      NOW,
    );
    assert.deepEqual([edited.lines.length, edited.lines[0].amount, edited.totalAmount], [1, 450, 529.5]);
    await w.service.receive(SHOP, po.id, { receiveAll: true }, 'a', NOW);
    await assert.rejects(
      w.service.update(SHOP, po.id, { lines: [{ description: 'x', rate: 1, quantity: 1 }] }, NOW),
      /delivery has started/,
    );
    const header = await w.service.update(SHOP, po.id, { vendorReference: 'INV-9', taxAmount: 0 }, NOW);
    assert.deepEqual([header.vendorReference, header.totalAmount], ['INV-9', 429.5]);
  });
});

describe('partial payments', () => {
  it('tracks the balance, refuses paying more than is owed, and undoes a mistaken payment', async () => {
    const w = shopWithVendor();
    const po = await w.order();
    let after = await w.service.addPayment(
      SHOP,
      po.id,
      { amount: 2000, method: EPurchasePaymentMethod.Upi, reference: 'UTR1' },
      'a',
      NOW,
    );
    assert.deepEqual([after.paidAmount, after.balance, after.paymentStatus], [2000, 3297, 'partial']);
    await assert.rejects(w.service.addPayment(SHOP, po.id, { amount: 3297.01 }, 'a', NOW), /Only ₹3,297 is left/);
    after = await w.service.addPayment(SHOP, po.id, { amount: 3297 }, 'a', NOW);
    assert.deepEqual([after.balance, after.paymentStatus], [0, 'paid']);
    await assert.rejects(w.service.addPayment(SHOP, po.id, { amount: 1 }, 'a', NOW), /fully paid/);
    await assert.rejects(
      w.service.update(SHOP, po.id, { discountAmount: 100 }, NOW),
      /less than what was already paid/,
    );

    after = await w.service.deletePayment(SHOP, po.id, after.payments[1].id, NOW);
    assert.deepEqual([after.paidAmount, after.paymentStatus, after.payments.length], [2000, 'partial', 1]);
    await assert.rejects(w.service.deletePayment(SHOP, po.id, 'nope', NOW), /Payment not found/);
  });

  it('can receive everything and pay in the same step as ordering', async () => {
    const w = shopWithVendor();
    const po = await w.service.create(
      SHOP,
      {
        vendorId: w.vendorId,
        lines: [{ catalogueEntryId: w.payalEntryId, quantity: 2 }],
        receiveAll: true,
        payment: { amount: 500 },
      },
      'a',
      NOW,
    );
    assert.deepEqual([po.status, po.paymentStatus, po.balance], ['received', 'partial', 540]);
    assert.equal(w.stock.items[0].stockQuantity, 2);
    assert.equal(po.payments[0].method, 'cash');
  });
});

describe('cancelling', () => {
  it('cancels only purchases with nothing received or paid; a cancelled purchase owes nothing', async () => {
    const w = shopWithVendor();
    const po = await w.order();
    await w.service.addPayment(SHOP, po.id, { amount: 100 }, 'a', NOW);
    await assert.rejects(w.service.cancel(SHOP, po.id, {}, NOW), /has payments/);
    const paid = await w.service.get(SHOP, po.id, NOW);
    await w.service.deletePayment(SHOP, po.id, paid.payments[0].id, NOW);
    const cancelled = await w.service.cancel(SHOP, po.id, { reason: 'Ordered elsewhere' }, NOW);
    assert.deepEqual([cancelled.status, cancelled.balance, cancelled.isOverdue], ['cancelled', 0, false]);
    await assert.rejects(w.service.receive(SHOP, po.id, { receiveAll: true }, 'a', NOW), /cancelled/);
    await assert.rejects(w.service.addPayment(SHOP, po.id, { amount: 1 }, 'a', NOW), /cancelled/);

    const received = await w.order();
    await w.service.receive(SHOP, received.id, { lines: [{ lineId: received.lines[2].id, quantity: 1 }] }, 'a', NOW);
    await assert.rejects(w.service.cancel(SHOP, received.id, {}, NOW), /already received/);
  });
});

describe('who may use vendors & purchases', () => {
  it('follows the inventory permission: view to read, edit to change', () => {
    for (const path of ['vendors', 'vendors/v1/catalogue', 'purchases', 'purchases/p1']) {
      assert.deepEqual(accessRuleFor(path, 'GET'), { kind: 'module', module: 'inventory', need: 'view' }, path);
    }
    for (const [method, path] of [
      ['POST', 'vendors'],
      ['PATCH', 'vendors/v1/catalogue/e1'],
      ['POST', 'purchases/p1/receipts'],
      ['POST', 'purchases/p1/payments'],
      ['DELETE', 'purchases/p1/payments/x'],
    ]) {
      assert.deepEqual(accessRuleFor(path, method), { kind: 'module', module: 'inventory', need: 'edit' }, path);
    }
  });
});
