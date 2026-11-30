import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** A payment to a vendor against a purchase. */
@Entity('purchase_payments')
@Index('IDX_purchase_payments_purchase', ['purchaseId'])
@Index('IDX_purchase_payments_shop_paid_at', ['shopId', 'paidAt'])
export class PurchasePaymentEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) purchaseId: string;
  @Column({ type: 'uuid' }) vendorId: string;
  @Column({ type: 'uuid' }) shopId: string;
  @Column({ type: 'numeric', precision: 14, scale: 2 }) amount: string;
  @Column({ type: 'timestamptz' }) paidAt: Date;
  @Column({ type: 'varchar', length: 20 }) method: string;
  @Column({ type: 'varchar', length: 100, nullable: true }) reference: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) note: string | null;
  @Column({ type: 'uuid', nullable: true }) createdBy: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
}
