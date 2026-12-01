/**
 * Several photos per product, products kept apart: an inventory item brings all its photos (the first stays the main
 * one), the jeweller may add reference photos to that product, and several products make several campaigns /
 * photoshoots — never one with mixed photos. Requests with one photo work exactly as before.
 */
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import sharp from 'sharp';

import {
  CreateCampaignBatchRequestModel,
  CreateCampaignRequestModel,
} from '../../src/marketing/application/features/campaigns/models';
import { MarketingCampaignsService } from '../../src/marketing/application/features/campaigns/service/marketing-campaigns.service';
import { MarketingRenderService } from '../../src/marketing/application/features/kaggle/service/marketing-render.service';
import { buildImageWorkerNotebook } from '../../src/marketing/application/features/kaggle/utils/image-worker.notebook';
import { CreatePhotoshootBatchRequestModel } from '../../src/marketing/application/features/photoshoots/models';
import { MarketingPhotoshootService } from '../../src/marketing/application/features/photoshoots/service/marketing-photoshoot.service';
import {
  MarketingCatalogItem,
  MAX_PRODUCT_PHOTOS,
  resolveProductBatch,
  resolveProductPhotos,
} from '../../src/marketing/application/shared';

/** A real photo (solid colour, so each one is different). */
const photo = (shade: number, format: 'png' | 'jpeg' | 'webp' = 'png', size = 200): Promise<Buffer> =>
  sharp({ create: { width: size, height: size, channels: 3, background: { r: shade, g: 120, b: 255 - shade } } })
    .toFormat(format)
    .toBuffer();
const upload = async (data: Buffer | Promise<Buffer>, mimeType = 'image/png') => ({
  base64: (await data).toString('base64'),
  mimeType,
});

function catalogWith(items: Record<string, { keys: string[]; legacyOnly?: boolean }>, files: Record<string, Buffer>) {
  const reads: string[] = [];
  return {
    reads,
    catalog: {
      findItem: async (_userId: string, id: string): Promise<MarketingCatalogItem | null> => {
        const item = items[id];
        if (!item) return null;
        return {
          id,
          itemName: `Item ${id}`,
          metalType: 'gold',
          imageKey: item.keys[0],
          ...(item.legacyOnly ? {} : { imageKeys: item.keys }),
        };
      },
      readImage: async (key: string) => {
        reads.push(key);
        if (!(key in files)) throw new Error('not found');
        return files[key];
      },
    } as never,
  };
}

describe('one product: its photos', () => {
  it('an inventory item brings all its photos: the first is the main one, the others are references, in order', async () => {
    const files = { a1: await photo(10), a2: await photo(20, 'jpeg'), a3: await photo(30, 'webp') };
    const { catalog } = catalogWith({ A: { keys: ['a1', 'a2', 'a3'] } }, files);
    const product = await resolveProductPhotos(catalog, 'u1', { inventoryItemId: 'A' });
    assert.equal(product.item?.id, 'A');
    assert.equal(product.title, 'Item A');
    assert.deepEqual(product.main.data, files.a1);
    assert.deepEqual(
      product.references.map((r) => [r.ext, r.from]),
      [
        ['jpg', 'inventory'],
        ['webp', 'inventory'],
      ],
    );
  });

  it('the jeweller’s uploaded references join that product; the same photo twice is kept once', async () => {
    const files = { a1: await photo(10), a2: await photo(20) };
    const { catalog } = catalogWith({ A: { keys: ['a1', 'a2'] } }, files);
    const product = await resolveProductPhotos(catalog, 'u1', {
      inventoryItemId: 'A',
      references: [await upload(photo(90)), await upload(files.a2)], // the second is the item's own photo again
    });
    // The item's two photos + one new upload; the re-uploaded copy of a2 is not a fourth photo.
    assert.equal(product.references.length, 2);
    const all = [product.main, ...product.references].map((p) => p.data.toString('base64'));
    assert.equal(new Set(all).size, all.length, 'every photo once');
    assert.ok(product.references.some((r) => r.data.equals(files.a2)));
  });

  it(`at most ${MAX_PRODUCT_PHOTOS} photos; the jeweller's uploads are always kept`, async () => {
    const keys = Array.from({ length: 9 }, (_, i) => `a${i}`);
    const files = Object.fromEntries(await Promise.all(keys.map(async (k, i) => [k, await photo(i * 20)] as const)));
    const { catalog, reads } = catalogWith({ A: { keys } }, files);
    const product = await resolveProductPhotos(catalog, 'u1', {
      inventoryItemId: 'A',
      references: [await upload(photo(201)), await upload(photo(202))],
    });
    assert.equal(1 + product.references.length, MAX_PRODUCT_PHOTOS);
    assert.deepEqual(
      product.references.slice(-2).map((r) => r.from),
      ['upload', 'upload'],
    );
    assert.ok(reads.length <= MAX_PRODUCT_PHOTOS, 'does not download photos it cannot use');
  });

  it('an item photo that is broken or missing is left out (the jeweller did not pick it); the main one must load', async () => {
    const files = { a1: await photo(10), a2: Buffer.from('not an image'), a4: await photo(40, 'png', 20) };
    const { catalog } = catalogWith({ A: { keys: ['a1', 'a2', 'a3-missing', 'a4'] } }, files);
    const product = await resolveProductPhotos(catalog, 'u1', { inventoryItemId: 'A' });
    assert.equal(product.references.length, 0);
    assert.equal(product.skipped, 3, 'garbage, missing and a 20 px thumbnail');

    const broken = catalogWith({ B: { keys: ['gone'] } }, {});
    await assert.rejects(resolveProductPhotos(broken.catalog, 'u1', { inventoryItemId: 'B' }), /could not be loaded/);
    const none = catalogWith({ C: { keys: [] } }, {});
    await assert.rejects(resolveProductPhotos(none.catalog, 'u1', { inventoryItemId: 'C' }), /has no photo yet/);
    await assert.rejects(resolveProductPhotos(none.catalog, 'u1', { inventoryItemId: 'nope' }), /not found/);
  });

  it('an uploaded reference that is not a real photo is refused, and named', async () => {
    const files = { a1: await photo(10) };
    const { catalog } = catalogWith({ A: { keys: ['a1'] } }, files);
    const refs = (bad: { base64: string; mimeType: string }) => [upload(photo(80)), Promise.resolve(bad)];
    const check = async (bad: { base64: string; mimeType: string }, message: RegExp) =>
      assert.rejects(
        resolveProductPhotos(catalog, 'u1', { inventoryItemId: 'A', references: await Promise.all(refs(bad)) }),
        message,
      );
    await check(
      { base64: Buffer.from('<svg/>').toString('base64'), mimeType: 'image/svg+xml' },
      /Reference photo 2: upload a JPG/,
    );
    await check(
      { base64: Buffer.from('definitely not a png').toString('base64'), mimeType: 'image/png' },
      /Reference photo 2 is not a readable photo/,
    );
    await check(await upload(photo(5, 'png', 30)), /Reference photo 2 is too small/);
    await check({ base64: '', mimeType: 'image/png' }, /Reference photo 2 must be under 8 MB/);
    await assert.rejects(
      resolveProductPhotos(catalog, 'u1', {
        inventoryItemId: 'A',
        references: await Promise.all([1, 2, 3, 4, 5].map((n) => upload(photo(n * 10)))),
      }),
      /up to 4 reference photos/,
    );
  });

  it('a single uploaded photo works as before (title, type); a broken one is refused', async () => {
    const { catalog } = catalogWith({}, {});
    const product = await resolveProductPhotos(catalog, 'u1', { image: await upload(photo(10, 'jpeg'), 'image/jpeg') });
    assert.equal(product.item, null);
    assert.equal(product.title, 'Jewellery');
    assert.equal(product.main.ext, 'jpg');
    assert.deepEqual(product.references, []);
    await assert.rejects(
      resolveProductPhotos(catalog, 'u1', { image: { base64: 'bm90IGFuIGltYWdl', mimeType: 'image/png' } }),
      /The photo is not a readable photo/,
    );
    await assert.rejects(resolveProductPhotos(catalog, 'u1', {}), /Choose an inventory item or upload a photo/);
  });

  it('an item known only by its main photo (no photo list) works as before', async () => {
    const files = { a1: await photo(10) };
    const { catalog } = catalogWith({ A: { keys: ['a1'], legacyOnly: true } }, files);
    const product = await resolveProductPhotos(catalog, 'u1', { inventoryItemId: 'A', title: ' Temple necklace ' });
    assert.equal(product.title, 'Temple necklace');
    assert.deepEqual(product.references, []);
  });
});

describe('several products: kept apart', () => {
  it('each item keeps its own photos; nothing is pooled', async () => {
    const files = {
      a1: await photo(10),
      a2: await photo(20),
      b1: await photo(30),
      b2: await photo(40),
      b3: await photo(50),
    };
    const { catalog } = catalogWith({ A: { keys: ['a1', 'a2'] }, B: { keys: ['b1', 'b2', 'b3'] } }, files);
    const [a, b] = await resolveProductBatch(catalog, 'u1', [
      { inventoryItemId: 'A' },
      { inventoryItemId: 'B', references: [await upload(photo(99))] },
    ]);
    assert.deepEqual([a.item?.id, a.references.length], ['A', 1]);
    assert.deepEqual([b.item?.id, b.references.length], ['B', 3]);
    assert.deepEqual(a.main.data, files.a1);
    assert.deepEqual(b.main.data, files.b1);
  });

  it('one bad product fails the whole batch (named), before anything is created; the same item twice is refused', async () => {
    const files = { a1: await photo(10) };
    const { catalog } = catalogWith({ A: { keys: ['a1'] } }, files);
    await assert.rejects(
      resolveProductBatch(catalog, 'u1', [{ inventoryItemId: 'A' }, { inventoryItemId: 'missing' }]),
      /Product 2: Inventory item not found/,
    );
    await assert.rejects(
      resolveProductBatch(catalog, 'u1', [{ inventoryItemId: 'A' }, { inventoryItemId: 'A' }]),
      /chosen once/,
    );
    await assert.rejects(resolveProductBatch(catalog, 'u1', []), /at least one product/);
    await assert.rejects(
      resolveProductBatch(
        catalog,
        'u1',
        Array.from({ length: 11 }, () => ({ inventoryItemId: 'A' })),
      ),
      /up to 10 products/,
    );
  });
});

/** Storage + repositories in memory, shared by the two services. */
function fakes() {
  const stored = new Map<string, Buffer>();
  const removed: string[] = [];
  const storage = {
    writeAsync: async (key: string, data: Buffer) => {
      stored.set(key, data);
      return key;
    },
    removeAsync: async (key: string) => {
      removed.push(key);
      return stored.delete(key);
    },
    getUrlAsync: async (key: string) => `https://files.test/${key}`,
  };
  const scheduled: Record<string, unknown>[] = [];
  return {
    stored,
    removed,
    storage,
    scheduler: { schedule: async (m: Record<string, unknown>) => void scheduled.push(m) },
    scheduled,
  };
}

describe('campaigns: one per product, each with its own reference photos', () => {
  async function harness() {
    const files = { a1: await photo(10), a2: await photo(20), b1: await photo(30) };
    const { catalog } = catalogWith({ A: { keys: ['a1', 'a2'] }, B: { keys: ['b1'] } }, files);
    const f = fakes();
    const rows = new Map<string, Record<string, unknown>>();
    let n = 0;
    const campaigns = {
      create: async (data: Record<string, unknown>) => {
        const row = { ...data, id: `c${++n}` };
        rows.set(row.id, row);
        return row;
      },
      update: async (id: string, patch: Record<string, unknown>) => Object.assign(rows.get(id)!, patch),
      delete: async (id: string) => void rows.delete(id),
    };
    const none = {} as never;
    const svc = new MarketingCampaignsService(
      campaigns as never,
      { listForCampaign: async () => [] } as never,
      none,
      none,
      none,
      f.storage as never,
      catalog,
      none,
      f.scheduler as never,
      { campaign: async () => undefined } as never,
      none,
      { info: () => undefined, warn: () => undefined } as never,
    );
    return { svc, rows, ...f };
  }

  it('two items → two campaigns, each with only its own photos', async () => {
    const h = await harness();
    const views = await h.svc.createMany('u1', {
      style: 'festive',
      products: [{ inventoryItemId: 'A' }, { inventoryItemId: 'B', references: [await upload(photo(77))] }],
    });
    assert.equal(views.length, 2);
    const [a, b] = views;
    assert.deepEqual(
      [a.inventoryItemId, a.style, a.referenceImageKeys],
      ['A', 'festive', ['campaigns/u1/c1/reference-1.png']],
    );
    assert.deepEqual([b.inventoryItemId, b.referenceImageKeys], ['B', ['campaigns/u1/c2/reference-1.png']]);
    assert.ok(b.referenceImageUrls?.[0].endsWith('campaigns/u1/c2/reference-1.png'));
    assert.deepEqual(
      h.scheduled.map((m) => m.campaignId),
      ['c1', 'c2'],
    );
  });

  it('a single campaign request works as before (main photo only when the item has one)', async () => {
    const h = await harness();
    const view = await h.svc.create('u1', { inventoryItemId: 'B' });
    assert.equal(view.sourceImageKey, 'campaigns/u1/c1/source.png');
    assert.deepEqual(view.referenceImageKeys, []);
  });

  it('a bad product in the batch: nothing is created at all', async () => {
    const h = await harness();
    await assert.rejects(
      h.svc.createMany('u1', {
        products: [
          { inventoryItemId: 'A' },
          { inventoryItemId: 'B', references: [{ base64: 'eA==', mimeType: 'image/png' }] },
        ],
      }),
      /Product 2: Reference photo 1/,
    );
    assert.equal(h.rows.size, 0);
    assert.equal(h.stored.size, 0);
  });
});

describe('photoshoots: one per product, each with its own reference photos', () => {
  async function harness(active = 0) {
    const files = { a1: await photo(10), a2: await photo(20), b1: await photo(30) };
    const { catalog } = catalogWith({ A: { keys: ['a1', 'a2'] }, B: { keys: ['b1'] } }, files);
    const f = fakes();
    const rows = new Map<string, Record<string, unknown>>();
    let n = 0;
    const shoots = {
      countActiveForUser: async () => active,
      create: async (data: Record<string, unknown>) => {
        const row = { ...data, id: `p${++n}` };
        rows.set(row.id, row);
        return row;
      },
      update: async (id: string, patch: Record<string, unknown>) => Object.assign(rows.get(id)!, patch),
      delete: async (id: string) => void rows.delete(id),
    };
    const none = {} as never;
    const svc = new MarketingPhotoshootService(
      shoots as never,
      { createMany: async () => undefined } as never,
      none,
      f.storage as never,
      catalog,
      none,
      none,
      f.scheduler as never,
      none,
      { info: () => undefined, warn: () => undefined } as never,
    );
    // Reading back (views, notifications) is not what these tests are about.
    Object.assign(svc, { notify: async () => undefined, get: async (_u: string, id: string) => rows.get(id) });
    return { svc, rows, ...f };
  }

  it('two items → two photoshoots, each with only its own photos and its own piece description', async () => {
    const h = await harness();
    const views = (await h.svc.createMany('u1', {
      setting: 'festive',
      products: [
        { inventoryItemId: 'A', pieceType: 'necklace' },
        { inventoryItemId: 'B', metal: 'silver' },
      ],
    })) as unknown as Record<string, unknown>[];
    assert.deepEqual(
      views.map((v) => [v.inventoryItemId, v.setting, v.referenceImageKeys]),
      [
        ['A', 'festive', ['photoshoots/u1/p1/reference-1.png']],
        ['B', 'festive', []],
      ],
    );
    assert.match(JSON.stringify(views[0].piece), /necklace/);
    assert.match(JSON.stringify(views[1].piece), /silver/i);
    assert.deepEqual(
      h.scheduled.map((m) => m.photoshootId),
      ['p1', 'p2'],
    );
  });

  it('a batch needs room for every product (photoshoots in progress are capped)', async () => {
    const h = await harness(2);
    await assert.rejects(
      h.svc.createMany('u1', { products: [{ inventoryItemId: 'A' }, { inventoryItemId: 'B' }] }),
      /choose up to 1 product now/,
    );
    assert.equal(h.rows.size, 0);
  });
});

describe('the image notebook: references help read the piece, the main photo stays the truth', () => {
  it('downloads the references, keeps the main photo for boxes, and only fills in what the main photo left open', () => {
    const notebook = buildImageWorkerNotebook({
      jobId: 'j1',
      token: 't',
      wsUrl: 'wss://ws.test',
      sourceImageUrl: 'https://files.test/source.png',
      referenceImageUrls: ['https://files.test/reference-1.png'],
      type: 'photoshoot',
      mode: 'exact',
      title: 'Temple necklace',
      targets: [],
    }) as { cells: { cell_type: string; source: string }[] };
    const code = notebook.cells.map((c) => c.source).join('\n');
    const CELL_SETUP = code;
    const CELL_ANALYST = code;
    assert.match(CELL_SETUP, /REFERENCE_PATHS = \[\]/);
    assert.match(CELL_SETUP, /JOB\.get\("referenceImageUrls"\)/);
    assert.match(CELL_ANALYST, /result = parse_json\(ask_vlm\(\[source_path\], request, max_new_tokens=budget\)\)/);
    assert.match(CELL_ANALYST, /ask_vlm\(\[source_path\] \+ REFERENCE_PATHS, request, max_new_tokens=90\)/);
    assert.match(CELL_ANALYST, /if metal and not METAL and not KNOWN_METAL:/);
    assert.match(CELL_ANALYST, /if colours and \(not COLOURS or COLOURS\.lower\(\) == "none"\):/);
  });
});

describe('the image notebook job', () => {
  it('passes the references (presigned) only when there are some', async () => {
    const storage = {
      getUrlAsync: async (key: string) => `https://files.test/${key}`,
      generateUploadUrlAsync: async (key: string) => `https://upload.test/${key}`,
      removeAsync: async () => true,
    };
    const none = {} as never;
    const svc = new MarketingRenderService(
      { websocketUrl: 'wss://ws.test', publicApiBaseUrl: 'https://api.test', huggingFaceToken: 'hf_test' } as never,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      storage as never,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      { info: () => undefined, warn: () => undefined } as never,
      none,
    );
    const job = (referenceImageKeys?: string[]) => ({
      id: 'j1',
      payload: {
        clips: [],
        imageGeneration: {
          type: 'photoshoot',
          mode: 'exact',
          title: 'Temple necklace',
          sourceImageKey: 'photoshoots/u1/p1/source.png',
          ...(referenceImageKeys ? { referenceImageKeys } : {}),
          targets: [{ index: 0, kind: 'box', prompt: 'p', outputKey: 'out-0.jpg', width: 768, height: 1024 }],
        },
      },
    });
    const build = (j: unknown) =>
      (svc as unknown as { imageNotebookJob(j: unknown): Promise<Record<string, unknown>> }).imageNotebookJob(j);
    const withRefs = await build(job(['photoshoots/u1/p1/reference-1.png', 'photoshoots/u1/p1/reference-2.jpg']));
    assert.deepEqual(withRefs.referenceImageUrls, [
      'https://files.test/photoshoots/u1/p1/reference-1.png',
      'https://files.test/photoshoots/u1/p1/reference-2.jpg',
    ]);
    assert.equal(withRefs.sourceImageUrl, 'https://files.test/photoshoots/u1/p1/source.png');
    assert.equal('referenceImageUrls' in (await build(job())), false, 'older jobs: exactly as before');
  });
});

describe('request validation (the API’s global rules: whitelist, no unknown fields)', () => {
  const check = async (cls: new () => object, body: Record<string, unknown>) => {
    const errors = await validate(plainToInstance(cls, body), { whitelist: true, forbidNonWhitelisted: true });
    return JSON.stringify(errors.map((e) => [e.property, e.constraints, e.children?.length]));
  };
  const img = { base64: 'AAAA', mimeType: 'image/png' };

  it('batch requests: settings keep their rules; products need 1–10; up to 4 references; no unknown fields', async () => {
    assert.equal(
      await check(CreateCampaignBatchRequestModel, {
        style: 'festive',
        products: [{ inventoryItemId: '7c9e6679-7425-40de-944b-e07fc1f90ae7' }],
      }),
      '[]',
    );
    assert.match(await check(CreateCampaignBatchRequestModel, { style: 'neon', products: [{}] }), /style/);
    assert.match(await check(CreateCampaignBatchRequestModel, { products: [] }), /arrayMinSize/);
    assert.match(
      await check(CreateCampaignBatchRequestModel, { products: [{ references: [img, img, img, img, img] }] }),
      /products/,
    );
    assert.match(
      await check(CreateCampaignBatchRequestModel, {
        products: [{ references: [{ base64: 'A', mimeType: 'image/gif' }] }],
      }),
      /products/,
    );
    assert.match(
      await check(CreateCampaignBatchRequestModel, { products: [{}], title: 'x' }),
      /title/,
      'per product, not shared',
    );
    assert.equal(
      await check(CreatePhotoshootBatchRequestModel, {
        setting: 'festive',
        products: [{ pieceType: 'ring', metal: 'silver' }],
      }),
      '[]',
    );
    assert.match(await check(CreatePhotoshootBatchRequestModel, { products: [{ metal: 'copper' }] }), /products/);
    // The single request: as before, plus optional references.
    assert.equal(await check(CreateCampaignRequestModel, { image: img }), '[]');
    assert.equal(
      await check(CreateCampaignRequestModel, {
        inventoryItemId: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
        references: [img],
      }),
      '[]',
    );
  });
});
