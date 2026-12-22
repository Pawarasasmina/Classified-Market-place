import { listingReindexInclude } from '../public-projection';
import { PrismaService } from '../../prisma/prisma.service';
import { publicListingWhere } from '../../listings/listing-visibility';
import { Injectable, Logger } from '@nestjs/common';
import { LISTINGS_CURRENT_ALIAS } from '../constants/elasticsearch-indices.constants';
import { ElasticsearchService } from '../elasticsearch.service';
import type {
  ElasticsearchGeoPoint,
  ListingSearchDocument,
} from '../elasticsearch.types';

const publicAttributes = new Set([
  'city',
  'area',
  'brand',
  'make',
  'model',
  'year',
  'condition',
  'color',
  'mileage',
  'fuelType',
  'transmission',
  'bodyType',
  'bedrooms',
  'bathrooms',
]);

type UnknownRecord = Record<string, unknown>;

@Injectable()
export class ListingsIndexer {
  private readonly logger = new Logger(ListingsIndexer.name);

  constructor(
    private readonly elasticsearchService: ElasticsearchService,
    private readonly prisma: PrismaService,
  ) {}

  async backfill(documents: { id: string }[], index = LISTINGS_CURRENT_ALIAS) {
    return this.elasticsearchService.backfill(index, documents);
  }

  async indexListing(listing: unknown): Promise<void> {
    if (
      process.env.ELASTICSEARCH_ENABLED === 'false' ||
      process.env.SEARCH_SYNC_ENABLED === 'true'
    )
      return;
    const id = this.readString(this.toRecord(listing)?.id);
    if (!id) throw new Error('Missing listing id');
    const document = await this.currentDocument(id);
    if (!document) return this.deleteListing(id);
    try {
      await this.elasticsearchService.indexDocument<ListingSearchDocument>({
        index: LISTINGS_CURRENT_ALIAS,
        id: document.id,
        document,
      });
    } catch (error) {
      this.logger.warn(
        `Failed to index listing ${document.id}: ${this.getSafeErrorMessage(error)}`,
      );
      throw error;
    }
  }

  async currentDocument(id: string) {
    const current = await this.prisma.listing.findUnique({
      where: { id, ...publicListingWhere(), seller: { deactivatedAt: null } },
      include: listingReindexInclude,
    });
    if (!current) return null;
    const listing = current;
    return this.mapListingToDocument(listing);
  }

  async deleteListing(listingId: string): Promise<void> {
    if (
      process.env.ELASTICSEARCH_ENABLED === 'false' ||
      process.env.SEARCH_SYNC_ENABLED === 'true'
    )
      return;
    const id = listingId.trim();

    if (!id) {
      throw new Error('ListingsIndexer cannot delete a listing without an id.');
    }

    try {
      await this.elasticsearchService.deleteDocument({
        index: LISTINGS_CURRENT_ALIAS,
        id,
      });
    } catch (error) {
      this.logger.warn(
        `Failed to delete listing ${id}: ${this.getSafeErrorMessage(error)}`,
      );
      throw error;
    }
  }

  mapListingToDocument(listing: unknown): ListingSearchDocument {
    const source = this.toRecord(listing);

    if (!source) {
      throw new Error('ListingsIndexer received an invalid listing payload.');
    }

    const category = this.toRecord(source.category);
    const seller = this.toRecord(source.seller);
    const sellerProfile = this.toRecord(seller?.sellerProfile);
    const attributes = this.readAttributes(source.attributes);
    const id = this.readString(source.id);

    if (!id) {
      throw new Error('ListingsIndexer cannot index a listing without an id.');
    }

    const document: ListingSearchDocument = { id };
    const title = this.readString(source.title);
    const description = this.readString(source.description);
    const categoryId =
      this.readString(source.categoryId) ?? this.readString(category?.id);
    const categorySlug =
      this.readString(source.categorySlug) ?? this.readString(category?.slug);
    const categoryName =
      this.readString(source.categoryName) ?? this.readString(category?.name);
    const basePrice =
      this.readNumber(source.basePrice) ?? this.readNumber(source.price);
    const currency = this.readString(source.currency);
    const status = this.readString(source.status);
    const location = this.readLocation(source);
    const city =
      this.readString(source.city) ?? this.readString(attributes?.city);
    const area =
      this.readString(source.area) ?? this.readString(attributes?.area);
    const sellerId =
      this.readString(source.sellerId) ?? this.readString(seller?.id);
    const sellerName = this.readSellerName(seller, source);
    const sellerVerified = this.readSellerVerified(source, seller);
    const boostRankScore = this.readBoostRankScore(source);
    const viewCount = this.readCount(source, 'viewCount', 'views');
    const favoriteCount = this.readCount(source, 'favoriteCount', 'savedBy');
    const primaryImageUrl = this.readPrimaryImageUrl(source);
    const createdAt = this.readDateString(source.createdAt);
    const updatedAt = this.readDateString(source.updatedAt);
    const expiresAt = this.readDateString(source.expiresAt);
    const suggest = this.buildSuggestInput([
      title,
      categoryName,
      sellerName,
      city,
      area,
    ]);

    this.assignIfDefined(document, 'title', title);
    this.assignIfDefined(document, 'description', description);
    this.assignIfDefined(document, 'categoryId', categoryId);
    this.assignIfDefined(document, 'categorySlug', categorySlug);
    this.assignIfDefined(document, 'categoryName', categoryName);
    this.assignIfDefined(document, 'basePrice', basePrice);
    this.assignIfDefined(document, 'currency', currency?.toUpperCase());
    this.assignIfDefined(document, 'status', status);
    this.assignIfDefined(document, 'location', location);
    this.assignIfDefined(
      document,
      'locationLabel',
      this.readString(source.location),
    );
    this.assignIfDefined(document, 'city', city);
    this.assignIfDefined(document, 'area', area);
    this.assignIfDefined(document, 'attributes', attributes);
    this.assignIfDefined(document, 'sellerId', sellerId);
    this.assignIfDefined(document, 'sellerName', sellerName);
    this.assignIfDefined(document, 'sellerVerified', sellerVerified);
    this.assignIfDefined(document, 'boostRankScore', boostRankScore);
    this.assignIfDefined(document, 'viewCount', viewCount);
    this.assignIfDefined(document, 'favoriteCount', favoriteCount);
    this.assignIfDefined(document, 'primaryImageUrl', primaryImageUrl);
    this.assignIfDefined(document, 'createdAt', createdAt);
    this.assignIfDefined(document, 'updatedAt', updatedAt);
    this.assignIfDefined(document, 'expiresAt', expiresAt);
    this.assignIfDefined(document, 'suggest', suggest);

    return document;
  }

  private assignIfDefined<TKey extends keyof ListingSearchDocument>(
    document: ListingSearchDocument,
    key: TKey,
    value: ListingSearchDocument[TKey] | undefined,
  ) {
    if (value !== undefined) {
      document[key] = value;
    }
  }

  private readSellerName(
    seller: UnknownRecord | undefined,
    source: UnknownRecord,
  ) {
    return (
      this.readString(source.sellerName) ??
      this.readString(seller?.displayName) ??
      this.readString(seller?.name) ??
      this.readString(seller?.businessName) ??
      this.readString(seller?.username)
    );
  }

  private readSellerVerified(
    source: UnknownRecord,
    seller: UnknownRecord | undefined,
  ) {
    const direct =
      this.readBoolean(source.sellerVerified) ??
      this.readBoolean(seller?.sellerVerified) ??
      this.readBoolean(seller?.businessVerified) ??
      this.readBoolean(seller?.verified);

    if (direct !== undefined) {
      return direct;
    }

    if (!seller) {
      return undefined;
    }

    const sellerProfile = this.toRecord(seller?.sellerProfile);
    const emailVerified = this.readBoolean(seller.emailVerified);
    const phoneVerified = this.readBoolean(seller.phoneVerified);
    const priorityTier = this.readString(seller?.sellerPriorityTier);
    const profileStatus = this.readString(sellerProfile?.status);
    const verifiedSellerStatus = this.readString(
      sellerProfile?.verifiedSellerStatus,
    );

    if (
      emailVerified === undefined &&
      phoneVerified === undefined &&
      priorityTier === undefined &&
      profileStatus === undefined &&
      verifiedSellerStatus === undefined
    ) {
      return undefined;
    }

    return (
      emailVerified === true ||
      phoneVerified === true ||
      priorityTier === 'VERIFIED' ||
      priorityTier === 'VIP' ||
      profileStatus === 'APPROVED' ||
      verifiedSellerStatus === 'VERIFIED'
    );
  }

  private readBoostRankScore(source: UnknownRecord) {
    return (
      this.readNumber(source.boostRankScore) ??
      this.readNumber(source.priorityScore) ??
      this.readNumber(source.boostPriority) ??
      this.readNumber(source.adminPriorityScore) ??
      0
    );
  }

  private readCount(
    source: UnknownRecord,
    directField: string,
    countRelationField: string,
  ) {
    const countRecord = this.toRecord(source._count);

    return (
      this.readInteger(source[directField]) ??
      this.readInteger(countRecord?.[countRelationField]) ??
      0
    );
  }

  private readPrimaryImageUrl(source: UnknownRecord) {
    const primaryImage = this.toRecord(source.primaryImage);
    const direct =
      this.readString(source.primaryImageUrl) ??
      this.readString(primaryImage?.url);

    if (direct) {
      return direct;
    }

    if (!Array.isArray(source.images)) {
      return undefined;
    }

    const imageRecords = source.images.flatMap((image) => {
      const imageRecord = this.toRecord(image);
      return imageRecord ? [imageRecord] : [];
    });
    const selectedImage =
      imageRecords.find((image) => image.isPrimary === true) ?? imageRecords[0];

    return this.readString(selectedImage?.url);
  }

  private readAttributes(value: unknown) {
    const attributes = this.toRecord(value);

    if (!attributes) {
      return undefined;
    }

    const documentAttributes = Object.entries(attributes).reduce<
      Record<string, string | number | boolean>
    >((result, [key, attributeValue]) => {
      const normalizedKey = key.trim();

      // Dynamic mappings still store unknown keys in _source.
      if (!publicAttributes.has(normalizedKey)) {
        return result;
      }

      const normalizedValue = this.readAttributeValue(attributeValue);

      if (normalizedValue !== undefined) {
        result[normalizedKey] = normalizedValue;
      }

      return result;
    }, {});

    return Object.keys(documentAttributes).length
      ? documentAttributes
      : undefined;
  }

  private readAttributeValue(value: unknown) {
    if (typeof value === 'string') {
      const normalized = value.trim();
      return normalized || undefined;
    }

    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : undefined;
    }

    if (typeof value === 'boolean') {
      return value;
    }

    if (typeof value === 'bigint') {
      return value.toString();
    }

    return this.readNumber(value);
  }

  private readLocation(
    source: UnknownRecord,
  ): ElasticsearchGeoPoint | undefined {
    return (
      this.readGeoPoint(source.location) ??
      this.readGeoPoint(source.geoLocation) ??
      this.readGeoPoint(source.coordinates) ??
      this.readGeoPoint(source)
    );
  }

  private readGeoPoint(value: unknown): ElasticsearchGeoPoint | undefined {
    const record = this.toRecord(value);

    if (!record) {
      return undefined;
    }

    const lat = this.readNumber(record.lat) ?? this.readNumber(record.latitude);
    const lon =
      this.readNumber(record.lon) ??
      this.readNumber(record.lng) ??
      this.readNumber(record.longitude);

    if (
      lat === undefined ||
      lon === undefined ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      return undefined;
    }

    return { lat, lon };
  }

  private buildSuggestInput(values: Array<string | undefined>) {
    const input = [
      ...new Set(values.filter((value): value is string => Boolean(value))),
    ];

    if (!input.length) {
      return undefined;
    }

    return { input };
  }

  private readString(value: unknown): string | undefined {
    if (typeof value === 'string') {
      const normalized = value.trim();
      return normalized || undefined;
    }

    if (typeof value === 'number') {
      return Number.isFinite(value) ? value.toString() : undefined;
    }

    if (typeof value === 'bigint') {
      return value.toString();
    }

    return undefined;
  }

  private readBoolean(value: unknown): boolean | undefined {
    return typeof value === 'boolean' ? value : undefined;
  }

  private readInteger(value: unknown): number | undefined {
    const numberValue = this.readNumber(value);

    return numberValue === undefined ? undefined : Math.trunc(numberValue);
  }

  private readNumber(value: unknown): number | undefined {
    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : undefined;
    }

    if (typeof value === 'bigint') {
      const numberValue = Number(value);
      return Number.isSafeInteger(numberValue) ? numberValue : undefined;
    }

    if (typeof value === 'string' && value.trim()) {
      const numberValue = Number(value);
      return Number.isFinite(numberValue) ? numberValue : undefined;
    }

    if (this.hasToNumber(value)) {
      const numberValue = value.toNumber();
      return typeof numberValue === 'number' && Number.isFinite(numberValue)
        ? numberValue
        : undefined;
    }

    return undefined;
  }

  private readDateString(value: unknown): string | undefined {
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
    }

    if (typeof value === 'string' || typeof value === 'number') {
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
    }

    return undefined;
  }

  private toRecord(value: unknown): UnknownRecord | undefined {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as UnknownRecord)
      : undefined;
  }

  private hasToNumber(value: unknown): value is { toNumber: () => unknown } {
    const record = this.toRecord(value);

    return typeof record?.toNumber === 'function';
  }

  private getSafeErrorMessage(error: unknown) {
    if (error instanceof Error) {
      return error.message.replace(/\/\/([^/@\s]+)@/g, '//[redacted]@');
    }

    return 'Unknown Elasticsearch error';
  }
}
