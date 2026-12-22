import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createConnection } from 'node:net';
import sharp from 'sharp';
import {
  MAX_LISTING_IMAGE_BYTES,
  ListingImageMimeType,
} from './media.constants';

export function scannerHost() {
  const host = process.env.MEDIA_CLAMAV_HOST?.trim();
  if (!host)
    throw new Error('MEDIA_CLAMAV_HOST is required for durable storage');
  return host;
}

// Clamd zINSTREAM uses length-prefixed chunks and a NUL-terminated reply.
export async function scanFile(buffer: Buffer) {
  const host = scannerHost();
  const port = Number(process.env.MEDIA_CLAMAV_PORT || 3310);
  const reply = await new Promise<string>((resolve, reject) => {
    const socket = createConnection({ host, port });
    const timer = setTimeout(() => socket.destroy(), 15000);
    let response = '';
    socket.on('error', reject);
    socket.on('close', () => {
      clearTimeout(timer);
      reject(new Error('Incomplete scan'));
    });
    socket.on('data', (data: Buffer) => {
      response += data.toString();
      if (response.length > 4096) socket.destroy();
      else if (response.includes('\0')) {
        resolve(response);
        socket.destroy();
      }
    });
    socket.on('connect', () => {
      socket.write('zINSTREAM\0');
      for (let offset = 0; offset < buffer.length; offset += 65536) {
        const chunk = buffer.subarray(offset, offset + 65536);
        const header = Buffer.alloc(4);
        header.writeUInt32BE(chunk.length);
        socket.write(header);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4));
    });
  }).catch(() => {
    throw new ServiceUnavailableException('File scanner unavailable');
  });
  if (reply.endsWith(' FOUND\0'))
    throw new BadRequestException('Unsafe file rejected');
  if (reply !== 'stream: OK\0')
    throw new ServiceUnavailableException('File scan failed');
}

export async function decodeImage(
  buffer: Buffer,
  mimeType: ListingImageMimeType,
) {
  try {
    const image = sharp(buffer, {
      limitInputPixels: 25000000,
      failOn: 'warning',
    });
    const info = await image.metadata();
    if ('image/' + info.format !== mimeType || (info.pages ?? 1) !== 1)
      throw new Error();
    // Decode all pixels and strip metadata and trailing payloads before publication.
    const clean = await image.autoOrient().toBuffer();
    if (clean.length > MAX_LISTING_IMAGE_BYTES) throw new Error();
    return clean;
  } catch {
    throw new BadRequestException('Invalid, animated or oversized image');
  }
}

export async function preparePhoto(
  buffer: Buffer,
  mimeType: ListingImageMimeType,
) {
  if (
    process.env.MEDIA_CLAMAV_HOST ||
    process.env.NODE_ENV === 'production' ||
    (
      process.env.MEDIA_STORAGE_DRIVER ?? process.env.IMAGE_STORAGE_DRIVER
    )?.toLowerCase() === 's3'
  )
    await scanFile(buffer);
  const clean = await decodeImage(buffer, mimeType);
  const thumbnail = await sharp(clean)
    .resize(480, 480, { fit: 'inside', withoutEnlargement: true })
    .webp()
    .toBuffer();
  return { buffer: clean, thumbnail };
}
