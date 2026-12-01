export interface CreateCampaignInput {
  inventoryItemId?: string;
  image?: { base64: string; mimeType: string };
  /** Optional extra photos of the same product (the inventory item's own photos are added automatically). */
  references?: { base64: string; mimeType: string }[];
  title?: string;
  style?: string;
  quality?: string;
  /** exact = keep the real product, new background (default); ai = full AI scene. */
  imageMode?: string;
  /** detailed (default) = slower, most faithful video; fast = quicker video render. */
  videoEngine?: string;
  /** The camera move for every scene (absent = the default: the AI's safe move per scene). */
  motion?: unknown;
}
