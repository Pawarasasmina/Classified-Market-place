import type { estypes } from '@elastic/elasticsearch';
import { Injectable, Logger } from '@nestjs/common';
import type { QueryListingsDto } from '../listings/dto/query-listings.dto';
import { geoBounds } from '../listings/geo-bounds';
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
  const box = geoBounds(q.bounds);
  // Lucene quantizes geo points. Expand slightly, then enforce exact SQL bounds.
  if (box)
    filters.push({
      geo_bounding_box: {
        location: {
          top_left: {
            lat: Math.min(90, box.north + 0.000001),
            lon: Math.max(-180, box.west - 0.000001),
          },
          bottom_right: {
            lat: Math.max(-90, box.south - 0.000001),
            lon: Math.min(180, box.east + 0.000001),
          },
        },
      },
    });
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
  } else if (!box && q.location)
    filters.push(contains('locationLabel', q.location));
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
  // Only candidate IDs are cached. Visibility, radius, price and rank are checked
  // again in PostgreSQL on every request, including cache hits.
  private readonly cache = new Map<
    string,
    { expires: number; versions: Map<string, number> }
  >();
  private generation = '';
  private readonly logger = new Logger(MarketplaceSearch.name);
  constructor(
    private readonly elastic: ElasticsearchService,
    private readonly db: PrismaService,
  ) {}

  async candidates(q: QueryListingsDto, categories?: string[]) {
    if (process.env.MARKETPLACE_ELASTICSEARCH_ENABLED !== 'true') return;
    try {
      const cacheKey = JSON.stringify([q, categories]);
      if (process.env.SEARCH_SYNC_ENABLED === 'true') {
        const [state] = await this.db.$queryRaw<
          { generation: string; pending: boolean }[]
        >`
          SELECT COALESCE(max(revision),0)::text AS generation,
            EXISTS (SELECT 1 FROM "SearchChange" WHERE "completedAt" IS NULL AND kind='listing') AS pending
          FROM "SearchChange"`;
        if (state.pending || state.generation !== this.generation) {
          this.cache.clear();
          this.generation = state.generation;
        }
        if (state.pending) return;
        const cached = this.cache.get(cacheKey);
        if (cached && cached.expires > Date.now()) return cached.versions;
      }
      const generation = this.generation;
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
      if (generation && generation === this.generation) {
        if (this.cache.size >= 100) this.cache.clear();
        this.cache.set(cacheKey, { expires: Date.now() + 10000, versions });
      }
      return versions;
    } catch {
      this.logger.warn('Search index unavailable. Using PostgreSQL.');
      return;
    }
  }
}
