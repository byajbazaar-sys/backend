import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Reference photos of a campaign's / photoshoot's product: the inventory item's other photos and the jeweller's
 * uploads (keys in the marketing bucket). Existing rows get none — they keep working from their one photo.
 */
export class AddProductReferenceImages1700000000019 implements MigrationInterface {
  name = 'AddProductReferenceImages1700000000019';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "marketing_campaigns" ADD COLUMN IF NOT EXISTS "reference_image_keys" jsonb NOT NULL DEFAULT '[]'`,
    );
    await queryRunner.query(
      `ALTER TABLE "marketing_photoshoots" ADD COLUMN IF NOT EXISTS "reference_image_keys" jsonb NOT NULL DEFAULT '[]'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "marketing_photoshoots" DROP COLUMN IF EXISTS "reference_image_keys"`);
    await queryRunner.query(`ALTER TABLE "marketing_campaigns" DROP COLUMN IF EXISTS "reference_image_keys"`);
  }
}
