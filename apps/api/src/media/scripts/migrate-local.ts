import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { S3ImageStorageAdapter } from '../s3-storage';
import { decodeImage, preparePhoto } from '../file-safety';
import {
  MAX_LISTING_IMAGE_BYTES,
  ListingImageMimeType,
} from '../media.constants';
import { getImageStorageDriver } from '../image-storage.provider';

const db = new PrismaClient();
const apply = process.argv.includes('--apply');
const digest = (bytes: Buffer) =>
  createHash('sha256').update(bytes).digest('hex');

async function migrate() {
  if (apply && getImageStorageDriver() !== 's3')
    throw new Error('Configure s3 before --apply');
  const storage = apply ? new S3ImageStorageAdapter() : undefined;
  const root = process.env.UPLOAD_DIR ?? join(process.cwd(), 'uploads');
  const assets = await db.mediaAsset.findMany({
    where: {
      type: 'IMAGE',
      storageKey: { not: null },
      metadata: { path: ['storageProvider'], equals: 'local' },
    },
    select: { id: true, url: true, storageKey: true, metadata: true },
  });
  const unlinked = await db.listingImage.count({
    where: {
      mediaAssetId: null,
      url: { contains: '/uploads/listing-images/' },
    },
  });
  console.log({
    apply,
    localAssets: assets.length,
    unlinkedLocalImages: unlinked,
  });
  for (const asset of assets) {
    const parts =
      /^(listing-images|advertisement-banners)\/([a-f0-9-]{36}(?:\.photo)?\.(jpg|png|webp))$/.exec(
        asset.storageKey ?? '',
      );
    const meta = asset.metadata;
    if (
      !parts ||
      !meta ||
      typeof meta !== 'object' ||
      Array.isArray(meta) ||
      !/^[a-f0-9-]{36}$/.test(asset.id) ||
      !asset.url.endsWith('/uploads/' + asset.storageKey)
    ) {
      console.warn('Skipped nonstandard reference', asset.id);
      continue;
    }
    const [, folder, name, ext] = parts;
    const listing = folder === 'listing-images';
    if (meta.purpose !== (listing ? 'listing-image' : 'advertisement-banner'))
      continue;
    const dir =
      (listing
        ? process.env.LISTING_IMAGE_UPLOAD_DIR
        : process.env.ADVERTISEMENT_BANNER_UPLOAD_DIR) ?? join(root, folder);
    try {
      const path = join(dir, name);
      if ((await stat(path)).size > MAX_LISTING_IMAGE_BYTES)
        throw new Error('Too large');
      const original = await readFile(path);
      const mapping = {
        id: asset.id,
        oldUrl: asset.url,
        oldKey: asset.storageKey,
        originalSha256: digest(original),
      };
      const mimeType = (
        ext === 'jpg' ? 'image/jpeg' : 'image/' + ext
      ) as ListingImageMimeType;
      if (!storage) {
        await decodeImage(original, mimeType);
        console.log(JSON.stringify(mapping));
        continue;
      }
      const input = {
        assetId: asset.id,
        mimeType,
        ...(await preparePhoto(original, mimeType)),
      };
      const stored = listing
        ? await storage.storeListingImage(input)
        : await storage.storeAdvertisementBannerImage(input);
      for (const [url, bytes] of [
        [stored.url, input.buffer],
        [stored.thumbnailUrl, input.thumbnail],
      ] as const) {
        const response = await fetch(url, {
          redirect: 'error',
          signal: AbortSignal.timeout(20000),
        });
        if (
          !response.ok ||
          digest(Buffer.from(await response.arrayBuffer())) !== digest(bytes)
        )
          throw new Error('CDN verification failed');
      }
      console.log(
        JSON.stringify({
          ...mapping,
          newUrl: stored.url,
          newKey: stored.storageKey,
        }),
      );
      await db.$transaction([
        db.mediaAsset.update({
          where: { id: asset.id, url: asset.url },
          data: {
            url: stored.url,
            storageKey: stored.storageKey,
            metadata: {
              ...meta,
              storageProvider: 's3',
              thumbnailUrl: stored.thumbnailUrl,
              storedByteSize: input.buffer.length,
              legacy: mapping,
            },
          },
        }),
        listing
          ? db.listingImage.updateMany({
              where: { mediaAssetId: asset.id, url: asset.url },
              data: { url: stored.url },
            })
          : db.advertisementBanner.updateMany({
              where: { imageUrl: asset.url },
              data: { imageUrl: stored.url },
            }),
      ]);
    } catch (error) {
      console.error(
        'Review or re-upload',
        asset.id,
        error instanceof Error ? error.message : 'Failed',
      );
      process.exitCode = 1;
    }
  }
}
void migrate().finally(() => db.$disconnect());
