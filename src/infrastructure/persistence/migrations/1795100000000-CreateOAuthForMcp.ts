import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OAuth 2.1 for the MCP server (ChatGPT plugin): people connect an app to one of their shops with chosen scopes.
 * - oauth_clients: registered apps (RFC 7591) and cached Client ID Metadata Documents (ChatGPT's client_id URL).
 * - oauth_grants: one connection = person + shop + app + scopes; revoking it ends every token of it.
 * - oauth_authorization_codes / oauth_tokens: one-time codes and access / refresh tokens — SHA-256 hashes only.
 */
export class CreateOAuthForMcp1795100000000 implements MigrationInterface {
  name = 'CreateOAuthForMcp1795100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "oauth_clients" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "client_id" varchar(512) NOT NULL,
        "kind" varchar(10) NOT NULL,
        "client_secret_hash" varchar(64),
        "token_endpoint_auth_method" varchar(30) NOT NULL DEFAULT 'none',
        "client_name" varchar(200),
        "client_uri" varchar(500),
        "logo_uri" varchar(500),
        "redirect_uris" jsonb NOT NULL DEFAULT '[]',
        "grant_types" jsonb NOT NULL DEFAULT '[]',
        "software_id" varchar(200),
        "software_version" varchar(100),
        "metadata_expires_at" TIMESTAMPTZ,
        "last_used_at" TIMESTAMPTZ,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_oauth_clients" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_oauth_clients_client_id" ON "oauth_clients" ("client_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "oauth_grants" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "oauth_client_id" uuid NOT NULL,
        "client_name" varchar(200),
        "actor_user_id" uuid NOT NULL,
        "shop_id" uuid NOT NULL,
        "scopes" jsonb NOT NULL DEFAULT '[]',
        "resource" varchar(500) NOT NULL,
        "activated_at" TIMESTAMPTZ,
        "last_used_at" TIMESTAMPTZ,
        "revoked_at" TIMESTAMPTZ,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_oauth_grants" PRIMARY KEY ("id"),
        CONSTRAINT "FK_oauth_grants_client" FOREIGN KEY ("oauth_client_id") REFERENCES "oauth_clients"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_oauth_grants_actor" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_oauth_grants_shop" FOREIGN KEY ("shop_id") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_oauth_grants_actor" ON "oauth_grants" ("actor_user_id")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_oauth_grants_shop" ON "oauth_grants" ("shop_id")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "oauth_authorization_codes" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "code_hash" varchar(64) NOT NULL,
        "grant_id" uuid NOT NULL,
        "redirect_uri" varchar(2000) NOT NULL,
        "code_challenge" varchar(128) NOT NULL,
        "expires_at" TIMESTAMPTZ NOT NULL,
        "consumed_at" TIMESTAMPTZ,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_oauth_authorization_codes" PRIMARY KEY ("id"),
        CONSTRAINT "FK_oauth_authorization_codes_grant" FOREIGN KEY ("grant_id") REFERENCES "oauth_grants"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_oauth_authorization_codes_hash" ON "oauth_authorization_codes" ("code_hash")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_oauth_authorization_codes_grant" ON "oauth_authorization_codes" ("grant_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "oauth_tokens" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "token_hash" varchar(64) NOT NULL,
        "kind" varchar(10) NOT NULL,
        "grant_id" uuid NOT NULL,
        "expires_at" TIMESTAMPTZ NOT NULL,
        "revoked_at" TIMESTAMPTZ,
        "rotated_at" TIMESTAMPTZ,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_oauth_tokens" PRIMARY KEY ("id"),
        CONSTRAINT "FK_oauth_tokens_grant" FOREIGN KEY ("grant_id") REFERENCES "oauth_grants"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_oauth_tokens_hash" ON "oauth_tokens" ("token_hash")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_oauth_tokens_grant" ON "oauth_tokens" ("grant_id")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "oauth_tokens"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "oauth_authorization_codes"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "oauth_grants"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "oauth_clients"`);
  }
}
