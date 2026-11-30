import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Vendors & purchases — a separate area from inventory:
 * - vendors: a shop's suppliers / karigars / wholesalers.
 * - vendor_catalogue_entries (+ vendor_catalogue_rates history): what each vendor supplies, with photos and rates;
 *   optionally linked to a stock item (inventory_item_id, cleared if that item is deleted).
 * - purchases, purchase_lines: orders to vendors (rates copied at order time).
 * - purchase_receipts: deliveries, possibly partial; purchase_payments: payments, possibly partial.
 * Inventory tables are not changed.
 */
export class CreateVendorsAndPurchases1795200000000 implements MigrationInterface {
  name = 'CreateVendorsAndPurchases1795200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "vendors" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "shop_id" uuid NOT NULL,
        "name" varchar(200) NOT NULL,
        "contact_person" varchar(120),
        "phone" varchar(20),
        "alternate_phone" varchar(20),
        "email" varchar(200),
        "gstin" varchar(15),
        "pan" varchar(10),
        "address_line" varchar(300),
        "city" varchar(100),
        "state" varchar(100),
        "pincode" varchar(10),
        "tags" jsonb NOT NULL DEFAULT '[]',
        "notes" text,
        "upi_id" varchar(100),
        "bank_account_name" varchar(120),
        "bank_account_number" varchar(34),
        "bank_ifsc" varchar(11),
        "is_active" boolean NOT NULL DEFAULT true,
        "created_by" uuid,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_vendors" PRIMARY KEY ("id"),
        CONSTRAINT "FK_vendors_shop" FOREIGN KEY ("shop_id") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_vendors_shop_name" ON "vendors" ("shop_id", "name")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "vendor_catalogue_entries" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "shop_id" uuid NOT NULL,
        "vendor_id" uuid NOT NULL,
        "name" varchar(200) NOT NULL,
        "vendor_code" varchar(60),
        "description" text,
        "metal_type" varchar(30),
        "purity" varchar(30),
        "rate_basis" varchar(10) NOT NULL DEFAULT 'piece',
        "rate" numeric(14,2) NOT NULL DEFAULT 0,
        "making_charges" numeric(14,2) NOT NULL DEFAULT 0,
        "approx_weight_grams" numeric(12,3),
        "min_order_quantity" integer,
        "lead_time_days" integer,
        "inventory_item_id" uuid,
        "image_refs" jsonb NOT NULL DEFAULT '[]',
        "is_active" boolean NOT NULL DEFAULT true,
        "rate_updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_vendor_catalogue_entries" PRIMARY KEY ("id"),
        CONSTRAINT "FK_vendor_catalogue_entries_vendor" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_vendor_catalogue_entries_item" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("id") ON DELETE SET NULL
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_vendor_catalogue_entries_vendor" ON "vendor_catalogue_entries" ("vendor_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_vendor_catalogue_entries_shop" ON "vendor_catalogue_entries" ("shop_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_vendor_catalogue_entries_item" ON "vendor_catalogue_entries" ("inventory_item_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "vendor_catalogue_rates" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "shop_id" uuid NOT NULL,
        "entry_id" uuid NOT NULL,
        "rate_basis" varchar(10) NOT NULL,
        "rate" numeric(14,2) NOT NULL,
        "making_charges" numeric(14,2) NOT NULL DEFAULT 0,
        "note" varchar(200),
        "recorded_by" uuid,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_vendor_catalogue_rates" PRIMARY KEY ("id"),
        CONSTRAINT "FK_vendor_catalogue_rates_entry" FOREIGN KEY ("entry_id") REFERENCES "vendor_catalogue_entries"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_vendor_catalogue_rates_entry" ON "vendor_catalogue_rates" ("entry_id", "created_at")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "purchases" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "shop_id" uuid NOT NULL,
        "vendor_id" uuid NOT NULL,
        "purchase_number" varchar(32) NOT NULL,
        "status" varchar(20) NOT NULL DEFAULT 'ordered',
        "payment_status" varchar(10) NOT NULL DEFAULT 'unpaid',
        "order_date" date NOT NULL,
        "expected_date" date,
        "vendor_reference" varchar(100),
        "notes" text,
        "subtotal" numeric(14,2) NOT NULL DEFAULT 0,
        "discount_amount" numeric(14,2) NOT NULL DEFAULT 0,
        "tax_amount" numeric(14,2) NOT NULL DEFAULT 0,
        "other_charges" numeric(14,2) NOT NULL DEFAULT 0,
        "total_amount" numeric(14,2) NOT NULL DEFAULT 0,
        "paid_amount" numeric(14,2) NOT NULL DEFAULT 0,
        "total_quantity" integer NOT NULL DEFAULT 0,
        "received_quantity" integer NOT NULL DEFAULT 0,
        "cancelled_at" TIMESTAMPTZ,
        "cancel_reason" varchar(500),
        "created_by" uuid,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_purchases" PRIMARY KEY ("id"),
        CONSTRAINT "FK_purchases_shop" FOREIGN KEY ("shop_id") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_purchases_vendor" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_purchases_shop_number" ON "purchases" ("shop_id", "purchase_number")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_purchases_shop_order_date" ON "purchases" ("shop_id", "order_date")`,
    );
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_purchases_vendor" ON "purchases" ("vendor_id")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "purchase_lines" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "purchase_id" uuid NOT NULL,
        "shop_id" uuid NOT NULL,
        "position" integer NOT NULL,
        "catalogue_entry_id" uuid,
        "inventory_item_id" uuid,
        "description" varchar(200) NOT NULL,
        "vendor_code" varchar(60),
        "rate_basis" varchar(10) NOT NULL,
        "rate" numeric(14,2) NOT NULL,
        "quantity" integer NOT NULL,
        "weight_grams" numeric(12,3),
        "making_charges" numeric(14,2) NOT NULL DEFAULT 0,
        "amount" numeric(14,2) NOT NULL,
        "received_quantity" integer NOT NULL DEFAULT 0,
        CONSTRAINT "PK_purchase_lines" PRIMARY KEY ("id"),
        CONSTRAINT "FK_purchase_lines_purchase" FOREIGN KEY ("purchase_id") REFERENCES "purchases"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_purchase_lines_entry" FOREIGN KEY ("catalogue_entry_id") REFERENCES "vendor_catalogue_entries"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_purchase_lines_item" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("id") ON DELETE SET NULL,
        CONSTRAINT "CHK_purchase_lines_received" CHECK ("received_quantity" >= 0 AND "received_quantity" <= "quantity")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_purchase_lines_purchase" ON "purchase_lines" ("purchase_id", "position")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "purchase_receipts" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "purchase_id" uuid NOT NULL,
        "shop_id" uuid NOT NULL,
        "received_at" TIMESTAMPTZ NOT NULL,
        "note" varchar(500),
        "lines" jsonb NOT NULL DEFAULT '[]',
        "created_by" uuid,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_purchase_receipts" PRIMARY KEY ("id"),
        CONSTRAINT "FK_purchase_receipts_purchase" FOREIGN KEY ("purchase_id") REFERENCES "purchases"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_purchase_receipts_purchase" ON "purchase_receipts" ("purchase_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "purchase_payments" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "purchase_id" uuid NOT NULL,
        "vendor_id" uuid NOT NULL,
        "shop_id" uuid NOT NULL,
        "amount" numeric(14,2) NOT NULL,
        "paid_at" TIMESTAMPTZ NOT NULL,
        "method" varchar(20) NOT NULL,
        "reference" varchar(100),
        "note" varchar(500),
        "created_by" uuid,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_purchase_payments" PRIMARY KEY ("id"),
        CONSTRAINT "FK_purchase_payments_purchase" FOREIGN KEY ("purchase_id") REFERENCES "purchases"("id") ON DELETE CASCADE,
        CONSTRAINT "CHK_purchase_payments_amount" CHECK ("amount" > 0)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_purchase_payments_purchase" ON "purchase_payments" ("purchase_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_purchase_payments_shop_paid_at" ON "purchase_payments" ("shop_id", "paid_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "purchase_payments"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "purchase_receipts"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "purchase_lines"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "purchases"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "vendor_catalogue_rates"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "vendor_catalogue_entries"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "vendors"`);
  }
}
