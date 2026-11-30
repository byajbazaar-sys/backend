import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** One-time authorization codes (hash only), bound to a grant, a redirect URI and a PKCE challenge. */
@Entity('oauth_authorization_codes')
@Index('UQ_oauth_authorization_codes_hash', ['codeHash'], { unique: true })
@Index('IDX_oauth_authorization_codes_grant', ['grantId'])
export class OAuthAuthorizationCodeEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'varchar', length: 64 }) codeHash: string;
  @Column({ type: 'uuid' }) grantId: string;
  @Column({ type: 'varchar', length: 2000 }) redirectUri: string;
  @Column({ type: 'varchar', length: 128 }) codeChallenge: string;
  @Column({ type: 'timestamptz' }) expiresAt: Date;
  @Column({ type: 'timestamptz', nullable: true }) consumedAt: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
}
