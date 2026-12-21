import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type {
  QueryDslQueryContainer,
  SearchRequest,
} from '@elastic/elasticsearch/lib/api/types';
import {
  LISTINGS_CURRENT_ALIAS,
  USERS_CURRENT_ALIAS,
} from './constants/elasticsearch-indices.constants';
import {
  AutocompleteQueryDto,
  AutocompleteType,
} from './dto/autocomplete-query.dto';
import { SearchListingsDto } from './dto/search-listings.dto';
import { SearchUsersDto } from './dto/search-users.dto';
import {
  ElasticsearchHealthStatus,
  ElasticsearchService,
} from './elasticsearch.service';
import { buildListingsSearchQuery } from './queries/listings-query.builder';
import { buildUsersSearchQuery } from './queries/users-query.builder';
import { PrismaService } from '../prisma/prisma.service';

export type SearchModuleStatus = {
  module: 'search';
  status: 'ready';
};

export type SearchHealthStatus = {
  status: 'ok';
  elasticsearch: true;
  cluster: {
    status: ElasticsearchHealthStatus;
  };
  aliases: {
    [LISTINGS_CURRENT_ALIAS]: boolean;
    [USERS_CURRENT_ALIAS]: boolean;
  };
  timestamp: string;
};

type ListingSearchDocument = {
  id?: string;
  title?: string;
  description?: string;
  categoryId?: string;
  categorySlug?: string;
  categoryName?: string;
  basePrice?: number;
  currency?: string;
  status?: string;
  city?: string;
  area?: string;
  sellerId?: string;
  sellerName?: string;
  primaryImageUrl?: string;
  createdAt?: string;
};

export type ListingSearchItem = ListingSearchDocument & {
  _score?: number;
};

export type ListingSearchResponse = {
  data: ListingSearchItem[];
  meta: {
    total: number;
    page: number;
    limit: number;
    hasMore: boolean;
  };
};

type UserSearchDocument = {
  id?: string;
  displayName?: string;
  username?: string;
  role?: string;
  accountType?: string;
  kycStatus?: string;
  kycLevel?: number;
  phoneVerified?: boolean;
  emailVerified?: boolean;
  businessVerified?: boolean;
  reputationScore?: number;
  averageRating?: number;
  totalReviews?: number;
  totalListings?: number;
  activeListings?: number;
  city?: string;
  area?: string;
  profileImageUrl?: string;
  businessName?: string;
  businessCategory?: string;
  createdAt?: string;
  lastActiveAt?: string;
};

export type UserSearchItem = UserSearchDocument & {
  _score?: number;
};

export type UserSearchResponse = {
  data: UserSearchItem[];
  meta: {
    total: number;
    page: number;
    limit: number;
    hasMore: boolean;
  };
};

type AutocompleteSuggestionType = 'listing' | 'user';

export type AutocompleteSuggestion = {
  type: AutocompleteSuggestionType;
  id?: string;
  label?: string;
  subtitle?: string;
  metadata: Record<string, boolean | string | undefined>;
  _score?: number;
};

export type AutocompleteResponse = {
  data: AutocompleteSuggestion[];
  meta: {
    query: string;
    type: AutocompleteType;
    limit: number;
  };
};

@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);

  constructor(
    private readonly elasticsearchService: ElasticsearchService,
    private readonly prisma: PrismaService,
  ) {}

  private async deletedUserIds(ids: Array<string | undefined>) {
    const users = await this.prisma.user.findMany({
      where: {
        id: { in: ids.filter((id): id is string => Boolean(id)) },
        deactivatedAt: { not: null },
      },
      select: { id: true },
    });
    return new Set(users.map((user) => user.id));
  }

  getStatus(): SearchModuleStatus {
    return {
      module: 'search',
      status: 'ready',
    };
  }

  async getHealth(): Promise<SearchHealthStatus> {
    try {
      const isAvailable = await this.elasticsearchService.isAvailable();

      if (!isAvailable) {
        throw new ServiceUnavailableException(
          'Elasticsearch is currently unavailable',
        );
      }

      const [clusterStatus, listingsAliasExists, usersAliasExists] =
        await Promise.all([
          this.elasticsearchService.getClusterHealthStatus(),
          this.elasticsearchService.aliasExists(LISTINGS_CURRENT_ALIAS),
          this.elasticsearchService.aliasExists(USERS_CURRENT_ALIAS),
        ]);

      return {
        status: 'ok',
        elasticsearch: true,
        cluster: {
          status: clusterStatus,
        },
        aliases: {
          [LISTINGS_CURRENT_ALIAS]: listingsAliasExists,
          [USERS_CURRENT_ALIAS]: usersAliasExists,
        },
        timestamp: new Date().toISOString(),
      };
    } catch (error) {
      this.logger.warn(
        `Search health check failed: ${this.getSafeErrorMessage(error)}`,
      );

      throw new ServiceUnavailableException(
        'Elasticsearch is currently unavailable',
      );
    }
  }

  async autocomplete(dto: AutocompleteQueryDto): Promise<AutocompleteResponse> {
    const query = dto.q.trim();
    const type = dto.type ?? AutocompleteType.ALL;
    const limit = dto.limit ?? 10;

    try {
      const searches: Promise<AutocompleteSuggestion[]>[] = [];

      if (type === AutocompleteType.LISTINGS || type === AutocompleteType.ALL) {
        searches.push(this.autocompleteListings(dto, query, limit));
      }

      if (type === AutocompleteType.USERS || type === AutocompleteType.ALL) {
        searches.push(this.autocompleteUsers(dto, query, limit));
      }

      const data = (await Promise.all(searches))
        .flat()
        .sort((first, second) => (second._score ?? 0) - (first._score ?? 0))
        .slice(0, limit);

      return {
        data,
        meta: {
          query,
          type,
          limit,
        },
      };
    } catch (error) {
      this.logger.warn(
        `Autocomplete failed: ${this.getSafeErrorMessage(error)}`,
      );

      throw new ServiceUnavailableException(
        'Autocomplete is currently unavailable',
      );
    }
  }

  async searchListings(dto: SearchListingsDto): Promise<ListingSearchResponse> {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;

    try {
      const query = buildListingsSearchQuery(dto);
      const response =
        await this.elasticsearchService.search<ListingSearchDocument>(query);
      const total = this.getTotalHits(response.hits.total);
      const deleted = await this.deletedUserIds(
        response.hits.hits.map((hit) => hit._source?.sellerId),
      );
      const data = response.hits.hits
        .filter((hit) => !deleted.has(hit._source?.sellerId ?? ''))
        .map((hit) =>
          this.normalizeListingHit(hit._source, hit._id, hit._score),
        );

      return {
        data,
        meta: {
          total,
          page,
          limit,
          hasMore: page * limit < total,
        },
      };
    } catch (error) {
      this.logger.warn(
        `Listing search failed: ${this.getSafeErrorMessage(error)}`,
      );

      throw new ServiceUnavailableException(
        'Listing search is currently unavailable',
      );
    }
  }

  async searchUsers(dto: SearchUsersDto): Promise<UserSearchResponse> {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;

    try {
      const query = buildUsersSearchQuery(dto);
      const response =
        await this.elasticsearchService.search<UserSearchDocument>(query);
      const total = this.getTotalHits(response.hits.total);
      const deleted = await this.deletedUserIds(
        response.hits.hits.map((hit) => hit._source?.id ?? hit._id),
      );
      const data = await this.attachPublicRatingSummaries(
        response.hits.hits
          .filter((hit) => !deleted.has(hit._source?.id ?? hit._id ?? ''))
          .map((hit) =>
            this.normalizeUserHit(hit._source, hit._id, hit._score),
          ),
      );

      return {
        data,
        meta: {
          total,
          page,
          limit,
          hasMore: page * limit < total,
        },
      };
    } catch (error) {
      this.logger.warn(
        `User search failed: ${this.getSafeErrorMessage(error)}`,
      );

      throw new ServiceUnavailableException(
        'User search is currently unavailable',
      );
    }
  }

  private async attachPublicRatingSummaries<T extends { id?: string }>(
    users: T[],
  ) {
    if (!users.length) return users;
    const rows = this.prisma.sellerRating?.groupBy
      ? await this.prisma.sellerRating.groupBy({
          by: ['sellerId'],
          where: {
            sellerId: {
              in: users.flatMap((user) => (user.id ? [user.id] : [])),
            },
            reviewStatus: 'APPROVED',
          },
          _avg: { stars: true },
          _count: { review: true },
        })
      : [];
    const summaries = new Map(rows.map((row) => [row.sellerId, row]));
    return users.map((user) => {
      const row = user.id ? summaries.get(user.id) : undefined;
      return {
        ...user,
        averageRating:
          row?._avg.stars == null
            ? undefined
            : Number(row._avg.stars.toFixed(1)),
        totalReviews: row?._count.review ?? 0,
        reputationScore:
          row?._avg.stars == null ? 0 : Math.round(row._avg.stars * 20),
      };
    });
  }

  private getSafeErrorMessage(error: unknown) {
    if (error instanceof Error) {
      return error.message.replace(/\/\/([^/@\s]+)@/g, '//[redacted]@');
    }

    return 'Unknown Elasticsearch error';
  }

  private getTotalHits(total: number | { value: number } | undefined) {
    if (typeof total === 'number') {
      return total;
    }

    return total?.value ?? 0;
  }

  private async autocompleteListings(
    dto: AutocompleteQueryDto,
    query: string,
    limit: number,
  ): Promise<AutocompleteSuggestion[]> {
    const response =
      await this.elasticsearchService.search<ListingSearchDocument>(
        this.buildListingsAutocompleteQuery(dto, query, limit),
      );

    const deleted = await this.deletedUserIds(
      response.hits.hits.map((hit) => hit._source?.sellerId),
    );
    return response.hits.hits
      .filter((hit) => !deleted.has(hit._source?.sellerId ?? ''))
      .map((hit) =>
        this.normalizeListingSuggestion(hit._source, hit._id, hit._score),
      );
  }

  private async autocompleteUsers(
    dto: AutocompleteQueryDto,
    query: string,
    limit: number,
  ): Promise<AutocompleteSuggestion[]> {
    const response = await this.elasticsearchService.search<UserSearchDocument>(
      this.buildUsersAutocompleteQuery(dto, query, limit),
    );

    const deleted = await this.deletedUserIds(
      response.hits.hits.map((hit) => hit._source?.id ?? hit._id),
    );
    return response.hits.hits
      .filter((hit) => !deleted.has(hit._source?.id ?? hit._id ?? ''))
      .map((hit) =>
        this.normalizeUserSuggestion(hit._source, hit._id, hit._score),
      );
  }

  private buildListingsAutocompleteQuery(
    dto: AutocompleteQueryDto,
    query: string,
    limit: number,
  ): SearchRequest {
    const filters = this.buildAutocompleteFilters({
      categoryId: dto.categoryId,
      city: dto.city,
    });

    return {
      index: LISTINGS_CURRENT_ALIAS,
      size: limit,
      query: {
        bool: {
          should: [
            {
              multi_match: {
                query,
                type: 'bool_prefix',
                fields: [
                  'title^4',
                  'title.suggest_text^4',
                  'title.suggest_text._2gram^3',
                  'title.suggest_text._3gram^2',
                  'categoryName^2',
                  'sellerName',
                ],
              },
            },
            { prefix: { city: query } },
            { prefix: { area: query } },
          ],
          minimum_should_match: 1,
          ...(filters.length > 0 ? { filter: filters } : {}),
        },
      },
    };
  }

  private buildUsersAutocompleteQuery(
    dto: AutocompleteQueryDto,
    query: string,
    limit: number,
  ): SearchRequest {
    const filters = this.buildAutocompleteFilters({
      city: dto.city,
    });

    return {
      index: USERS_CURRENT_ALIAS,
      size: limit,
      query: {
        bool: {
          should: [
            {
              multi_match: {
                query,
                type: 'bool_prefix',
                fields: [
                  'displayName^4',
                  'displayName.suggest_text^4',
                  'displayName.suggest_text._2gram^3',
                  'displayName.suggest_text._3gram^2',
                  'businessName^3',
                  'businessName.suggest_text^3',
                  'businessName.suggest_text._2gram^2',
                  'businessName.suggest_text._3gram',
                  'username^2',
                ],
              },
            },
            { prefix: { city: query } },
            { prefix: { area: query } },
          ],
          minimum_should_match: 1,
          ...(filters.length > 0 ? { filter: filters } : {}),
        },
      },
    };
  }

  private buildAutocompleteFilters(
    values: Record<string, string | undefined>,
  ): QueryDslQueryContainer[] {
    return Object.entries(values).flatMap(([field, value]) =>
      value ? [{ term: { [field]: value } }] : [],
    );
  }

  private normalizeListingHit(
    source: ListingSearchDocument | undefined,
    fallbackId: string | undefined,
    score: number | null | undefined,
  ): ListingSearchItem {
    const listing = source ?? {};

    return {
      id: listing.id ?? fallbackId,
      title: listing.title,
      description: listing.description,
      categoryId: listing.categoryId,
      categorySlug: listing.categorySlug,
      categoryName: listing.categoryName,
      basePrice: listing.basePrice,
      currency: listing.currency,
      status: listing.status,
      city: listing.city,
      area: listing.area,
      sellerId: listing.sellerId,
      sellerName: listing.sellerName,
      primaryImageUrl: listing.primaryImageUrl,
      createdAt: listing.createdAt,
      ...(typeof score === 'number' ? { _score: score } : {}),
    };
  }

  private normalizeListingSuggestion(
    source: ListingSearchDocument | undefined,
    fallbackId: string | undefined,
    score: number | null | undefined,
  ): AutocompleteSuggestion {
    const listing = source ?? {};

    return {
      type: 'listing',
      id: listing.id ?? fallbackId,
      label: listing.title,
      subtitle: [listing.categoryName, listing.city]
        .filter(Boolean)
        .join(' - '),
      metadata: {
        categoryId: listing.categoryId,
        city: listing.city,
      },
      ...(typeof score === 'number' ? { _score: score } : {}),
    };
  }

  private normalizeUserHit(
    source: UserSearchDocument | undefined,
    fallbackId: string | undefined,
    score: number | null | undefined,
  ): UserSearchItem {
    const user = source ?? {};

    return {
      id: user.id ?? fallbackId,
      displayName: user.displayName,
      username: user.username,
      role: user.role,
      accountType: user.accountType,
      kycStatus: user.kycStatus,
      kycLevel: user.kycLevel,
      phoneVerified: user.phoneVerified,
      emailVerified: user.emailVerified,
      businessVerified: user.businessVerified,
      reputationScore: user.reputationScore,
      averageRating: user.averageRating,
      totalReviews: user.totalReviews,
      totalListings: user.totalListings,
      activeListings: user.activeListings,
      city: user.city,
      area: user.area,
      profileImageUrl: user.profileImageUrl,
      businessName: user.businessName,
      businessCategory: user.businessCategory,
      createdAt: user.createdAt,
      lastActiveAt: user.lastActiveAt,
      ...(typeof score === 'number' ? { _score: score } : {}),
    };
  }

  private normalizeUserSuggestion(
    source: UserSearchDocument | undefined,
    fallbackId: string | undefined,
    score: number | null | undefined,
  ): AutocompleteSuggestion {
    const user = source ?? {};

    return {
      type: 'user',
      id: user.id ?? fallbackId,
      label: user.businessName ?? user.displayName ?? user.username,
      subtitle: [user.role, user.city].filter(Boolean).join(' - '),
      metadata: {
        role: user.role,
        businessVerified: user.businessVerified,
      },
      ...(typeof score === 'number' ? { _score: score } : {}),
    };
  }
}
