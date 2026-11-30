import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** A purchase line; description, code and rate are copied from the catalogue when the purchase is made. */
@Entity('purchase_lines')
@Index('IDX_purchase_lines_purchase', ['purchaseId', 'position'])
export class PurchaseLineEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) purchaseId: string;
  @Column({ type: 'uuid' }) shopId: string;
  @Column({ type: 'int' }) position: number;
  @Column({ type: 'uuid', nullable: true }) catalogueEntryId: string | null;
  @Column({ type: 'uuid', nullable: true }) inventoryItemId: string | null;
  @Column({ type: 'varchar', length: 200 }) description: string;
  @Column({ type: 'varchar', length: 60, nullable: true }) vendorCode: string | null;
  @Column({ type: 'varchar', length: 10 }) rateBasis: string;
  @Column({ type: 'numeric', precision: 14, scale: 2 }) rate: string;
  @Column({ type: 'int' }) quantity: number;
  @Column({ type: 'numeric', precision: 12, scale: 3, nullable: true }) weightGrams: string | null;
  @Column({ type: 'numeric', precision: 14, scale: 2, default: 0 }) makingCharges: string;
  @Column({ type: 'numeric', precision: 14, scale: 2 }) amount: string;
  @Column({ type: 'int', default: 0 }) receivedQuantity: number;
}
