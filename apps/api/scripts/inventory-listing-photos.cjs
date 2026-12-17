// Read-only inventory. Keep paths, IDs and hashes outside public uploads and Git.
require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const { createHash } = require('node:crypto');
const { readFile, mkdir, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const db = new PrismaClient();
const root =
  process.env.LISTING_IMAGE_UPLOAD_DIR ||
  join(process.env.UPLOAD_DIR || 'uploads', 'listing-images');

async function inventory() {
  const [images, assets] = await Promise.all([
    db.listingImage.findMany({
      where: { url: { contains: '/uploads/listing-images/' } },
      select: {
        id: true,
        listingId: true,
        mediaAssetId: true,
        url: true,
        sortOrder: true,
        isPrimary: true,
      },
      orderBy: [{ listingId: 'asc' }, { sortOrder: 'asc' }],
    }),
    db.mediaAsset.findMany({
      where: {
        OR: [
          { storageKey: { startsWith: 'listing-images/' } },
          { url: { contains: '/uploads/listing-images/' } },
        ],
      },
      select: {
        id: true,
        listingId: true,
        url: true,
        storageKey: true,
        byteSize: true,
      },
    }),
  ]);
  const urls = new Set([...images, ...assets].map((row) => row.url));
  const files = [];
  for (const url of urls) {
    const name = url.match(
      /\/uploads\/listing-images\/([\w-]+\.(?:png|jpe?g|webp))$/i,
    )?.[1];
    const record = { url, authorized: false, available: false };
    if (name) {
      try {
        const bytes = await readFile(join(root, name));
        record.available = true;
        record.bytes = bytes.length;
        record.sha256 = createHash('sha256').update(bytes).digest('hex');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    files.push(record);
  }
  const referenced = files.filter((file) =>
    images.some((image) => image.url === file.url),
  );
  const summary = {
    listings: new Set(images.map((row) => row.listingId)).size,
    references: images.length,
    assets: assets.length,
    distinctUrls: urls.size,
    referencedFiles: referenced.length,
    availableReferencedFiles: referenced.filter((file) => file.available)
      .length,
    availableFiles: files.filter((file) => file.available).length,
  };
  await mkdir('.photo-inventory', { recursive: true });
  const path = '.photo-inventory/inventory-' + Date.now() + '.json';
  await writeFile(
    path,
    JSON.stringify({ summary, images, assets, files }, null, 2),
    { flag: 'wx' },
  );
  console.log({ path, summary });
}

inventory().finally(() => db.$disconnect());
