import { Expose } from 'class-transformer';

export class Plan {
  @Expose()
  id?: string;

  @Expose()
  name!: string;

  @Expose()
  price!: number;

  /** Crossed-out "was" price shown next to the real price; null hides it. */
  @Expose()
  listPrice?: number | null;

  @Expose()
  currency!: string;

  @Expose()
  interval!: string;

  @Expose()
  intervalCount!: number;

  @Expose()
  providerPlanId!: string;

  @Expose()
  active!: boolean;

  @Expose()
  createdAt?: Date;

  @Expose()
  updatedAt?: Date;
}
