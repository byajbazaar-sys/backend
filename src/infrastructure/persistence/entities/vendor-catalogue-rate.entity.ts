import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Rate history of a vendor catalogue entry. */
@Entity('vendor_catalogue_rates')
@Index('IDX_vendor_catalogue_rates_entry', ['entryId', 'createdAt'])
export class VendorCatalogueRateEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) shopId: string;
  @Column({ type: 'uuid' }) entryId: string;
  @Column({ type: 'varchar', length: 10 }) rateBasis: string;
  @Column({ type: 'numeric', precision: 14, scale: 2 }) rate: string;
  @Column({ type: 'numeric', precision: 14, scale: 2, default: 0 }) makingCharges: string;
  @Column({ type: 'varchar', length: 200, nullable: true }) note: string | null;
  @Column({ type: 'uuid', nullable: true }) recordedBy: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
}
