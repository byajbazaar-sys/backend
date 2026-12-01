/**
 * Admin-editable prices: one active plan per interval is the price everywhere (website, apps, checkout). A new price
 * becomes a new plan and the old one is switched off — never deleted — so current subscribers keep their price.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { Plan } from '../../src/application/features/payments/domain';
import { UpdatePlanPatch } from '../../src/application/features/payments/models';
import { IPlansRepository } from '../../src/application/features/payments/service/i-plans.repository';
import { PaymentsService } from '../../src/application/features/payments/service/payments.service';
import { PlanService } from '../../src/application/features/payments/service/plan.service';

class FakePlans implements IPlansRepository {
  rows: Plan[] = [];
  private seq = 0;

  async findAll() {
    return this.rows.map((r) => ({ ...r }));
  }
  async findById(id: string) {
    return this.rows.find((r) => r.id === id) ?? null;
  }
  async findByProviderPlanId(providerPlanId: string) {
    return this.rows.find((r) => r.providerPlanId === providerPlanId) ?? null;
  }
  async findByNameAndPrice(name: string, price: number) {
    return this.rows.find((r) => r.name === name && r.price === price) ?? null;
  }
  async findActiveDefault() {
    return this.rows.find((r) => r.active && r.interval === 'monthly') ?? null;
  }
  async findActiveCheckoutPlans() {
    return this.rows.filter((r) => r.active).sort((a, b) => a.price - b.price);
  }
  async deactivateOtherActive(interval: string, keepId: string) {
    for (const r of this.rows) if (r.active && r.interval === interval && r.id !== keepId) r.active = false;
  }
  async insert(data: Plan) {
    const row = { ...data, id: `plan-${++this.seq}`, listPrice: data.listPrice ?? null };
    this.rows.push(row);
    return { ...row };
  }
  async update(id: string, patch: UpdatePlanPatch) {
    const row = this.rows.find((r) => r.id === id)!;
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) (row as unknown as Record<string, unknown>)[k] = v;
    return { ...row };
  }
}

/** Razorpay: one plan per amount + period, found or created. */
const razorpay = {
  created: [] as string[],
  async ensureBillingPlan(amountPaise: number, period: string) {
    const id = `rzp_${period}_${amountPaise}`;
    if (!this.created.includes(id)) this.created.push(id);
    return { id, amount: amountPaise, currency: 'INR', period, interval: 1, raw: {} };
  },
};

let plans: FakePlans;
let service: PlanService;
const active = (interval: string) => plans.rows.filter((r) => r.active && r.interval === interval);

beforeEach(() => {
  plans = new FakePlans();
  razorpay.created = [];
  service = new PlanService(plans, razorpay as never);
  plans.rows.push(
    {
      id: 'm',
      name: 'Monthly',
      price: 499,
      listPrice: 1499,
      currency: 'INR',
      interval: 'monthly',
      intervalCount: 1,
      providerPlanId: 'rzp_monthly_49900',
      active: true,
    },
    {
      id: 'y',
      name: 'Yearly',
      price: 5999,
      listPrice: 15999,
      currency: 'INR',
      interval: 'yearly',
      intervalCount: 1,
      providerPlanId: 'rzp_yearly_599900',
      active: true,
    },
  );
});

describe('admin plan prices', () => {
  it('a new yearly price becomes a new active plan; the old plan is kept but switched off', async () => {
    const next = await service.update('y', { price: 4999 });

    assert.equal(next.price, 4999);
    assert.equal(next.listPrice, 15999, 'list price carries over');
    assert.equal(next.providerPlanId, 'rzp_yearly_499900');
    assert.deepEqual(
      active('yearly').map((r) => r.id),
      [next.id],
    );
    const old = plans.rows.find((r) => r.id === 'y')!;
    assert.equal(old.active, false);
    assert.equal(old.price, 5999, 'old plan row is untouched, so existing subscriptions keep their history');
    assert.deepEqual(
      active('monthly').map((r) => r.id),
      ['m'],
      'monthly is not affected',
    );
  });

  it('going back to an earlier price reuses that plan row instead of duplicating it', async () => {
    const cheaper = await service.update('y', { price: 4999 });
    const back = await service.update(cheaper.id!, { price: 5999, listPrice: 12999 });

    assert.equal(back.id, 'y');
    assert.equal(back.listPrice, 12999);
    assert.equal(plans.rows.length, 3);
    assert.deepEqual(
      active('yearly').map((r) => r.id),
      ['y'],
    );
  });

  it('changes the crossed-out list price in place, or removes it', async () => {
    assert.equal((await service.update('m', { listPrice: 999 })).listPrice, 999);
    assert.equal((await service.update('m', { listPrice: null })).listPrice, null);
    assert.equal(plans.rows.length, 2);
  });

  it('refuses a list price that is not above the price', async () => {
    await assert.rejects(service.update('m', { listPrice: 499 }), /higher than the plan price/);
    await assert.rejects(service.update('y', { price: 4999, listPrice: 3999 }), /higher than the plan price/);
    assert.equal(active('yearly')[0].id, 'y', 'nothing changed');
  });

  it('turning a plan on switches off the other plan of that interval', async () => {
    plans.rows.push({
      id: 'y2',
      name: 'Yearly',
      price: 3999,
      listPrice: null,
      currency: 'INR',
      interval: 'yearly',
      intervalCount: 1,
      providerPlanId: 'p2',
      active: false,
    });
    await service.update('y2', { active: true });
    assert.deepEqual(
      active('yearly').map((r) => r.id),
      ['y2'],
    );
  });

  it('creating an active plan makes it the only active plan of its interval', async () => {
    const created = await service.create({ name: 'Yearly', price: 4499, interval: 'yearly', listPrice: 15999 });
    assert.deepEqual(
      active('yearly').map((r) => r.id),
      [created.id],
    );
    assert.equal(created.listPrice, 15999);
  });
});

describe('public pricing', () => {
  it('returns the active monthly and yearly prices with their list prices and the trial length', async () => {
    await service.update('y', { price: 4999 });
    const payments = new PaymentsService(
      {} as never,
      razorpay as never,
      {} as never,
      {} as never,
      {} as never,
      plans,
      {} as never,
      {} as never,
    );
    const pricing = await payments.getPublicPricing();

    assert.deepEqual({ ...pricing.monthly }, { price: 499, listPrice: 1499, currency: 'INR' });
    assert.deepEqual({ ...pricing.yearly }, { price: 4999, listPrice: 15999, currency: 'INR' });
    assert.equal(pricing.trialDays, 7);
  });

  it('returns null for an interval with no active plan', async () => {
    plans.rows.find((r) => r.id === 'm')!.active = false;
    const payments = new PaymentsService(
      {} as never,
      razorpay as never,
      {} as never,
      {} as never,
      {} as never,
      plans,
      {} as never,
      {} as never,
    );
    assert.equal((await payments.getPublicPricing()).monthly, null);
  });
});
