import { Provider, ServiceUnavailableException } from '@nestjs/common';
import {
  IMAGE_STORAGE_ADAPTER,
  ImageStorageAdapter,
} from './image-storage.adapter';
import { LocalImageStorageAdapter } from './local-image-storage.adapter';

import { S3ImageStorageAdapter } from './s3-storage';
export const LOCAL_IMAGE_STORAGE_DRIVER = 'local';

type ImageStorageDriver = typeof LOCAL_IMAGE_STORAGE_DRIVER | 's3' | 'disabled';

export function rejectUpload(): never {
  throw new ServiceUnavailableException(
    'New image uploads are temporarily disabled',
  );
}

export const disabledImageStorage: ImageStorageAdapter = {
  uploadsDisabled: true,
  storeListingImage: rejectUpload,
  storeAdvertisementBannerImage: rejectUpload,
};

export function getImageStorageDriver(): ImageStorageDriver {
  const driver = (
    process.env.MEDIA_STORAGE_DRIVER ??
    process.env.IMAGE_STORAGE_DRIVER ??
    LOCAL_IMAGE_STORAGE_DRIVER
  ).toLowerCase();

  if (driver === 'disabled') return driver;
  if (driver === 's3') return driver;
  if (process.env.NODE_ENV === 'production')
    throw new Error(
      'Production media requires MEDIA_STORAGE_DRIVER=s3 or disabled',
    );
  if (driver === LOCAL_IMAGE_STORAGE_DRIVER) {
    return LOCAL_IMAGE_STORAGE_DRIVER;
  }

  throw new Error(
    `Unsupported image storage driver "${driver}". Supported drivers: local, s3, disabled.`,
  );
}

export const imageStorageAdapterProvider: Provider<ImageStorageAdapter> = {
  provide: IMAGE_STORAGE_ADAPTER,
  inject: [LocalImageStorageAdapter],
  useFactory: (localStorage: LocalImageStorageAdapter) => {
    switch (getImageStorageDriver()) {
      case 'disabled':
        return disabledImageStorage;
      case 's3':
        return new S3ImageStorageAdapter();
      case LOCAL_IMAGE_STORAGE_DRIVER:
        return localStorage;
    }
  },
};
