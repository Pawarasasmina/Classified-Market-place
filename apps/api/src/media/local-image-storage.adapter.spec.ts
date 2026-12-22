import { mkdtemp, readdir, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { LocalImageStorageAdapter } from './local-image-storage.adapter';

describe('Local listing image storage', () => {
  it('keeps one byte-identical original across retries and fresh HTTP servers', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'listing-photo-'));
    const previous = process.env;
    process.env = {
      ...previous,
      LISTING_IMAGE_UPLOAD_DIR: directory,
      API_PUBLIC_URL: 'https://photos.example.test/',
    };
    const original = {
      thumbnail: Buffer.from('thumb'),
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ),
      assetId: '7b99c5e2-8387-4dad-8600-13856899b329',
      mimeType: 'image/png' as const,
    };
    try {
      const stored = await new LocalImageStorageAdapter().storeListingImage(
        original,
      );
      expect(stored.url).toBe(
        'https://photos.example.test/uploads/' + stored.storageKey,
      );
      const retry = await new LocalImageStorageAdapter().storeListingImage(
        original,
      );
      expect(retry).toEqual(stored);
      expect(await readdir(directory)).toEqual([
        original.assetId + '.photo.png',
        original.assetId + '.thumb.webp',
      ]);
      for (let instance = 0; instance < 2; instance++) {
        const app = express();
        app.use('/uploads/listing-images', express.static(directory));
        const response = await request(app)
          .get(new URL(stored.url).pathname)
          .expect(200);
        expect(response.body).toEqual(original.buffer);
      }
    } finally {
      process.env = previous;
      await unlink(join(directory, original.assetId + '.photo.png'));
      await unlink(join(directory, original.assetId + '.thumb.webp'));
      await rmdir(directory);
    }
  });
});
