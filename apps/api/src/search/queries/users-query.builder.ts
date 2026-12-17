import type { estypes } from '@elastic/elasticsearch';
import { USERS_CURRENT_ALIAS } from '../constants/elasticsearch-indices.constants';
import { SearchUsersDto, SearchUsersSortBy } from '../dto/search-users.dto';

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;

export function buildUsersSearchQuery(
  dto: SearchUsersDto,
): estypes.SearchRequest {
  const page = dto.page ?? DEFAULT_PAGE;
  const limit = dto.limit ?? DEFAULT_LIMIT;
  const from = (page - 1) * limit;

  return {
    index: USERS_CURRENT_ALIAS,
    from,
    size: limit,
    query: buildBoolQuery(dto),
    sort: buildUsersSort(dto),
  };
}

function buildBoolQuery(dto: SearchUsersDto): estypes.QueryDslQueryContainer {
  return {
    bool: {
      must: [buildKeywordQuery(dto.q)],
      filter: buildFilters(dto),
    },
  };
}

function buildKeywordQuery(
  q: string | undefined,
): estypes.QueryDslQueryContainer {
  const query = q?.trim();

  if (!query) {
    return {
      match_all: {},
    };
  }

  return {
    multi_match: {
      query,
      fields: ['displayName^3', 'businessName^2', 'username'],
      fuzziness: 'AUTO',
      operator: 'and',
    },
  };
}

function buildFilters(dto: SearchUsersDto): estypes.QueryDslQueryContainer[] {
  const filters: estypes.QueryDslQueryContainer[] = [];

  addTermFilter(filters, 'role', dto.role);
  addTermFilter(filters, 'accountType', dto.accountType);
  addTermFilter(filters, 'kycStatus', dto.kycStatus);
  addTermFilter(filters, 'kycLevel', dto.kycLevel);
  addTermFilter(filters, 'phoneVerified', dto.phoneVerified);
  addTermFilter(filters, 'emailVerified', dto.emailVerified);
  addTermFilter(filters, 'businessVerified', dto.businessVerified);
  addTermFilter(filters, 'city', dto.city);
  addTermFilter(filters, 'area', dto.area);
  addTermFilter(filters, 'businessCategory', dto.businessCategory);

  const reputationRange = buildMinimumRange(
    'reputationScore',
    dto.minReputationScore,
  );
  if (reputationRange) {
    filters.push(reputationRange);
  }

  const ratingRange = buildMinimumRange('averageRating', dto.minAverageRating);
  if (ratingRange) {
    filters.push(ratingRange);
  }

  const locationRadius = buildLocationRadiusFilter(dto);
  if (locationRadius) {
    filters.push(locationRadius);
  }

  return filters;
}

function addTermFilter(
  filters: estypes.QueryDslQueryContainer[],
  field: string,
  value: boolean | number | string | undefined,
) {
  if (value === undefined) {
    return;
  }

  filters.push({
    term: {
      [field]: value,
    },
  });
}

function buildMinimumRange(
  field: string,
  minimum: number | undefined,
): estypes.QueryDslQueryContainer | undefined {
  if (minimum === undefined) {
    return undefined;
  }

  return {
    range: {
      [field]: {
        gte: minimum,
      },
    },
  };
}

function buildLocationRadiusFilter(
  dto: SearchUsersDto,
): estypes.QueryDslQueryContainer | undefined {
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

function buildUsersSort(dto: SearchUsersDto): estypes.SortCombinations[] {
  switch (dto.sortBy ?? SearchUsersSortBy.RELEVANCE) {
    case SearchUsersSortBy.NEWEST:
      return [{ createdAt: 'desc' }];
    case SearchUsersSortBy.REPUTATION:
      return [{ reputationScore: 'desc' }, { createdAt: 'desc' }];
    case SearchUsersSortBy.RATING:
      return [{ averageRating: 'desc' }, { totalReviews: 'desc' }];
    case SearchUsersSortBy.TOTAL_REVIEWS:
      return [{ totalReviews: 'desc' }, { averageRating: 'desc' }];
    case SearchUsersSortBy.TOTAL_LISTINGS:
      return [{ totalListings: 'desc' }, { createdAt: 'desc' }];
    case SearchUsersSortBy.ACTIVE_LISTINGS:
      return [{ activeListings: 'desc' }, { createdAt: 'desc' }];
    case SearchUsersSortBy.DISTANCE:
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
    case SearchUsersSortBy.LAST_ACTIVE:
      return [{ lastActiveAt: 'desc' }, { createdAt: 'desc' }];
    case SearchUsersSortBy.RELEVANCE:
    default:
      return buildRelevanceSort();
  }
}

function buildRelevanceSort(): estypes.SortCombinations[] {
  return [
    { _score: { order: 'desc' } },
    { businessVerified: 'desc' },
    { reputationScore: 'desc' },
    { averageRating: 'desc' },
  ];
}
