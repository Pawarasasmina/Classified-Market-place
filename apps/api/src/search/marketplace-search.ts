import type { estypes } from '@elastic/elasticsearch';
import { Injectable, Logger } from '@nestjs/common';
import type { QueryListingsDto } from '../listings/dto/query-listings.dto';
import { publicListingWhere } from '../listings/listing-visibility';
import { PrismaService } from '../prisma/prisma.service';
import { LISTINGS_CURRENT_ALIAS } from './constants/elasticsearch-indices.constants';
import { ElasticsearchService } from './elasticsearch.service';
import { publicSearchFilters } from './queries/listings-query.builder';

const maxCandidates = 2000;
function contains(
  field: string,
  value: string,
): estypes.QueryDslQueryContainer {
  const escaped = value.replace(/[\\*?]/g, '\\$&');
  return {
    wildcard: {
      [field]: { value: '*' + escaped + '*', case_insensitive: true },
    },
  };
}

export function candidateQuery(
  q: QueryListingsDto,
  categories?: string[],
): estypes.SearchRequest {
  const filters: estypes.QueryDslQueryContainer[] = [];
  if (categories?.length) filters.push({ terms: { categorySlug: categories } });
  if (q.sellerId) filters.push({ term: { sellerId: q.sellerId } });
  if (q.minPrice != null || q.maxPrice != null)
    filters.push({
      range: { basePrice: { gte: q.minPrice, lte: q.maxPrice } },
    });
  if (
    q.radiusKilometers &&
    q.centerLatitude != null &&
    q.centerLongitude != null
  ) {
    // Use a generous prefilter. PostgreSQL results still pass the exact radius check.
    filters.push({
      geo_distance: {
        distance: q.radiusKilometers * 1.01 + 0.1 + 'km',
        location: { lat: q.centerLatitude, lon: q.centerLongitude },
      },
    });
  } else if (q.location) filters.push(contains('locationLabel', q.location));
  const keyword = q.search?.trim();
  if (keyword) {
    const should = ['title.raw', 'description.contains', 'locationLabel'].map(
      (field) => contains(field, keyword),
    );
    if (keyword.length >= 4)
      should.push({
        multi_match: {
          query: keyword,
          fields: ['title', 'description', 'categoryName', 'sellerName'],
          operator: 'and',
          fuzziness: 'AUTO',
        },
      });
    filters.push({ bool: { should, minimum_should_match: 1 } });
  }
  return {
    index: LISTINGS_CURRENT_ALIAS,
    size: maxCandidates,
    track_total_hits: true,
    _source: ['updatedAt'],
    query: {
      bool: {
        filter: [
          ...publicSearchFilters(),
          { exists: { field: 'locationLabel' } },
        ],
      },
    },
    post_filter: { bool: { filter: filters } },
    aggs: {
      coverage: { value_count: { field: 'id' } },
      latest: { max: { field: 'updatedAt' } },
    },
  };
}

@Injectable()
export class MarketplaceSearch {
  private readonly logger = new Logger(MarketplaceSearch.name);
  constructor(
    private readonly elastic: ElasticsearchService,
    private readonly db: PrismaService,
  ) {}

  async candidates(q: QueryListingsDto, categories?: string[]) {
    if (process.env.MARKETPLACE_ELASTICSEARCH_ENABLED !== 'true') return;
    try {
      const [response, publicRows] = await Promise.all([
        this.elastic.search<{ updatedAt: string }>(
          candidateQuery(q, categories),
          800,
        ),
        this.db.listing.aggregate({
          where: publicListingWhere(),
          _count: true,
          _max: { updatedAt: true },
        }),
      ]);
      const stats = response.aggregations as
        | { coverage?: { value: number }; latest?: { value: number | null } }
        | undefined;
      const total =
        typeof response.hits.total === 'number'
          ? response.hits.total
          : response.hits.total?.value;
      // Never rank a truncated, failed or obviously out-of-date snapshot.
      if (
        response.timed_out ||
        response._shards.failed ||
        total !== response.hits.hits.length ||
        stats?.coverage?.value !== publicRows._count ||
        stats?.latest?.value !== (publicRows._max.updatedAt?.getTime() ?? null)
      )
        return;
      const versions = new Map<string, number>();
      for (const hit of response.hits.hits) {
        if (!hit._id || !hit._source?.updatedAt) return;
        versions.set(hit._id, Date.parse(hit._source.updatedAt));
      }
      return versions;
    } catch {
      this.logger.warn('Search index unavailable. Using PostgreSQL.');
      return;
    }
  }
}
