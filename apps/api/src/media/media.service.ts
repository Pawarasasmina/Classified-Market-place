import { photoSignal } from '../listings/listing-signals';
import { rejectUpload } from './image-storage.provider';
import { preparePhoto } from './file-safety';
import { hasAdminPermission } from '../common/admin-permissions';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { MediaAsset, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { IMAGE_STORAGE_ADAPTER } from './image-storage.adapter';
import type { ImageStorageAdapter } from './image-storage.adapter';
import {
  ALLOWED_LISTING_IMAGE_MIME_TYPES,
  ListingImageMimeType,
  MAX_LISTING_IMAGE_BYTES,
} from './media.constants';

export type UploadedImageFile = {
  originalname?: string;
  mimetype?: string;
  size?: number;
  buffer?: Buffer;
};

export type MediaUploadActor = {
  id: string;
  role?: string;
};

export type ListingImageAsset = Pick<
  MediaAsset,
  'id' | 'url' | 'uploadedById' | 'listingId' | 'type' | 'mimeType' | 'byteSize'
>;

type ImageStoragePurpose = 'listing-image' | 'advertisement-banner';

const dataUrlPattern =
  /^data:(image\/(?:jpeg|png|webp));base64,([a-zA-Z0-9+/=\s]+)$/i;

function isAllowedMimeType(value: string): value is ListingImageMimeType {
  return ALLOWED_LISTING_IMAGE_MIME_TYPES.includes(
    value.toLowerCase() as ListingImageMimeType,
  );
}

function assertImageSignature(buffer: Buffer, mimeType: ListingImageMimeType) {
  const valid =
    (mimeType === 'image/jpeg' &&
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff) ||
    (mimeType === 'image/png' &&
      buffer.length >= 8 &&
      buffer
        .subarray(0, 8)
        .equals(
          Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        )) ||
    (mimeType === 'image/webp' &&
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP');

  if (!valid) {
    throw new BadRequestException('Image content does not match its file type');
  }
}

function validateImageBuffer(buffer: Buffer, mimeType: string) {
  const normalizedMimeType = mimeType.toLowerCase();

  if (!isAllowedMimeType(normalizedMimeType)) {
    throw new BadRequestException(
      'Only JPG, PNG, or WEBP images are supported',
    );
  }

  if (!buffer.length) {
    throw new BadRequestException('Image file cannot be empty');
  }

  if (buffer.byteLength > MAX_LISTING_IMAGE_BYTES) {
    throw new BadRequestException('Image file must be 5 MB or smaller');
  }

  assertImageSignature(buffer, normalizedMimeType);

  return normalizedMimeType;
}

function parseImageDataUrl(dataUrl: string) {
  const match = dataUrl.match(dataUrlPattern);

  if (!match?.[1] || !match[2]) {
    throw new BadRequestException(
      'Images must be uploaded as JPG, PNG, or WEBP files',
    );
  }

  const mimeType = match[1].toLowerCase();
  const base64 = match[2].replace(/\s/g, '');
  const buffer = Buffer.from(base64, 'base64');

  return {
    buffer,
    mimeType: validateImageBuffer(buffer, mimeType),
  };
}

@Injectable()
export class MediaService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(IMAGE_STORAGE_ADAPTER)
    private readonly imageStorage: ImageStorageAdapter,
  ) {}

  async uploadListingImage(
    actor: string | MediaUploadActor,
    file: UploadedImageFile | undefined,
    listingId?: string,
    uploadKey?: string,
  ) {
    if (this.imageStorage.uploadsDisabled) rejectUpload();
    if (!file?.buffer || !file.mimetype) {
      throw new BadRequestException('Choose an image file to upload');
    }

    const mimeType = validateImageBuffer(file.buffer, file.mimetype);
    const userId = typeof actor === 'string' ? actor : actor.id;

    if (listingId) {
      await this.assertCanAttachToListing(
        typeof actor === 'string' ? { id: actor } : actor,
        listingId,
      );
    }

    // A lost response must not create a second asset on retry. Scope by
    // owner and draft so separate listings can reuse the same original.
    let assetId: string | undefined;
    if (uploadKey) {
      const hash = createHash('sha256')
        .update(JSON.stringify([userId, listingId, uploadKey]))
        .update(file.buffer)
        .digest('hex');
      assetId = [
        hash.slice(0, 8),
        hash.slice(8, 12),
        '4' + hash.slice(13, 16),
        '8' + hash.slice(17, 20),
        hash.slice(20, 32),
      ].join('-');
      const existing = await this.prisma.mediaAsset.findUnique({
        where: { id: assetId },
        select: {
          id: true,
          url: true,
          uploadedById: true,
          listingId: true,
          type: true,
          mimeType: true,
          byteSize: true,
        },
      });
      if (existing) return existing;
    }
    return this.createImageAsset('listing-image', userId, {
      assetId,
      buffer: file.buffer,
      mimeType,
      originalName: file.originalname,
      listingId,
    });
  }

  async uploadAdvertisementBannerImage(
    actor: string | MediaUploadActor,
    file: UploadedImageFile | undefined,
  ) {
    if (this.imageStorage.uploadsDisabled) rejectUpload();
    if (!file?.buffer || !file.mimetype) {
      throw new BadRequestException('Choose an image file to upload');
    }

    const mimeType = validateImageBuffer(file.buffer, file.mimetype);
    const userId = typeof actor === 'string' ? actor : actor.id;

    return this.createImageAsset('advertisement-banner', userId, {
      buffer: file.buffer,
      mimeType,
      originalName: file.originalname,
    });
  }

  async createListingImageAssetFromDataUrl(
    userId: string,
    dataUrl: string,
    originalName?: string,
  ) {
    if (this.imageStorage.uploadsDisabled) rejectUpload();
    const image = parseImageDataUrl(dataUrl);

    return this.createListingImageAsset(userId, {
      ...image,
      originalName,
    });
  }

  async getOwnedListingImageAsset(userId: string, assetId: string) {
    const asset = await this.prisma.mediaAsset.findUnique({
      where: { id: assetId },
      select: {
        id: true,
        url: true,
        uploadedById: true,
        listingId: true,
        type: true,
        mimeType: true,
        byteSize: true,
      },
    });

    if (!asset) {
      throw new NotFoundException('Image asset not found');
    }

    if (asset.type !== 'IMAGE') {
      throw new BadRequestException('Only image assets can be attached');
    }

    if (asset.uploadedById !== userId) {
      throw new ForbiddenException('You can only use images you uploaded');
    }

    return asset;
  }

  async attachImagesToListing(listingId: string, assetIds: string[]) {
    const uniqueAssetIds = [...new Set(assetIds)];

    if (!uniqueAssetIds.length) {
      return;
    }

    await this.prisma.mediaAsset.updateMany({
      where: { id: { in: uniqueAssetIds } },
      data: { listingId },
    });
  }

  private async createListingImageAsset(
    userId: string,
    input: {
      buffer: Buffer;
      mimeType: ListingImageMimeType;
      originalName?: string;
      listingId?: string;
    },
  ) {
    return this.createImageAsset('listing-image', userId, input);
  }

  private async createImageAsset(
    purpose: ImageStoragePurpose,
    userId: string,
    input: {
      assetId?: string;
      buffer: Buffer;
      mimeType: ListingImageMimeType;
      originalName?: string;
      listingId?: string;
    },
  ) {
    const photo = {
      ...input,
      ...(await preparePhoto(input.buffer, input.mimeType)),
    };
    const stored =
      purpose === 'advertisement-banner'
        ? await this.imageStorage.storeAdvertisementBannerImage(photo)
        : await this.imageStorage.storeListingImage(photo);
    const metadata: Prisma.InputJsonObject = {
      storageProvider: stored.provider,
      thumbnailUrl: stored.thumbnailUrl,
      storedByteSize: photo.buffer.byteLength,
      ...(purpose === 'listing-image'
        ? { signal: await photoSignal(photo.buffer) }
        : {}),
      purpose,
      ...(input.originalName ? { originalName: input.originalName } : {}),
    };

    const data = {
      id: input.assetId,
      uploadedById: userId,
      listingId: input.listingId,
      type: 'IMAGE' as const,
      url: stored.url,
      storageKey: stored.storageKey,
      mimeType: input.mimeType,
      byteSize: input.buffer.byteLength,
      metadata,
    };
    const select = {
      id: true,
      url: true,
      uploadedById: true,
      listingId: true,
      type: true,
      mimeType: true,
      byteSize: true,
    } as const;
    if (input.assetId) {
      return this.prisma.mediaAsset.upsert({
        where: { id: input.assetId },
        create: data,
        update: { url: stored.url, metadata },
        select,
      });
    }
    return this.prisma.mediaAsset.create({ data, select });
  }

  private async assertCanAttachToListing(
    actor: MediaUploadActor,
    listingId: string,
  ) {
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
      select: { sellerId: true },
    });

    if (!listing) {
      throw new NotFoundException('Listing not found');
    }

    if (
      hasAdminPermission(actor.role, 'LISTINGS_MODERATE') ||
      listing.sellerId === actor.id
    ) {
      return;
    }

    throw new ForbiddenException('You can only attach images to your listings');
  }
}
