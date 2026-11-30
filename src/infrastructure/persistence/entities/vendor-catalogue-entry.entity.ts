import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** Something a vendor supplies, with its current rate; optionally linked to a stock item. */
@Entity('vendor_catalogue_entries')
@Index('IDX_vendor_catalogue_entries_vendor', ['vendorId'])
@Index('IDX_vendor_catalogue_entries_shop', ['shopId'])
@Index('IDX_vendor_catalogue_entries_item', ['inventoryItemId'])
export class VendorCatalogueEntryEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) shopId: string;
  @Column({ type: 'uuid' }) vendorId: string;
  @Column({ type: 'varchar', length: 200 }) name: string;
  @Column({ type: 'varchar', length: 60, nullable: true }) vendorCode: string | null;
  @Column({ type: 'text', nullable: true }) description: string | null;
  @Column({ type: 'varchar', length: 30, nullable: true }) metalType: string | null;
  @Column({ type: 'varchar', length: 30, nullable: true }) purity: string | null;
  @Column({ type: 'varchar', length: 10, default: 'piece' }) rateBasis: string;
  @Column({ type: 'numeric', precision: 14, scale: 2, default: 0 }) rate: string;
  @Column({ type: 'numeric', precision: 14, scale: 2, default: 0 }) makingCharges: string;
  @Column({ type: 'numeric', precision: 12, scale: 3, nullable: true }) approxWeightGrams: string | null;
  @Column({ type: 'int', nullable: true }) minOrderQuantity: number | null;
  @Column({ type: 'int', nullable: true }) leadTimeDays: number | null;
  @Column({ type: 'uuid', nullable: true }) inventoryItemId: string | null;
  @Column({ type: 'jsonb', default: () => "'[]'" }) imageRefs: string[];
  @Column({ type: 'boolean', default: true }) isActive: boolean;
  @Column({ type: 'timestamptz', default: () => 'now()' }) rateUpdatedAt: Date;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}
