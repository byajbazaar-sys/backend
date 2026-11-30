import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** One connection: a person allowed an app to work in one shop with some scopes. */
@Entity('oauth_grants')
@Index('IDX_oauth_grants_actor', ['actorUserId'])
@Index('IDX_oauth_grants_shop', ['shopId'])
export class OAuthGrantEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) oauthClientId: string;
  @Column({ type: 'varchar', length: 200, nullable: true }) clientName: string | null;
  @Column({ type: 'uuid' }) actorUserId: string;
  @Column({ type: 'uuid' }) shopId: string;
  @Column({ type: 'jsonb' }) scopes: string[];
  @Column({ type: 'varchar', length: 500 }) resource: string;
  @Column({ type: 'timestamptz', nullable: true }) activatedAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) lastUsedAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) revokedAt: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
}
