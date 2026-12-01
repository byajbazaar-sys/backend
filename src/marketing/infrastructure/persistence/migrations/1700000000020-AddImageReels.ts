import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Photos + audio → Reels: the audio tracks jewellers upload (private, reused) and the Reels made from marketing photos
 * with them (one per photo, or a slideshow). Nothing existing changes.
 */
export class AddImageReels1700000000020 implements MigrationInterface {
  name = 'AddImageReels1700000000020';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "marketing_audio_tracks" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL,
        "name" varchar(255) NOT NULL,
        "key" varchar(500) NOT NULL,
        "format" varchar(10),
        "mime_type" varchar(40) NOT NULL,
        "bytes" integer,
        "duration_seconds" real,
        "status" varchar(20) NOT NULL,
        "rights_confirmed_at" timestamptz NOT NULL,
        "last_used_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_marketing_audio_tracks" PRIMARY KEY ("id")
      )`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_marketing_audio_tracks_user" ON "marketing_audio_tracks" ("user_id", "created_at")`,
    );
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "marketing_image_reels" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL,
        "batch_id" uuid NOT NULL,
        "mode" varchar(20) NOT NULL,
        "title" varchar(255) NOT NULL,
        "photos" jsonb NOT NULL,
        "audio_track_id" uuid,
        "audio_key" varchar(500) NOT NULL,
        "audio_name" varchar(255) NOT NULL,
        "audio_start_seconds" real NOT NULL DEFAULT 0,
        "seconds_per_photo" real NOT NULL,
        "duration_seconds" real NOT NULL,
        "video_key" varchar(500),
        "status" varchar(20) NOT NULL,
        "progress" smallint NOT NULL DEFAULT 0,
        "error" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_marketing_image_reels" PRIMARY KEY ("id")
      )`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_marketing_image_reels_user" ON "marketing_image_reels" ("user_id", "created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "marketing_image_reels"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "marketing_audio_tracks"`);
  }
}
