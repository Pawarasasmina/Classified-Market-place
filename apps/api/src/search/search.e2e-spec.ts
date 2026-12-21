import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { estypes } from '@elastic/elasticsearch';
import type { App } from 'supertest/types';
import request from 'supertest';
import {
  LISTINGS_CURRENT_ALIAS,
  USERS_CURRENT_ALIAS,
} from './constants/elasticsearch-indices.constants';
import { ElasticsearchService } from './elasticsearch.service';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';
import { PrismaService } from '../prisma/prisma.service';

type MockElasticsearchService = {
  isAvailable: jest.MockedFunction<() => Promise<boolean>>;
  getClusterHealthStatus: jest.MockedFunction<() => Promise<'green'>>;
  aliasExists: jest.MockedFunction<(alias: string) => Promise<boolean>>;
  search: jest.MockedFunction<
    (params: estypes.SearchRequest) => Promise<SearchResponseStub>
  >;
};

type SearchResponseStub = {
  hits: {
    total: { value: number };
    hits: Array<{
      _id: string;
      _score: number;
      _source: Record<string, unknown>;
    }>;
  };
};

type HttpResponse<TBody = unknown> = {
  status: number;
  body: TBody;
};

type SearchResponseBody = {
  data: unknown[];
  meta: {
    total: number;
    page: number;
    limit: number;
    hasMore: boolean;
    query?: string;
    type?: string;
  };
};

type HealthResponseBody = {
  status: string;
  elasticsearch: boolean;
  aliases: Record<string, boolean>;
};

function createSearchResponse(
  index: string | string[] | undefined,
): SearchResponseStub {
  if (index === LISTINGS_CURRENT_ALIAS) {
    return {
      hits: {
        total: { value: 0 },
        hits: [],
      },
    };
  }

  if (index === USERS_CURRENT_ALIAS) {
    return {
      hits: {
        total: { value: 0 },
        hits: [],
      },
    };
  }

  return {
    hits: {
      total: { value: 0 },
      hits: [],
    },
  };
}

function searchMockImplementation(params: estypes.SearchRequest) {
  return Promise.resolve(createSearchResponse(params.index));
}

async function timeRequest<TBody>(
  label: string,
  action: () => Promise<HttpResponse<TBody>>,
) {
  const startedAt = performance.now();
  const response = await action();
  const durationMs = Number((performance.now() - startedAt).toFixed(1));

  // Development-only visibility for endpoint validation; tests do not assert a latency budget.
  console.log(`[search:e2e] ${label} ${durationMs}ms`);

  return response;
}

function getLastSearchRequest(elasticsearchService: MockElasticsearchService) {
  const lastCall = elasticsearchService.search.mock.calls.at(-1);

  if (!lastCall) {
    throw new Error('Expected Elasticsearch search to have been called.');
  }

  return lastCall[0];
}

describe('SearchController e2e', () => {
  let app: INestApplication;
  let elasticsearchService: MockElasticsearchService;

  function httpServer(): App {
    return app.getHttpServer() as App;
  }

  beforeEach(async () => {
    elasticsearchService = {
      isAvailable: jest.fn<Promise<boolean>, []>().mockResolvedValue(true),
      getClusterHealthStatus: jest
        .fn<Promise<'green'>, []>()
        .mockResolvedValue('green'),
      aliasExists: jest
        .fn<Promise<boolean>, [string]>()
        .mockResolvedValue(true),
      search: jest
        .fn<Promise<SearchResponseStub>, [estypes.SearchRequest]>()
        .mockImplementation(searchMockImplementation),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [SearchController],
      providers: [
        SearchService,
        {
          provide: PrismaService,
          useValue: {
            user: { findMany: jest.fn().mockResolvedValue([]) },
            listing: { findMany: jest.fn().mockResolvedValue([]) },
          },
        },
        {
          provide: ElasticsearchService,
          useValue: elasticsearchService,
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('GET /search/health returns health and alias status', async () => {
    const response = await timeRequest('GET /search/health', () =>
      request(httpServer()).get('/search/health'),
    );
    const body = response.body as HealthResponseBody;

    expect(response.status).toBe(200);
    expect(body.status).toBeDefined();
    expect(body.elasticsearch).toBe(true);
    expect(body.aliases).toEqual({
      [LISTINGS_CURRENT_ALIAS]: true,
      [USERS_CURRENT_ALIAS]: true,
    });
  });

  it.each([
    ['/search/listings', 1, 20],
    ['/search/listings?q=toyota', 1, 20],
    ['/search/listings?city=Colombo', 1, 20],
    ['/search/listings?sortBy=newest', 1, 20],
    ['/search/listings?page=1&limit=20', 1, 20],
  ])(
    'GET %s returns listing search response shape',
    async (url, page, limit) => {
      const response = await timeRequest(`GET ${url}`, () =>
        request(httpServer()).get(url),
      );
      const body = response.body as SearchResponseBody;

      expect(response.status).toBe(200);
      expect(Array.isArray(body.data)).toBe(true);
      expect(body.meta).toEqual(
        expect.objectContaining({
          total: 0,
          page,
          limit,
          hasMore: false,
        }),
      );
    },
  );

  it('builds listing relevance with title/category/seller boosts and boost rank ordering', async () => {
    await request(httpServer()).get('/search/listings?q=toyota');

    const searchRequest = getLastSearchRequest(elasticsearchService);

    expect(JSON.stringify(searchRequest.query)).toContain('title^3');
    expect(JSON.stringify(searchRequest.query)).toContain('description');
    expect(JSON.stringify(searchRequest.query)).toContain('categoryName^2');
    expect(JSON.stringify(searchRequest.query)).toContain('sellerName');
    expect(JSON.stringify(searchRequest.query)).toContain('boostRankScore');
    expect(searchRequest.sort).toEqual([
      { _score: { order: 'desc' } },
      { boostRankScore: 'desc' },
      { createdAt: 'desc' },
      { id: 'asc' },
    ]);
  });

  it('supports newest and price listing sorting', async () => {
    await request(httpServer()).get('/search/listings?sortBy=newest');
    expect(getLastSearchRequest(elasticsearchService).sort).toEqual([
      { createdAt: 'desc' },
      { boostRankScore: 'desc' },
      { id: 'asc' },
    ]);

    await request(httpServer()).get('/search/listings?sortBy=price_low');
    expect(getLastSearchRequest(elasticsearchService).sort).toEqual([
      { basePrice: 'asc' },
      { boostRankScore: 'desc' },
      { createdAt: 'desc' },
      { id: 'asc' },
    ]);
  });

  it.each([
    '/search/users',
    '/search/users?q=dealer',
    '/search/users?businessVerified=true',
    '/search/users?sortBy=rating',
  ])('GET %s returns user search response shape', async (url) => {
    const response = await timeRequest(`GET ${url}`, () =>
      request(httpServer()).get(url),
    );
    const body = response.body as SearchResponseBody;

    expect(response.status).toBe(200);
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.meta).toEqual(
      expect.objectContaining({
        total: 0,
        page: 1,
        limit: 20,
        hasMore: false,
      }),
    );
  });

  it('builds user relevance and verified/rating filters', async () => {
    await request(httpServer()).get('/search/users?q=dealer');
    expect(
      JSON.stringify(getLastSearchRequest(elasticsearchService).query),
    ).toContain('displayName^3');
    expect(
      JSON.stringify(getLastSearchRequest(elasticsearchService).query),
    ).toContain('businessName^2');

    await request(httpServer()).get('/search/users?businessVerified=true');
    expect(
      JSON.stringify(getLastSearchRequest(elasticsearchService).query),
    ).toContain('businessVerified');

    await request(httpServer()).get('/search/users?sortBy=rating');
    expect(getLastSearchRequest(elasticsearchService).sort).toEqual([
      { averageRating: 'desc' },
      { totalReviews: 'desc' },
    ]);
  });

  it.each([
    ['/search/autocomplete?q=to', 'to', 'all'],
    ['/search/autocomplete?q=de&type=users', 'de', 'users'],
    ['/search/autocomplete?q=ca&type=listings', 'ca', 'listings'],
  ])('GET %s returns autocomplete response shape', async (url, query, type) => {
    const response = await timeRequest(`GET ${url}`, () =>
      request(httpServer()).get(url),
    );
    const body = response.body as SearchResponseBody;

    expect(response.status).toBe(200);
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.meta).toEqual(
      expect.objectContaining({
        query,
        type,
        limit: 10,
      }),
    );
  });

  it('validates autocomplete minimum query length and limit', async () => {
    const shortQueryResponse = await request(httpServer()).get(
      '/search/autocomplete?q=t',
    );
    expect(shortQueryResponse.status).toBe(400);

    await request(httpServer()).get('/search/autocomplete?q=toy&limit=3');
    expect(getLastSearchRequest(elasticsearchService).size).toBe(3);
  });
});
