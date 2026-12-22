import { ListingImageMimeType } from './media.constants';

export const IMAGE_STORAGE_ADAPTER = Symbol('IMAGE_STORAGE_ADAPTER');

export type StoreImageInput = {
  assetId?: string;
  buffer: Buffer;
  thumbnail: Buffer;
  mimeType: ListingImageMimeType;
  originalName?: string;
};

export type StoredImage = {
  url: string;
  thumbnailUrl?: string;
  storageKey: string;
  provider: string;
};

export interface ImageStorageAdapter {
  readonly uploadsDisabled?: boolean;
  storeListingImage(input: StoreImageInput): Promise<StoredImage>;
  storeAdvertisementBannerImage(input: StoreImageInput): Promise<StoredImage>;
}
