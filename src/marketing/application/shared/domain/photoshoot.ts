import { PhotoshootPiece } from './photoshoot-piece';

/** One product photo → a set of AI ad photos. */
export interface Photoshoot {
  id: string;
  userId: string;
  title: string;
  inventoryItemId: string | null;
  sourceImageKey: string;
  /** Other photos of the same product (the item's other photos, the jeweller's uploads): help read the piece. */
  referenceImageKeys?: string[];
  /** What the piece is, used to describe it to the image model (keeps metal / design faithful). */
  piece: PhotoshootPiece;
  setting: string;
  model: string;
  outfit: string;
  aspect: string;
  /** 'exact' (cut-out product, new background) or 'ai' (full AI scene). */
  imageMode: string;
  status: string;
  error?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}
