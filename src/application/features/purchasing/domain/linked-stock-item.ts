/** The inventory item a catalogue entry is linked to, as the vendors area sees it (read-only). */
export interface LinkedStockItem {
  id: string;
  sku: string | null;
  itemName: string;
  stockQuantity: number;
  status: string | null;
}
