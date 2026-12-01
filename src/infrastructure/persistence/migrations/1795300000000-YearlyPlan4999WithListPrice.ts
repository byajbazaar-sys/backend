import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * - Plans get a `list_price`: the crossed-out "was" price shown next to the real price on the website and apps,
 *   so admins can change both from the admin Plans screen (monthly ₹1,499, yearly ₹15,999 as before).
 * - New yearly checkouts cost ₹4,999 again. The ₹5,999 plan is deactivated, not deleted: current yearly
 *   subscriptions are Razorpay subscriptions on their own Razorpay plan and keep renewing at ₹5,999.
 *   The newest ₹4,999 yearly row is reactivated (its provider id is unique), or a new one is added.
 */
export class YearlyPlan4999WithListPrice1795300000000 implements MigrationInterface {
  name = 'YearlyPlan4999WithListPrice1795300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "plans" ADD COLUMN IF NOT EXISTS "list_price" numeric(12,2)`);
    await queryRunner.query(`
      UPDATE "plans" SET "list_price" = 1499
      WHERE "list_price" IS NULL AND "interval" = 'monthly' AND "price" < 1499
    `);
    await queryRunner.query(`
      UPDATE "plans" SET "active" = false
      WHERE "active" = true AND "interval" = 'yearly' AND "interval_count" = 1 AND "price" != 4999
    `);
    await queryRunner.query(`
      UPDATE "plans" SET "active" = true
      WHERE "id" = (
        SELECT "id" FROM "plans"
        WHERE "interval" = 'yearly' AND "interval_count" = 1 AND "price" = 4999
        ORDER BY "active" DESC, "created_at" DESC
        LIMIT 1
      )
    `);
    await queryRunner.query(`
      INSERT INTO "plans" ("name", "price", "currency", "interval", "interval_count", "provider_plan_id", "active")
      SELECT 'Yearly', 4999, 'INR', 'yearly', 1, 'plan_byajbazaar_yearly_4999', true
      WHERE NOT EXISTS (
        SELECT 1 FROM "plans" WHERE "interval" = 'yearly' AND "interval_count" = 1 AND "price" = 4999
      )
    `);
    await queryRunner.query(`
      UPDATE "plans" SET "list_price" = 15999
      WHERE "list_price" IS NULL AND "interval" = 'yearly' AND "price" < 15999
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "plans" SET "active" = false
      WHERE "active" = true AND "interval" = 'yearly' AND "interval_count" = 1 AND "price" = 4999
    `);
    await queryRunner.query(`
      UPDATE "plans" SET "active" = true WHERE "provider_plan_id" = 'plan_byajbazaar_yearly_5999'
    `);
    await queryRunner.query(`ALTER TABLE "plans" DROP COLUMN IF EXISTS "list_price"`);
  }
}
