import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** One delivery against a purchase; `lines` holds what came per purchase line. */
@Entity('purchase_receipts')
@Index('IDX_purchase_receipts_purchase', ['purchaseId'])
export class PurchaseReceiptEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) purchaseId: string;
  @Column({ type: 'uuid' }) shopId: string;
  @Column({ type: 'timestamptz' }) receivedAt: Date;
  @Column({ type: 'varchar', length: 500, nullable: true }) note: string | null;
  @Column({ type: 'jsonb', default: () => "'[]'" }) lines: {
    purchaseLineId: string;
    quantity: number;
    inventoryItemId: string | null;
    stockApplied: boolean;
  }[];
  @Column({ type: 'uuid', nullable: true }) createdBy: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
}
