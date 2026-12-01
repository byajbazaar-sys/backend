export interface UpdatePlanPatch {
  name?: string;
  price?: number;
  listPrice?: number | null;
  currency?: string;
  interval?: string;
  intervalCount?: number;
  providerPlanId?: string;
  active?: boolean;
}
