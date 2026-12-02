import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateBillChecks1795400000000 implements MigrationInterface {
  name = 'CreateBillChecks1795400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "bill_checks" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "shop_id" uuid NOT NULL,
        "vendor_id" uuid NOT NULL,
        "vendor_name" varchar(200) NOT NULL,
        "purchase_id" uuid,
        "purchase_number" varchar(32),
        "status" varchar(20) NOT NULL DEFAULT 'uploaded',
        "failure_reason" text,
        "revision" integer NOT NULL DEFAULT 1,
        "documents" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "extractions" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "review" jsonb,
        "history" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "created_by" uuid,
        "created_by_name" varchar(200),
        "verified_by_name" varchar(200),
        "verified_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_bill_checks" PRIMARY KEY ("id"),
        CONSTRAINT "FK_bill_checks_shop" FOREIGN KEY ("shop_id") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_bill_checks_vendor" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_bill_checks_purchase" FOREIGN KEY ("purchase_id") REFERENCES "purchases"("id") ON DELETE SET NULL
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_bill_checks_shop_created" ON "bill_checks" ("shop_id", "created_at" DESC)`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_bill_checks_shop_vendor_status" ON "bill_checks" ("shop_id", "vendor_id", "status")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "bill_checks"`);
  }
}
