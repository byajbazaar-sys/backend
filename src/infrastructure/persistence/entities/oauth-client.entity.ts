import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** Apps that may ask people for access (OAuth clients of the MCP server): registered, or CIMD documents (cached). */
@Entity('oauth_clients')
@Index('UQ_oauth_clients_client_id', ['clientId'], { unique: true })
export class OAuthClientEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'varchar', length: 512 }) clientId: string;
  @Column({ type: 'varchar', length: 10 }) kind: string;
  @Column({ type: 'varchar', length: 64, nullable: true }) clientSecretHash: string | null;
  @Column({ type: 'varchar', length: 30 }) tokenEndpointAuthMethod: string;
  @Column({ type: 'varchar', length: 200, nullable: true }) clientName: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) clientUri: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) logoUri: string | null;
  @Column({ type: 'jsonb' }) redirectUris: string[];
  @Column({ type: 'jsonb' }) grantTypes: string[];
  @Column({ type: 'varchar', length: 200, nullable: true }) softwareId: string | null;
  @Column({ type: 'varchar', length: 100, nullable: true }) softwareVersion: string | null;
  @Column({ type: 'timestamptz', nullable: true }) metadataExpiresAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) lastUsedAt: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}
