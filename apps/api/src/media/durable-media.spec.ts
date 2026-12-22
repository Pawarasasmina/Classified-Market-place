import { createServer, AddressInfo } from 'node:net';
import { once } from 'node:events';
import { S3Client } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { preparePhoto } from './file-safety';
import { PrivateDocumentStorage, S3ImageStorageAdapter } from './s3-storage';
import { MediaService } from './media.service';
import {
  disabledImageStorage,
  getImageStorageDriver,
} from './image-storage.provider';

describe('Durable media', () => {
  const original = process.env;
  let reply: string;
  let image: Buffer;
  const server = createServer((socket) => {
    let packet = Buffer.alloc(0);
    socket.on('data', (data: Buffer) => {
      packet = Buffer.concat([packet, data]);
      if (
        packet.length >= 18 &&
        packet.length === 18 + packet.readUInt32BE(10)
      ) {
        expect(packet.subarray(0, 10).toString()).toBe('zINSTREAM\0');
        expect(packet.readUInt32BE(packet.length - 4)).toBe(0);
        socket.end(reply + '\0');
      }
    });
  });
  beforeAll(async () => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    image = await sharp({
      create: { width: 960, height: 480, channels: 3, background: 'blue' },
    })
      .png()
      .toBuffer();
  });
  beforeEach(() => {
    reply = 'stream: OK';
    process.env = {
      ...original,
      MEDIA_STORAGE_DRIVER: 's3',
      AWS_REGION: 'us-east-1',
      MEDIA_CDN_URL: 'https://cdn.example.org/',
      MEDIA_PUBLIC_BUCKET: 'photos-test',
      MEDIA_PRIVATE_BUCKET: 'docs-test',
      MEDIA_CLAMAV_HOST: '127.0.0.1',
      MEDIA_CLAMAV_PORT: String((server.address() as AddressInfo).port),
    };
  });
  afterEach(() => {
    process.env = original;
    jest.restoreAllMocks();
  });
  afterAll(() => {
    server.close();
  });

  it('rejects malware, scanner errors and corrupt image bodies', async () => {
    reply = 'stream: Test FOUND';
    await expect(preparePhoto(image, 'image/png')).rejects.toThrow(
      'Unsafe file',
    );
    await expect(
      new PrivateDocumentStorage().store(image, 'image/png'),
    ).rejects.toThrow('Unsafe file');
    reply = 'stream: ERROR';
    await expect(preparePhoto(image, 'image/png')).rejects.toThrow(
      'scan failed',
    );
    reply = 'stream: OK';
    await expect(
      preparePhoto(image.subarray(0, 12), 'image/png'),
    ).rejects.toThrow('Invalid');
  });
  it('can explicitly pause production uploads without storage or a scanner', async () => {
    process.env.NODE_ENV = 'production';
    process.env.MEDIA_STORAGE_DRIVER = 'disabled';
    delete process.env.MEDIA_CLAMAV_HOST;
    expect(getImageStorageDriver()).toBe('disabled');
    const service = new MediaService({} as never, disabledImageStorage);
    const file = { buffer: image, mimetype: 'image/png' };
    await expect(service.uploadListingImage('user', file)).rejects.toThrow(
      'disabled',
    );
    await expect(
      service.uploadAdvertisementBannerImage('admin', file),
    ).rejects.toThrow('disabled');
    await expect(
      service.createListingImageAssetFromDataUrl(
        'user',
        'data:image/png;base64,AA==',
      ),
    ).rejects.toThrow('disabled');
    await expect(
      new PrivateDocumentStorage().store(image, 'image/png'),
    ).rejects.toThrow('disabled');
  });

  it('requires HTTPS and refuses ephemeral production storage', () => {
    process.env.MEDIA_CDN_URL = 'http://example.org';
    expect(() => new S3ImageStorageAdapter()).toThrow('HTTPS');
    process.env.MEDIA_STORAGE_DRIVER = 'local';
    process.env.NODE_ENV = 'production';
    expect(getImageStorageDriver).toThrow('Production');
  });
  it('uses the same CDN keys across fresh adapters and strips trailing data', async () => {
    const send = jest
      .spyOn(S3Client.prototype, 'send')
      .mockImplementation(jest.fn().mockResolvedValue({}));
    const photo = await preparePhoto(
      Buffer.concat([image, Buffer.from('untrusted')]),
      'image/png',
    );
    expect(photo.buffer.includes('untrusted')).toBe(false);
    expect(await sharp(photo.thumbnail).metadata()).toMatchObject({
      width: 480,
      height: 240,
      format: 'webp',
    });
    const upload = () =>
      new S3ImageStorageAdapter().storeListingImage({
        ...photo,
        assetId: 'same',
        mimeType: 'image/png',
      });
    const result = await upload();
    expect(result.url).toBe(
      'https://cdn.example.org/listing-images/same.photo.png',
    );
    expect(await upload()).toEqual(result);
    expect(send.mock.calls[0][0].input).toMatchObject({
      Bucket: 'photos-test',
      Key: 'listing-images/same.thumb.webp',
      ContentType: 'image/webp',
    });
  });
  it('keeps seller documents separate, blocks insecure buckets and returns no URL', async () => {
    const storage = new PrivateDocumentStorage();
    const mock = jest
      .fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        PublicAccessBlockConfiguration: {
          BlockPublicAcls: true,
          IgnorePublicAcls: true,
          BlockPublicPolicy: true,
          RestrictPublicBuckets: true,
        },
      })
      .mockResolvedValue({});
    const send = jest
      .spyOn(S3Client.prototype, 'send')
      .mockImplementation(mock);
    await expect(storage.store(image, 'image/png')).rejects.toThrow(
      'block public',
    );
    const result = await storage.store(image, 'image/png');
    expect(result).toEqual({
      id: result.id,
      mimeType: 'image/png',
      byteSize: image.length,
    });
    expect(send.mock.calls[2][0].input).toMatchObject({
      Bucket: 'docs-test',
      Key: 'seller-documents/' + result.id,
      CacheControl: 'private, no-store',
    });
    process.env.MEDIA_PRIVATE_BUCKET = 'photos-test';
    await expect(storage.read(result.id)).rejects.toThrow('separate bucket');
  });
});
