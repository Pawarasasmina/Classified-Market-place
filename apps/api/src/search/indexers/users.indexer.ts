import { userReindexSelect } from '../public-projection';
import { publicListingWhere } from '../../listings/listing-visibility';
import { PrismaService } from '../../prisma/prisma.service';
import { Injectable, Logger } from '@nestjs/common';
import { USERS_CURRENT_ALIAS } from '../constants/elasticsearch-indices.constants';
import { ElasticsearchService } from '../elasticsearch.service';
import type {
  ElasticsearchGeoPoint,
  UserSearchDocument,
} from '../elasticsearch.types';

type UnknownRecord = Record<string, unknown>;

@Injectable()
export class UsersIndexer {
  private readonly logger = new Logger(UsersIndexer.name);

  constructor(
    private readonly elasticsearchService: ElasticsearchService,
    private readonly prisma: PrismaService,
  ) {}

  async backfill(documents: { id: string }[], index = USERS_CURRENT_ALIAS) {
    return this.elasticsearchService.backfill(index, documents);
  }

  async indexUser(user: unknown): Promise<void> {
    if (
      process.env.ELASTICSEARCH_ENABLED === 'false' ||
      process.env.SEARCH_SYNC_ENABLED === 'true'
    )
      return;
    const id = this.readString(this.toRecord(user)?.id);
    if (!id) throw new Error('Missing user id');
    const document = await this.currentDocument(id);
    if (!document) return this.deleteUser(id);
    try {
      await this.elasticsearchService.indexDocument<UserSearchDocument>({
        index: USERS_CURRENT_ALIAS,
        id: document.id,
        document,
      });
    } catch (error) {
      this.logger.warn(
        `Failed to index user ${document.id}: ${this.getSafeErrorMessage(error)}`,
      );
      throw error;
    }
  }

  async currentDocument(id: string) {
    const current = await this.prisma.user.findUnique({
      where: { id, deactivatedAt: null, role: 'USER' },
      select: userReindexSelect,
    });
    if (!current) return null;
    const [count, rating, totalReviews] = await Promise.all([
      this.prisma.listing.count({
        where: { sellerId: id, ...publicListingWhere() },
      }),
      this.prisma.sellerRating.aggregate({
        where: { sellerId: id },
        _avg: { stars: true },
      }),
      this.prisma.sellerRating.count({
        where: {
          sellerId: id,
          review: { not: null },
          reviewStatus: 'APPROVED',
        },
      }),
    ]);
    const user = {
      ...current,
      totalListings: count,
      activeListings: count,
      averageRating:
        rating._avg.stars == null
          ? undefined
          : Number(rating._avg.stars.toFixed(1)),
      totalReviews,
    };
    return this.mapUserToDocument(user);
  }

  async deleteUser(userId: string): Promise<void> {
    if (
      process.env.ELASTICSEARCH_ENABLED === 'false' ||
      process.env.SEARCH_SYNC_ENABLED === 'true'
    )
      return;
    const id = userId.trim();

    if (!id) {
      throw new Error('UsersIndexer cannot delete a user without an id.');
    }

    try {
      await this.elasticsearchService.deleteDocument({
        index: USERS_CURRENT_ALIAS,
        id,
      });
    } catch (error) {
      this.logger.warn(
        `Failed to delete user ${id}: ${this.getSafeErrorMessage(error)}`,
      );
      throw error;
    }
  }

  mapUserToDocument(user: unknown): UserSearchDocument {
    const source = this.toRecord(user);

    if (!source) {
      throw new Error('UsersIndexer received an invalid user payload.');
    }

    const id = this.readString(source.id);

    if (!id) {
      throw new Error('UsersIndexer cannot index a user without an id.');
    }

    const sellerProfile = this.toRecord(source.sellerProfile);
    const countRecord = this.toRecord(source._count);
    const listings = Array.isArray(source.listings) ? source.listings : [];
    const displayName =
      this.readString(source.displayName) ?? this.readString(source.name);
    const username = this.readString(source.username);
    const role = this.readString(source.role);
    const accountType = this.readAccountType(source, sellerProfile, role);
    const businessName = this.readString(source.businessName);
    const businessCategory = this.readString(source.businessCategory);
    const city = this.readString(source.city);
    const area = this.readString(source.area);
    const averageRating =
      this.readNumber(source.averageRating) ??
      this.readNumber(source.ratingAverage) ??
      this.readNumber(this.toRecord(source.sellerRatingSummary)?.averageRating);
    const totalReviews =
      this.readInteger(source.totalReviews) ??
      this.readInteger(source.reviewCount) ??
      this.readInteger(countRecord?.sellerRatingsReceived);
    const totalListings =
      this.readInteger(source.totalListings) ??
      this.readInteger(countRecord?.listings) ??
      this.countListings(listings);
    const activeListings =
      this.readInteger(source.activeListings) ??
      this.countListingsByStatus(listings, 'ACTIVE');
    const suggest = this.buildSuggestInput([
      displayName,
      username,
      businessName,
      businessCategory,
      city,
      area,
    ]);
    const document: UserSearchDocument = { id };

    this.assignIfDefined(document, 'displayName', displayName);
    this.assignIfDefined(document, 'username', username);
    this.assignIfDefined(document, 'role', role);
    this.assignIfDefined(document, 'accountType', accountType);
    this.assignIfDefined(
      document,
      'businessVerified',
      this.readBusinessVerified(source, sellerProfile),
    );
    this.assignIfDefined(
      document,
      'reputationScore',
      this.readInteger(source.reputationScore) ?? 0,
    );
    this.assignIfDefined(document, 'averageRating', averageRating);
    this.assignIfDefined(document, 'totalReviews', totalReviews);
    this.assignIfDefined(document, 'totalListings', totalListings);
    this.assignIfDefined(document, 'activeListings', activeListings);
    this.assignIfDefined(document, 'location', this.readLocation(source));
    this.assignIfDefined(document, 'city', city);
    this.assignIfDefined(document, 'area', area);
    this.assignIfDefined(
      document,
      'profileImageUrl',
      this.readString(source.profileImageUrl) ??
        this.readString(source.avatarUrl),
    );
    this.assignIfDefined(document, 'businessName', businessName);
    this.assignIfDefined(document, 'businessCategory', businessCategory);
    this.assignIfDefined(
      document,
      'createdAt',
      this.readDateString(source.createdAt),
    );
    this.assignIfDefined(
      document,
      'updatedAt',
      this.readDateString(source.updatedAt),
    );
    this.assignIfDefined(document, 'suggest', suggest);

    return document;
  }

  private assignIfDefined<TKey extends keyof UserSearchDocument>(
    document: UserSearchDocument,
    key: TKey,
    value: UserSearchDocument[TKey] | undefined,
  ) {
    if (value !== undefined) {
      document[key] = value;
    }
  }

  private readAccountType(
    source: UnknownRecord,
    sellerProfile: UnknownRecord | undefined,
    role: string | undefined,
  ) {
    return (
      this.readString(source.accountType) ??
      (sellerProfile ? 'SELLER' : undefined) ??
      (role?.toUpperCase() === 'ADMIN' ? 'ADMIN' : 'CUSTOMER')
    );
  }

  private readBusinessVerified(
    source: UnknownRecord,
    sellerProfile: UnknownRecord | undefined,
  ) {
    const direct =
      this.readBoolean(source.businessVerified) ??
      this.readBoolean(source.verifiedBusiness);

    if (direct !== undefined) {
      return direct;
    }

    return this.readString(sellerProfile?.verifiedSellerStatus) === 'VERIFIED';
  }

  private countListings(listings: unknown[]) {
    return listings.length ? listings.length : undefined;
  }

  private countListingsByStatus(listings: unknown[], status: string) {
    if (!listings.length) {
      return undefined;
    }

    return listings.filter((listing) => {
      const listingRecord = this.toRecord(listing);
      return this.readString(listingRecord?.status) === status;
    }).length;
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
