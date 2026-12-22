import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import sharp from 'sharp';
import { MediaService } from './media.service';

describe('MediaService', () => {
  let jpegBuffer: Buffer;
  beforeAll(async () => {
    jpegBuffer = await sharp({
      create: { width: 8, height: 8, channels: 3, background: 'red' },
    })
      .jpeg()
      .toBuffer();
  });
  let prisma: {
    mediaAsset: {
      upsert: jest.Mock;
      create: jest.Mock;
      findUnique: jest.Mock;
      updateMany: jest.Mock;
    };
    listing: {
      findUnique: jest.Mock;
    };
  };
  let storage: {
    storeListingImage: jest.Mock;
    storeAdvertisementBannerImage: jest.Mock;
  };
  let service: MediaService;

  beforeEach(() => {
    prisma = {
      mediaAsset: {
        upsert: jest
          .fn()
          .mockImplementation(
            ({ create }: { create: Prisma.MediaAssetUncheckedCreateInput }) =>
              create,
          ),
        create: jest
          .fn()
          .mockImplementation(
            ({ data }: { data: Prisma.MediaAssetUncheckedCreateInput }) => ({
              id: 'asset-1',
              uploadedById: data.uploadedById,
              listingId: data.listingId ?? null,
              type: data.type,
              url: data.url,
              mimeType: data.mimeType,
              byteSize: data.byteSize,
            }),
          ),
        findUnique: jest.fn(),
        updateMany: jest.fn(),
      },
      listing: {
        findUnique: jest.fn(),
      },
    };
    storage = {
      storeListingImage: jest.fn().mockResolvedValue({
        url: 'http://127.0.0.1:3001/uploads/listing-images/asset.jpg',
        storageKey: 'listing-images/asset.jpg',
        provider: 'local',
      }),
      storeAdvertisementBannerImage: jest.fn().mockResolvedValue({
        url: 'http://127.0.0.1:3001/uploads/advertisement-banners/asset.jpg',
        storageKey: 'advertisement-banners/asset.jpg',
        provider: 'local',
      }),
    };
    service = new MediaService(prisma as never, storage);
  });

  it('stores a valid listing image as an owned media asset', async () => {
    await expect(
      service.uploadListingImage('user-1', {
        originalname: 'phone.jpg',
        mimetype: 'image/jpeg',
        buffer: jpegBuffer,
      }),
    ).resolves.toMatchObject({
      id: 'asset-1',
      uploadedById: 'user-1',
      type: 'IMAGE',
      mimeType: 'image/jpeg',
      listingId: null,
    });

    expect(storage.storeListingImage).toHaveBeenCalledWith(
      expect.objectContaining({
        thumbnail: expect.any(Buffer) as Buffer,
        buffer: expect.any(Buffer) as Buffer,
        mimeType: 'image/jpeg',
        originalName: 'phone.jpg',
      }),
    );
  });

  it('resumes a lost upload response and scopes duplicates by seller, draft and bytes', async () => {
    const file = { buffer: jpegBuffer, mimetype: 'image/jpeg' };
    const first = await service.uploadListingImage(
      'seller',
      file,
      undefined,
      'draft',
    );
    prisma.mediaAsset.findUnique.mockResolvedValueOnce(first);
    const retry = await service.uploadListingImage(
      'seller',
      { ...file, originalname: 'copy.jpg' },
      undefined,
      'draft',
    );
    expect(retry.id).toBe(first.id);
    expect(prisma.mediaAsset.findUnique).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { id: first.id } }),
    );
    expect(storage.storeListingImage).toHaveBeenCalledTimes(1);
    expect(prisma.mediaAsset.upsert).toHaveBeenCalledTimes(1);
    const others = await Promise.all([
      service.uploadListingImage('other', file, undefined, 'draft'),
      service.uploadListingImage('seller', file, undefined, 'draft2'),
      service.uploadListingImage(
        'seller',
        { ...file, buffer: Buffer.concat([jpegBuffer, Buffer.of(1)]) },
        undefined,
        'draft',
      ),
    ]);
    expect(new Set([first, ...others].map((asset) => asset.id)).size).toBe(4);
  });

  it('stores a valid advertisement banner image as an owned media asset', async () => {
    await expect(
      service.uploadAdvertisementBannerImage('admin-1', {
        originalname: 'banner.jpg',
        mimetype: 'image/jpeg',
        buffer: jpegBuffer,
      }),
    ).resolves.toMatchObject({
      id: 'asset-1',
      uploadedById: 'admin-1',
      type: 'IMAGE',
      url: 'http://127.0.0.1:3001/uploads/advertisement-banners/asset.jpg',
      mimeType: 'image/jpeg',
      listingId: null,
    });

    expect(storage.storeAdvertisementBannerImage).toHaveBeenCalledWith(
      expect.objectContaining({
        thumbnail: expect.any(Buffer) as Buffer,
        buffer: expect.any(Buffer) as Buffer,
        mimeType: 'image/jpeg',
        originalName: 'banner.jpg',
      }),
    );
  });

  it('rejects unsupported image mime types', async () => {
    await expect(
      service.uploadListingImage('user-1', {
        originalname: 'icon.svg',
        mimetype: 'image/svg+xml',
        buffer: Buffer.from('<svg />'),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(storage.storeListingImage).not.toHaveBeenCalled();
  });

  it('accepts an original exactly at the 5 MiB photo boundary', async () => {
    const buffer = Buffer.alloc(5 * 1024 * 1024);
    jpegBuffer.copy(buffer);
    await expect(
      service.uploadListingImage('seller', { buffer, mimetype: 'image/jpeg' }),
    ).resolves.toMatchObject({ byteSize: buffer.length });
  });

  it('rejects files over the listing image size limit', async () => {
    await expect(
      service.uploadListingImage('user-1', {
        originalname: 'huge.jpg',
        mimetype: 'image/jpeg',
        buffer: Buffer.concat([
          Buffer.from([0xff, 0xd8, 0xff]),
          Buffer.alloc(5 * 1024 * 1024),
        ]),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(storage.storeListingImage).not.toHaveBeenCalled();
  });

  it('rejects files with mismatched image signatures', async () => {
    await expect(
      service.uploadListingImage('user-1', {
        originalname: 'fake.png',
        mimetype: 'image/png',
        buffer: Buffer.from('not a png'),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(storage.storeListingImage).not.toHaveBeenCalled();
  });

  it('stores listing metadata when the uploaded listing belongs to the user', async () => {
    prisma.listing.findUnique.mockResolvedValue({ sellerId: 'user-1' });

    await expect(
      service.uploadListingImage(
        { id: 'user-1', role: 'USER' },
        {
          originalname: 'phone.jpg',
          mimetype: 'image/jpeg',
          buffer: jpegBuffer,
        },
        'listing-1',
      ),
    ).resolves.toMatchObject({
      id: 'asset-1',
      uploadedById: 'user-1',
      listingId: 'listing-1',
      type: 'IMAGE',
      mimeType: 'image/jpeg',
      byteSize: jpegBuffer.byteLength,
    });

    expect(prisma.mediaAsset.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          uploadedById: 'user-1',
          listingId: 'listing-1',
          url: 'http://127.0.0.1:3001/uploads/listing-images/asset.jpg',
          mimeType: 'image/jpeg',
          byteSize: jpegBuffer.byteLength,
          type: 'IMAGE',
        }) as unknown,
      }),
    );
  });

  it('rejects attaching uploads directly to another user listing', async () => {
    prisma.listing.findUnique.mockResolvedValue({ sellerId: 'user-2' });

    await expect(
      service.uploadListingImage(
        { id: 'user-1', role: 'USER' },
        {
          originalname: 'phone.jpg',
          mimetype: 'image/jpeg',
          buffer: jpegBuffer,
        },
        'listing-1',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(storage.storeListingImage).not.toHaveBeenCalled();
  });

  it('rejects attaching another user image asset', async () => {
    prisma.mediaAsset.findUnique.mockResolvedValue({
      id: 'asset-2',
      url: 'http://127.0.0.1:3001/uploads/listing-images/other.jpg',
      uploadedById: 'user-2',
      type: 'IMAGE',
      mimeType: 'image/jpeg',
      byteSize: 100,
    });

    await expect(
      service.getOwnedListingImageAsset('user-1', 'asset-2'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
