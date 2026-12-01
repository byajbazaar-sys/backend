import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Music on any scheduled post: a Reel that already exists can get an uploaded track too (`video` mode), keeping its
 * own sound under the music when the jeweller wants. Nothing existing changes (the new column defaults to false).
 */
export class AddMusicToReels1700000000021 implements MigrationInterface {
  name = 'AddMusicToReels1700000000021';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "marketing_image_reels" ADD COLUMN IF NOT EXISTS "keep_original_audio" boolean NOT NULL DEFAULT false`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "marketing_image_reels" DROP COLUMN IF EXISTS "keep_original_audio"`);
  }
}
