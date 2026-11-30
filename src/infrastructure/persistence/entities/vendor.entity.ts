import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** A shop's vendor (supplier / karigar / wholesaler). */
@Entity('vendors')
@Index('IDX_vendors_shop_name', ['shopId', 'name'])
export class VendorEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) shopId: string;
  @Column({ type: 'varchar', length: 200 }) name: string;
  @Column({ type: 'varchar', length: 120, nullable: true }) contactPerson: string | null;
  @Column({ type: 'varchar', length: 20, nullable: true }) phone: string | null;
  @Column({ type: 'varchar', length: 20, nullable: true }) alternatePhone: string | null;
  @Column({ type: 'varchar', length: 200, nullable: true }) email: string | null;
  @Column({ type: 'varchar', length: 15, nullable: true }) gstin: string | null;
  @Column({ type: 'varchar', length: 10, nullable: true }) pan: string | null;
  @Column({ type: 'varchar', length: 300, nullable: true }) addressLine: string | null;
  @Column({ type: 'varchar', length: 100, nullable: true }) city: string | null;
  @Column({ type: 'varchar', length: 100, nullable: true }) state: string | null;
  @Column({ type: 'varchar', length: 10, nullable: true }) pincode: string | null;
  @Column({ type: 'jsonb', default: () => "'[]'" }) tags: string[];
  @Column({ type: 'text', nullable: true }) notes: string | null;
  @Column({ type: 'varchar', length: 100, nullable: true }) upiId: string | null;
  @Column({ type: 'varchar', length: 120, nullable: true }) bankAccountName: string | null;
  @Column({ type: 'varchar', length: 34, nullable: true }) bankAccountNumber: string | null;
  @Column({ type: 'varchar', length: 11, nullable: true }) bankIfsc: string | null;
  @Column({ type: 'boolean', default: true }) isActive: boolean;
  @Column({ type: 'uuid', nullable: true }) createdBy: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}
