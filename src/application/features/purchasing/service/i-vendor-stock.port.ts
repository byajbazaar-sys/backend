import { LinkedStockItem } from '../domain';

export const VENDOR_STOCK_PORT = 'VENDOR_STOCK_PORT';

/**
 * The only way the vendors & purchases area touches inventory: look up the stock items catalogue entries are linked
 * to, and add received pieces to them. Nothing else in inventory is read or changed.
 */
export interface IVendorStockPort {
  findItems(shopId: string, ids: string[]): Promise<LinkedStockItem[]>;
  /**
   * Adds `quantity` pieces to a stock item of the shop (a sold-out item becomes available again). Joins the caller's
   * transaction. False when the item no longer exists.
   */
  addStock(shopId: string, itemId: string, quantity: number): Promise<boolean>;
}
