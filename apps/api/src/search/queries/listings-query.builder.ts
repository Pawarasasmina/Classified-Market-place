import type {
  QueryDslQueryContainer,
  SearchRequest,
  SortCombinations,
} from '@elastic/elasticsearch/lib/api/types';
import { ListingStatus } from '@prisma/client';
import { LISTINGS_CURRENT_ALIAS } from '../constants/elasticsearch-indices.constants';
import {
  SearchListingsDto,
  SearchListingsSortBy,
} from '../dto/search-listings.dto';

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;

export function buildListingsSearchQuery(
  dto: SearchListingsDto,
): SearchRequest {
  const page = dto.page ?? DEFAULT_PAGE;
  const limit = dto.limit ?? DEFAULT_LIMIT;
  const from = (page - 1) * limit;
  const boolQuery = buildBoolQuery(dto);

  return {
    index: LISTINGS_CURRENT_ALIAS,
    from,
    size: limit,
    query: {
      function_score: {
        query: boolQuery,
        score_mode: 'sum',
        boost_mode: 'sum',
        functions: [
          {
            filter: {
              term: {
                sellerVerified: true,
              },
            },
            weight: 1.1,
          },
          {
            field_value_factor: {
              field: 'boostRankScore',
              factor: 1,
              modifier: 'none',
              missing: 0,
            },
          },
        ],
      },
    },
    sort: buildListingsSort(dto),
  };
}

function buildBoolQuery(dto: SearchListingsDto): QueryDslQueryContainer {
  const must: QueryDslQueryContainer[] = [buildKeywordQuery(dto.q)];
  const filter = buildFilters(dto);

  return {
    bool: {
      must,
      filter,
    },
  };
}

function buildKeywordQuery(q: string | undefined): QueryDslQueryContainer {
  const query = q?.trim();

  if (!query) {
    return {
      match_all: {},
    };
  }

  return {
    multi_match: {
      query,
      fields: ['title^3', 'description', 'categoryName^2', 'sellerName'],
      fuzziness: 'AUTO',
      operator: 'and',
    },
  };
}

function buildFilters(dto: SearchListingsDto): QueryDslQueryContainer[] {
  const filters: QueryDslQueryContainer[] = [
    {
      term: {
        status: dto.status ?? ListingStatus.ACTIVE,
      },
    },
  ];

  addTermFilter(filters, 'categoryId', dto.categoryId);
  addTermFilter(filters, 'categorySlug', dto.categorySlug);
  addTermFilter(filters, 'sellerId', dto.sellerId);
  addTermFilter(filters, 'city', dto.city);
  addTermFilter(filters, 'area', dto.area);
  addTermFilter(filters, 'currency', dto.currency);

  const priceRange = buildPriceRange(dto);
  if (priceRange) {
    filters.push(priceRange);
  }

  const locationRadius = buildLocationRadiusFilter(dto);
  if (locationRadius) {
    filters.push(locationRadius);
  }

  return filters;
}

function addTermFilter(
  filters: QueryDslQueryContainer[],
  field: string,
  value: string | undefined,
) {
  if (!value) {
    return;
  }

  filters.push({
    term: {
      [field]: value,
    },
  });
}

function buildPriceRange(
  dto: SearchListingsDto,
): QueryDslQueryContainer | undefined {
  if (dto.minPrice === undefined && dto.maxPrice === undefined) {
    return undefined;
  }

  return {
    range: {
      basePrice: {
        ...(dto.minPrice !== undefined ? { gte: dto.minPrice } : {}),
        ...(dto.maxPrice !== undefined ? { lte: dto.maxPrice } : {}),
      },
    },
  };
}

function buildLocationRadiusFilter(
  dto: SearchListingsDto,
): QueryDslQueryContainer | undefined {
  if (
    dto.lat === undefined ||
    dto.lon === undefined ||
    dto.radiusKm === undefined
  ) {
    return undefined;
  }

  return {
    geo_distance: {
      distance: `${dto.radiusKm}km`,
      location: {
        lat: dto.lat,
        lon: dto.lon,
      },
    },
  };
}

function buildListingsSort(dto: SearchListingsDto): SortCombinations[] {
  switch (dto.sortBy ?? SearchListingsSortBy.RELEVANCE) {
    case SearchListingsSortBy.NEWEST:
      return [{ createdAt: 'desc' }];
    case SearchListingsSortBy.OLDEST:
      return [{ createdAt: 'asc' }];
    case SearchListingsSortBy.PRICE_LOW:
      return [{ basePrice: 'asc' }];
    case SearchListingsSortBy.PRICE_HIGH:
      return [{ basePrice: 'desc' }];
    case SearchListingsSortBy.DISTANCE:
      if (dto.lat !== undefined && dto.lon !== undefined) {
        return [
          {
            _geo_distance: {
              location: {
                lat: dto.lat,
                lon: dto.lon,
              },
              order: 'asc',
              unit: 'km',
            },
          },
        ];
      }

      return buildRelevanceSort();
    case SearchListingsSortBy.BOOST:
      return [{ boostRankScore: 'desc' }, { createdAt: 'desc' }];
    case SearchListingsSortBy.VIEWS:
      return [{ viewCount: 'desc' }, { createdAt: 'desc' }];
    case SearchListingsSortBy.FAVORITES:
      return [{ favoriteCount: 'desc' }, { createdAt: 'desc' }];
    case SearchListingsSortBy.RELEVANCE:
    default:
      return buildRelevanceSort();
  }
}

function buildRelevanceSort(): SortCombinations[] {
  return [
    { _score: { order: 'desc' } },
    { boostRankScore: 'desc' },
    { createdAt: 'desc' },
  ];
}
