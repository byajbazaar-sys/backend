import { BadRequestException, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

import { MarketingCatalogItem } from '../domain';
import { IMarketingCatalog, IMarketingFileStorage } from '../ports';

/**
 * One product's photos, for a campaign or a photoshoot. A product is one inventory item (its first photo is the main
 * one, every other stored photo of it a reference) or one uploaded photo — plus optional reference photos the jeweller
 * adds. Products are never mixed: several products are several campaigns / photoshoots, each with its own photos.
 *
 * The main photo is what the image notebook cuts the real piece out of (exactly as before); references are other
 * views of the same piece, which help the analyst read its metal and colours.
 */

/** Main photo + references, per product. */
export const MAX_PRODUCT_PHOTOS = 6;
/** Reference photos one request may upload per product. */
export const MAX_REFERENCE_UPLOADS = 4;
/** Products one batch request may hold (each becomes its own campaign / photoshoot). */
export const MAX_BATCH_PRODUCTS = 10;
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const UPLOAD_TYPES: Record<string, ProductPhoto['ext']> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
/** Smaller is not a product photo (an icon, a broken thumbnail). */
const MIN_SIDE = 64;

export interface ProductPhotoUpload {
  base64: string;
  mimeType: string;
}

export interface ProductPhotosInput {
  /** The inventory item: all its stored photos. */
  inventoryItemId?: string;
  /** Or an uploaded photo (the main one) when there is no inventory item. */
  image?: ProductPhotoUpload;
  /** Optional extra photos of the same product. */
  references?: ProductPhotoUpload[];
  title?: string;
}

export interface ProductPhoto {
  data: Buffer;
  ext: 'jpg' | 'png' | 'webp';
  from: 'inventory' | 'upload';
}

export interface ResolvedProduct {
  item: MarketingCatalogItem | null;
  title: string;
  main: ProductPhoto;
  references: ProductPhoto[];
  /** Stored photos of the item that could not be used (unreadable, not an image) — left out. */
  skipped: number;
}

/** The real type of an image, or why it is not one we can use. */
export async function checkImage(data: Buffer): Promise<{ ext: ProductPhoto['ext'] } | { problem: string }> {
  try {
    const meta = await sharp(data, { failOn: 'error' }).metadata();
    const ext = meta.format === 'jpeg' ? 'jpg' : meta.format;
    if (ext !== 'jpg' && ext !== 'png' && ext !== 'webp') return { problem: 'is not a JPG, PNG or WEBP photo' };
    if (!meta.width || !meta.height || Math.min(meta.width, meta.height) < MIN_SIDE) {
      return { problem: `is too small (at least ${MIN_SIDE} px on each side)` };
    }
    return { ext };
  } catch {
    return { problem: 'is not a readable photo' };
  }
}

/** An uploaded photo, checked (type, size, really an image), or a 400 that names it. */
async function readUpload(upload: ProductPhotoUpload, label: string): Promise<ProductPhoto> {
  if (!UPLOAD_TYPES[upload?.mimeType]) throw new BadRequestException(`${label}: upload a JPG, PNG or WEBP photo.`);
  const data = Buffer.from(String(upload.base64 ?? '').replace(/^data:[^;]+;base64,/, ''), 'base64');
  if (!data.length || data.length > MAX_PHOTO_BYTES) throw new BadRequestException(`${label} must be under 8 MB.`);
  const checked = await checkImage(data);
  if ('problem' in checked) throw new BadRequestException(`${label} ${checked.problem}.`);
  return { data, ext: checked.ext, from: 'upload' };
}

const digest = (data: Buffer): string => createHash('sha1').update(data).digest('hex');

/**
 * One product's photos, checked — nothing is created for a bad input. An inventory item's first photo must load
 * (as before); its other photos are used when they are real images and left out otherwise. Uploaded references must
 * all be real images (each is named in the error). At most MAX_PRODUCT_PHOTOS, the jeweller's uploads first.
 */
export async function resolveProductPhotos(
  catalog: IMarketingCatalog,
  userId: string,
  input: ProductPhotosInput,
): Promise<ResolvedProduct> {
  if (!input.inventoryItemId && !input.image?.base64) {
    throw new BadRequestException('Choose an inventory item or upload a photo.');
  }
  const uploads = input.references ?? [];
  if (uploads.length > MAX_REFERENCE_UPLOADS) {
    throw new BadRequestException(`Add up to ${MAX_REFERENCE_UPLOADS} reference photos per product.`);
  }
  let item: MarketingCatalogItem | null = null;
  let main: ProductPhoto;
  let title: string;
  const fromItem: ProductPhoto[] = [];
  let skipped = 0;
  if (input.inventoryItemId) {
    item = await catalog.findItem(userId, input.inventoryItemId);
    if (!item) throw new NotFoundException('Inventory item not found');
    const keys = item.imageKeys?.length ? item.imageKeys : item.imageKey ? [item.imageKey] : [];
    if (!keys.length) throw new BadRequestException('This item has no photo yet. Add one or upload a photo instead.');
    const data: Buffer | null = await catalog.readImage(keys[0]).catch((): null => null);
    if (!data?.length) {
      throw new BadRequestException("This item's photo could not be loaded. Re-upload it or upload a photo instead.");
    }
    // As before, the main photo is used whatever its type (the storage corrects the extension).
    const checked = await checkImage(data);
    main = { data, ext: 'ext' in checked ? checked.ext : 'png', from: 'inventory' };
    for (const key of keys.slice(1, MAX_PRODUCT_PHOTOS)) {
      const extra: Buffer | null = await catalog.readImage(key).catch((): null => null);
      const ok = extra?.length ? await checkImage(extra) : null;
      if (extra?.length && ok && 'ext' in ok) fromItem.push({ data: extra, ext: ok.ext, from: 'inventory' });
      else skipped++;
    }
    title = input.title?.trim() || item.itemName;
  } else {
    main = await readUpload(input.image, 'The photo');
    title = input.title?.trim() || 'Jewellery';
  }
  const added = await Promise.all(uploads.map((upload, i) => readUpload(upload, `Reference photo ${i + 1}`)));

  // The same photo twice (an upload of a photo the item already has) is kept once.
  const seen = new Set([digest(main.data)]);
  const unique = (photos: ProductPhoto[]) =>
    photos.filter((p) => {
      const key = digest(p.data);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const mine = unique(added);
  const room = MAX_PRODUCT_PHOTOS - 1;
  const references = [...unique(fromItem).slice(0, Math.max(0, room - mine.length)), ...mine].slice(0, room);
  return { item, title, main, references, skipped };
}

/**
 * Several products, each checked before anything is created (one bad photo fails the whole request, so a jeweller
 * never ends up with half a batch). The same inventory item twice is refused.
 */
export async function resolveProductBatch(
  catalog: IMarketingCatalog,
  userId: string,
  products: ProductPhotosInput[],
): Promise<ResolvedProduct[]> {
  if (!products.length) throw new BadRequestException('Choose at least one product.');
  if (products.length > MAX_BATCH_PRODUCTS) {
    throw new BadRequestException(`Choose up to ${MAX_BATCH_PRODUCTS} products at a time.`);
  }
  const ids = products.map((p) => p.inventoryItemId).filter(Boolean);
  if (new Set(ids).size !== ids.length) throw new BadRequestException('Each inventory item can be chosen once.');
  const resolved: ResolvedProduct[] = [];
  for (const [i, product] of products.entries()) {
    try {
      resolved.push(await resolveProductPhotos(catalog, userId, product));
    } catch (err) {
      if (err instanceof BadRequestException || err instanceof NotFoundException) {
        const message = (err.getResponse() as { message?: string }).message ?? err.message;
        const Kind = err instanceof NotFoundException ? NotFoundException : BadRequestException;
        throw new Kind(`Product ${i + 1}: ${message}`);
      }
      throw err;
    }
  }
  return resolved;
}

/** Stores the references next to the main photo; returns their keys (in order). All or none: on a failure the ones
 * already stored are removed. */
export async function storeReferences(
  storage: IMarketingFileStorage,
  keyFor: (n: number, ext: string) => string,
  references: ProductPhoto[],
): Promise<string[]> {
  const keys: string[] = [];
  try {
    for (const [n, photo] of references.entries()) {
      const type = `image/${photo.ext === 'jpg' ? 'jpeg' : photo.ext}`;
      keys.push(await storage.writeAsync(keyFor(n + 1, photo.ext), photo.data, type));
    }
    return keys;
  } catch (err) {
    await Promise.all(keys.map((key) => storage.removeAsync(key).catch(() => false)));
    throw err;
  }
}
