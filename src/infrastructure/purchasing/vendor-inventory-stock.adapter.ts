import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { CACHE_NAMESPACE, CACHE_SERVICE, ICacheService, IVendorStockPort, LinkedStockItem } from '../../application';
import { TransactionalContext } from '../persistence/transactional-context';

interface StockRow {
  id: string;
  sku: string | null;
  item_name: string | null;
  stock_quantity: number | null;
  status: string | null;
}

/**
 * The vendors area's narrow bridge to inventory: reads a few fields of stock items and adds received pieces. It
 * does not go through the inventory services, so nothing in inventory changes for it.
 */
@Injectable()
export class VendorInventoryStockAdapter implements IVendorStockPort {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(CACHE_SERVICE) private readonly cache: ICacheService,
  ) {}

  async findItems(shopId: string, ids: string[]): Promise<LinkedStockItem[]> {
    if (!ids.length) return [];
    const rows: StockRow[] = await (TransactionalContext.getManager() ?? this.dataSource.manager).query(
      `SELECT id, sku, item_name, stock_quantity, status FROM inventory_items WHERE created_by = $1 AND id = ANY($2::uuid[])`,
      [shopId, ids],
    );
    return rows.map((r) => ({
      id: r.id,
      sku: r.sku,
      itemName: r.item_name ?? '',
      stockQuantity: Number(r.stock_quantity ?? 0) || 0,
      status: r.status,
    }));
  }

  async addStock(shopId: string, itemId: string, quantity: number): Promise<boolean> {
    if (quantity <= 0) return false;
    const manager = TransactionalContext.getManager() ?? this.dataSource.manager;
    // A sold-out item is back in stock; reserved / damaged / in-repair items keep their status.
    const rows: unknown[] = await manager.query(
      `UPDATE inventory_items
         SET stock_quantity = COALESCE(stock_quantity, 0) + $3,
             status = CASE WHEN status = 'SOLD' THEN 'AVAILABLE' ELSE status END,
             updated_at = now()
       WHERE id = $2 AND created_by = $1
       RETURNING id`,
      [shopId, itemId, quantity],
    );
    const updated = (Array.isArray(rows[0]) ? (rows[0] as unknown[]) : rows).length > 0;
    if (updated) {
      await TransactionalContext.afterCommit(() => this.cache.bumpUserCache(CACHE_NAMESPACE.INVENTORY_REPORTS, shopId));
    }
    return updated;
  }
}
