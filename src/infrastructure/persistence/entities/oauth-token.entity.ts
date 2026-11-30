import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Access and refresh tokens of the MCP server (SHA-256 hash only). */
@Entity('oauth_tokens')
@Index('UQ_oauth_tokens_hash', ['tokenHash'], { unique: true })
@Index('IDX_oauth_tokens_grant', ['grantId'])
export class OAuthTokenEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'varchar', length: 64 }) tokenHash: string;
  @Column({ type: 'varchar', length: 10 }) kind: string;
  @Column({ type: 'uuid' }) grantId: string;
  @Column({ type: 'timestamptz' }) expiresAt: Date;
  @Column({ type: 'timestamptz', nullable: true }) revokedAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) rotatedAt: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
}
