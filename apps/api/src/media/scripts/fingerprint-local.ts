import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { photoSignal } from '../../listings/listing-signals';
import { MAX_LISTING_IMAGE_BYTES } from '../media.constants';

const db = new PrismaClient();
const apply = process.argv.includes('--apply');
const root =
  process.env.LISTING_IMAGE_UPLOAD_DIR ??
  join(process.env.UPLOAD_DIR ?? 'uploads', 'listing-images');

async function backfill() {
  let cursor = '',
    eligible = 0,
    updated = 0,
    unavailable = 0;
  for (;;) {
    const batch = await db.mediaAsset.findMany({
      where: {
        id: { gt: cursor },
        type: 'IMAGE',
        storageKey: { startsWith: 'listing-images/' },
        metadata: { path: ['storageProvider'], equals: 'local' },
      },
      select: { id: true, metadata: true, storageKey: true, updatedAt: true },
      orderBy: { id: 'asc' },
      take: 100,
    });
    for (const asset of batch) {
      const meta = asset.metadata;
      if (
        !meta ||
        typeof meta !== 'object' ||
        Array.isArray(meta) ||
        meta.signal ||
        meta.purpose !== 'listing-image'
      )
        continue;
      const name =
        /^listing-images\/([a-f0-9-]{36}(?:\.photo)?\.(?:jpg|png|webp))$/i.exec(
          asset.storageKey ?? '',
        )?.[1];
      if (!name) {
        unavailable++;
        continue;
      }
      let signal: Awaited<ReturnType<typeof photoSignal>>;
      try {
        const path = join(root, name);
        if ((await stat(path)).size > MAX_LISTING_IMAGE_BYTES)
          throw new Error('Too large');
        signal = await photoSignal(await readFile(path));
      } catch {
        unavailable++;
        continue;
      }
      eligible++;
      if (apply) {
        const result = await db.mediaAsset.updateMany({
          where: { id: asset.id, updatedAt: asset.updatedAt },
          data: { metadata: { ...meta, signal } },
        });
        updated += result.count;
      }
    }
    if (batch.length < 100) break;
    cursor = batch[batch.length - 1].id;
  }
  console.log({ apply, eligible, updated, unavailable });
}
void backfill()
  .catch((e: unknown) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
