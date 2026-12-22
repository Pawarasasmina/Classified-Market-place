import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  GetPublicAccessBlockCommand,
} from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import { ImageStorageAdapter, StoreImageInput } from './image-storage.adapter';
import { scanFile, scannerHost, decodeImage } from './file-safety';
import {
  ALLOWED_LISTING_IMAGE_MIME_TYPES,
  MAX_LISTING_IMAGE_BYTES,
  ListingImageMimeType,
} from './media.constants';

function bucketName(key: string) {
  const name = process.env[key];
  if (!name || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(name))
    throw new Error('Invalid or missing ' + key);
  return name;
}

function createClient() {
  scannerHost();
  if (!process.env.AWS_REGION) throw new Error('AWS_REGION is required');
  return new S3Client({
    region: process.env.AWS_REGION,
    maxAttempts: 3,
    retryMode: 'standard',
    requestHandler: {
      connectionTimeout: 3000,
      requestTimeout: 20000,
      throwOnRequestTimeout: true,
    },
  });
}

export class S3ImageStorageAdapter implements ImageStorageAdapter {
  private readonly bucket = bucketName('MEDIA_PUBLIC_BUCKET');
  private readonly client = createClient();
  private readonly base: string;
  constructor() {
    const url = new URL(process.env.MEDIA_CDN_URL || 'about:blank');
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error('MEDIA_CDN_URL must be an HTTPS CDN base URL');
    this.base = url.href.replace(/\/$/, '');
  }
  storeListingImage(input: StoreImageInput) {
    return this.store('listing-images', input);
  }
  storeAdvertisementBannerImage(input: StoreImageInput) {
    return this.store('advertisement-banners', input);
  }
  private async store(folder: string, input: StoreImageInput) {
    const prefix = folder + '/' + (input.assetId ?? randomUUID());
    const extension =
      input.mimeType === 'image/jpeg' ? 'jpg' : input.mimeType.slice(6);
    const storageKey = prefix + '.photo.' + extension;
    const thumb = prefix + '.thumb.webp';
    const put = (Key: string, Body: Buffer, ContentType: string) =>
      this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key,
          Body,
          ContentType,
          CacheControl: 'public, max-age=31536000, immutable',
        }),
      );
    try {
      await put(thumb, input.thumbnail, 'image/webp');
      await put(storageKey, input.buffer, input.mimeType);
    } catch {
      throw new ServiceUnavailableException('Image storage unavailable');
    }
    return {
      url: this.base + '/' + storageKey,
      thumbnailUrl: this.base + '/' + thumb,
      storageKey,
      provider: 's3',
    };
  }
}

// A11 owns authorization, audit and retention. No gallery asset or signed URL.
@Injectable()
export class PrivateDocumentStorage {
  private client?: S3Client;
  private async storage() {
    const Bucket = bucketName('MEDIA_PRIVATE_BUCKET');
    if (Bucket === process.env.MEDIA_PUBLIC_BUCKET)
      throw new Error('Private storage requires a separate bucket');
    const client = (this.client ??= createClient());
    const { PublicAccessBlockConfiguration: block } = await client.send(
      new GetPublicAccessBlockCommand({ Bucket }),
    );
    if (
      !block?.BlockPublicAcls ||
      !block.IgnorePublicAcls ||
      !block.BlockPublicPolicy ||
      !block.RestrictPublicBuckets
    )
      throw new ServiceUnavailableException(
        'Private bucket must block public access',
      );
    return { Bucket, client };
  }
  private key(id: string) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id))
      throw new BadRequestException('Invalid document id');
    return 'seller-documents/' + id;
  }
  async store(buffer: Buffer, mimeType: string) {
    if (process.env.MEDIA_STORAGE_DRIVER?.toLowerCase() === 'disabled')
      throw new ServiceUnavailableException(
        'Document uploads are temporarily disabled',
      );
    if (!buffer.length || buffer.length > MAX_LISTING_IMAGE_BYTES)
      throw new BadRequestException(
        'Document must be between 1 byte and 5 MiB',
      );
    await scanFile(buffer);
    if (mimeType === 'application/pdf') {
      if (
        !buffer.subarray(0, 5).equals(Buffer.from('%PDF-')) ||
        !buffer.subarray(-1024).toString('latin1').trimEnd().endsWith('%%EOF')
      )
        throw new BadRequestException('Invalid PDF');
    } else if (
      ALLOWED_LISTING_IMAGE_MIME_TYPES.includes(
        mimeType as ListingImageMimeType,
      )
    ) {
      await decodeImage(buffer, mimeType as ListingImageMimeType);
    } else throw new BadRequestException('Unsupported document type');
    const { Bucket, client } = await this.storage();
    const id = randomUUID();
    await client.send(
      new PutObjectCommand({
        Bucket,
        Key: this.key(id),
        Body: buffer,
        ContentType: 'application/octet-stream',
        ContentDisposition: 'attachment',
        CacheControl: 'private, no-store',
        ServerSideEncryption: 'AES256',
      }),
    );
    return { id, mimeType, byteSize: buffer.length };
  }
  async read(id: string) {
    const { Bucket, client } = await this.storage();
    const result = await client.send(
      new GetObjectCommand({ Bucket, Key: this.key(id) }),
    );
    if (!result.Body) throw new ServiceUnavailableException();
    return Buffer.from(await result.Body.transformToByteArray());
  }
  async remove(id: string) {
    const { Bucket, client } = await this.storage();
    await client.send(new DeleteObjectCommand({ Bucket, Key: this.key(id) }));
  }
}
