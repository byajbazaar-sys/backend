import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Reel motions chosen by the jeweller: on a campaign (every scene) or a scene (when its video is made again), and the
 * motions they saved. NULL = the default motion (nothing changes for existing campaigns).
 */
export class AddReelMotions1700000000018 implements MigrationInterface {
  name = 'AddReelMotions1700000000018';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "marketing_campaigns" ADD COLUMN IF NOT EXISTS "motion" jsonb`);
    await queryRunner.query(`ALTER TABLE "marketing_scenes" ADD COLUMN IF NOT EXISTS "motion" jsonb`);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "marketing_reel_motions" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL,
        "name" varchar(60) NOT NULL,
        "camera" varchar(30) NOT NULL,
        "strength" varchar(10) NOT NULL,
        "ambience" varchar(80),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_marketing_reel_motions" PRIMARY KEY ("id")
      )`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_marketing_reel_motions_user" ON "marketing_reel_motions" ("user_id", "created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "marketing_reel_motions"`);
    await queryRunner.query(`ALTER TABLE "marketing_scenes" DROP COLUMN IF EXISTS "motion"`);
    await queryRunner.query(`ALTER TABLE "marketing_campaigns" DROP COLUMN IF EXISTS "motion"`);
  }
}
