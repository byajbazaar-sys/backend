import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** A purchase from a vendor. Totals, received pieces and paid amount are kept here for lists and filters. */
@Entity('purchases')
@Index('UQ_purchases_shop_number', ['shopId', 'purchaseNumber'], { unique: true })
@Index('IDX_purchases_shop_order_date', ['shopId', 'orderDate'])
@Index('IDX_purchases_vendor', ['vendorId'])
export class PurchaseEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) shopId: string;
  @Column({ type: 'uuid' }) vendorId: string;
  @Column({ type: 'varchar', length: 32 }) purchaseNumber: string;
  @Column({ type: 'varchar', length: 20, default: 'ordered' }) status: string;
  @Column({ type: 'varchar', length: 10, default: 'unpaid' }) paymentStatus: string;
  @Column({ type: 'date' }) orderDate: string;
  @Column({ type: 'date', nullable: true }) expectedDate: string | null;
  @Column({ type: 'varchar', length: 100, nullable: true }) vendorReference: string | null;
  @Column({ type: 'text', nullable: true }) notes: string | null;
  @Column({ type: 'numeric', precision: 14, scale: 2, default: 0 }) subtotal: string;
  @Column({ type: 'numeric', precision: 14, scale: 2, default: 0 }) discountAmount: string;
  @Column({ type: 'numeric', precision: 14, scale: 2, default: 0 }) taxAmount: string;
  @Column({ type: 'numeric', precision: 14, scale: 2, default: 0 }) otherCharges: string;
  @Column({ type: 'numeric', precision: 14, scale: 2, default: 0 }) totalAmount: string;
  @Column({ type: 'numeric', precision: 14, scale: 2, default: 0 }) paidAmount: string;
  @Column({ type: 'int', default: 0 }) totalQuantity: number;
  @Column({ type: 'int', default: 0 }) receivedQuantity: number;
  @Column({ type: 'timestamptz', nullable: true }) cancelledAt: Date | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) cancelReason: string | null;
  @Column({ type: 'uuid', nullable: true }) createdBy: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}
