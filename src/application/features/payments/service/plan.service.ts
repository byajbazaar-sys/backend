import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';

import { Plan, RazorpayCreateMonthlyPlanData } from '../domain';
import { CreatePlanRequestModel, UpdatePlanRequestModel } from '../models';
import { IPlanService } from './i-plan.service';
import { IPlansRepository, PLANS_REPOSITORY } from './i-plans.repository';
import { IRazorpayService, RAZORPAY_SERVICE } from './i-razorpay.service';

type BillingPeriod = 'monthly' | 'yearly';

/**
 * Subscription plans. Exactly one plan per interval (monthly / yearly) is active: that is the price shown on the
 * website, the apps and at checkout. A Razorpay plan's amount can't change, so a new price becomes a new plan row
 * and the old row is switched off. Existing subscriptions are Razorpay subscriptions on their own Razorpay plan,
 * so they keep renewing at the price they signed up for.
 */
@Injectable()
export class PlanService implements IPlanService {
  constructor(
    @Inject(PLANS_REPOSITORY) private readonly plansRepo: IPlansRepository,
    @Inject(RAZORPAY_SERVICE) private readonly razorpay: IRazorpayService,
  ) {}

  async list(): Promise<Plan[]> {
    return this.plansRepo.findAll();
  }

  async create(body: CreatePlanRequestModel): Promise<Plan> {
    const currency = body.currency?.trim().toUpperCase() || 'INR';
    const interval = body.interval?.trim().toLowerCase() || 'monthly';
    const intervalCount = body.intervalCount ?? 1;

    if (interval !== 'monthly' && interval !== 'yearly') {
      throw new BadRequestException('Only monthly and yearly plans with interval count 1 are supported');
    }
    if (intervalCount !== 1) {
      throw new BadRequestException('Only plans with interval count 1 are supported');
    }
    assertListPrice(body.listPrice, body.price);
    const active = body.active ?? true;

    const existingByName = await this.plansRepo.findByNameAndPrice(body.name.trim(), body.price);
    if (existingByName) {
      return this.reuse(existingByName, { listPrice: body.listPrice, active });
    }

    if (body.providerPlanId?.trim()) {
      const existingByProvider = await this.plansRepo.findByProviderPlanId(body.providerPlanId.trim());
      if (existingByProvider) {
        return this.reuse(existingByProvider, { listPrice: body.listPrice, active });
      }
    }

    const amountPaise = Math.round(body.price * 100);
    const rzpPlan = body.providerPlanId?.trim()
      ? await this.razorpay.createMonthlyPlan(
          plainToInstance(RazorpayCreateMonthlyPlanData, {
            name: body.name.trim(),
            amountPaise,
            currency,
            existingPlanId: body.providerPlanId.trim(),
          }),
        )
      : await this.razorpay.ensureBillingPlan(amountPaise, interval as BillingPeriod, currency);

    const duplicate = await this.plansRepo.findByProviderPlanId(rzpPlan.id);
    if (duplicate) {
      return this.reuse(duplicate, { listPrice: body.listPrice, active });
    }

    const created = await this.plansRepo.insert({
      name: body.name.trim(),
      price: body.price,
      listPrice: body.listPrice ?? null,
      currency,
      interval,
      intervalCount,
      providerPlanId: rzpPlan.id,
      active,
    });
    return this.keepOnlyActive(created);
  }

  async update(id: string, body: UpdatePlanRequestModel): Promise<Plan> {
    const existing = await this.plansRepo.findById(id);
    if (!existing) {
      throw new NotFoundException('Plan not found');
    }

    if (body.price !== undefined && body.price !== Number(existing.price)) {
      return this.changePrice(existing, body);
    }

    if (body.listPrice !== undefined) {
      assertListPrice(body.listPrice, Number(existing.price));
    }
    const updated = await this.plansRepo.update(id, {
      name: body.name?.trim(),
      currency: body.currency?.trim().toUpperCase(),
      listPrice: body.listPrice,
      active: body.active,
    });
    return this.keepOnlyActive(updated);
  }

  /**
   * New price for new checkouts: the plan row for that amount (found or created in Razorpay) becomes the active plan
   * of the interval, and this one is switched off. Name, currency and list price carry over unless given.
   */
  private async changePrice(existing: Plan, body: UpdatePlanRequestModel): Promise<Plan> {
    const interval = existing.interval?.trim().toLowerCase();
    if ((interval !== 'monthly' && interval !== 'yearly') || (existing.intervalCount ?? 1) !== 1) {
      throw new BadRequestException('Only monthly and yearly plans can be repriced');
    }
    const price = body.price;
    const listPrice = body.listPrice !== undefined ? body.listPrice : (existing.listPrice ?? null);
    assertListPrice(listPrice, price);
    const name = body.name?.trim() || existing.name;
    const currency = body.currency?.trim().toUpperCase() || existing.currency || 'INR';
    const active = body.active ?? existing.active;

    const rzpPlan = await this.razorpay.ensureBillingPlan(Math.round(price * 100), interval as BillingPeriod, currency);
    const known = await this.plansRepo.findByProviderPlanId(rzpPlan.id);
    const next = known
      ? await this.plansRepo.update(known.id, { name, price, listPrice, currency, active })
      : await this.plansRepo.insert({
          name,
          price,
          listPrice,
          currency,
          interval,
          intervalCount: 1,
          providerPlanId: rzpPlan.id,
          active,
        });
    if (existing.active && next.id !== existing.id) {
      await this.plansRepo.update(existing.id, { active: false });
    }
    return this.keepOnlyActive(next);
  }

  private async reuse(plan: Plan, changes: { listPrice?: number | null; active: boolean }): Promise<Plan> {
    const updated = await this.plansRepo.update(plan.id, {
      ...(changes.listPrice !== undefined ? { listPrice: changes.listPrice } : {}),
      active: changes.active,
    });
    return this.keepOnlyActive(updated);
  }

  private async keepOnlyActive(plan: Plan): Promise<Plan> {
    if (plan.active && plan.id) {
      await this.plansRepo.deactivateOtherActive(plan.interval as BillingPeriod, plan.id);
    }
    return plan;
  }
}

function assertListPrice(listPrice: number | null | undefined, price: number): void {
  if (listPrice !== null && listPrice !== undefined && listPrice <= price) {
    throw new BadRequestException('The crossed-out list price must be higher than the plan price');
  }
}
