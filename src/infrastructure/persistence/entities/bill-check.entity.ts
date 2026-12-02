import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity('bill_checks')
@Index('IDX_bill_checks_shop_created', ['shopId', 'createdAt'])
@Index('IDX_bill_checks_shop_vendor_status', ['shopId', 'vendorId', 'status'])
export class BillCheckEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) shopId: string;
  @Column({ type: 'uuid' }) vendorId: string;
  @Column({ type: 'varchar', length: 200 }) vendorName: string;
  @Column({ type: 'uuid', nullable: true }) purchaseId: string | null;
  @Column({ type: 'varchar', length: 32, nullable: true }) purchaseNumber: string | null;
  @Column({ type: 'varchar', length: 20, default: 'uploaded' }) status: string;
  @Column({ type: 'text', nullable: true }) failureReason: string | null;
  @Column({ type: 'int', default: 1 }) revision: number;
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" }) documents: Record<string, unknown>[];
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" }) extractions: Record<string, unknown>[];
  @Column({ type: 'jsonb', nullable: true }) review: Record<string, unknown> | null;
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" }) history: Record<string, unknown>[];
  @Column({ type: 'uuid', nullable: true }) createdBy: string | null;
  @Column({ type: 'varchar', length: 200, nullable: true }) createdByName: string | null;
  @Column({ type: 'varchar', length: 200, nullable: true }) verifiedByName: string | null;
  @Column({ type: 'timestamptz', nullable: true }) verifiedAt: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}
