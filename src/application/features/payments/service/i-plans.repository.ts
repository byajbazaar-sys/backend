import { Plan } from '../domain';
import { UpdatePlanPatch } from '../models';

export const PLANS_REPOSITORY = 'PLANS_REPOSITORY';

export interface IPlansRepository {
  findAll(): Promise<Plan[]>;
  findById(id: string): Promise<Plan>;
  findByProviderPlanId(providerPlanId: string): Promise<Plan>;
  findByNameAndPrice(name: string, price: number): Promise<Plan>;
  findActiveDefault(): Promise<Plan>;
  findActiveCheckoutPlans(): Promise<Plan[]>;
  /** Deactivates every other active plan of this interval, so one price shows everywhere. */
  deactivateOtherActive(interval: string, keepId: string): Promise<void>;
  insert(data: Plan): Promise<Plan>;
  update(id: string, data: UpdatePlanPatch): Promise<Plan>;
}
