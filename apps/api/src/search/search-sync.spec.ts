import { Client } from '@elastic/elasticsearch';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { PrismaService } from '../prisma/prisma.service';
import { ListingsService } from '../listings/listings.service';
import { geoBounds } from '../listings/geo-bounds';
import { ElasticsearchService } from './elasticsearch.service';
import { ListingsIndexer } from './indexers/listings.indexer';
import { UsersIndexer } from './indexers/users.indexer';
import { candidateQuery, MarketplaceSearch } from './marketplace-search';
import { SearchSync } from './search-sync';
import { SearchService } from './search.service';
import { LISTINGS_CURRENT_ALIAS as index } from './constants/elasticsearch-indices.constants';

describe('Map window', () => {
  it('rejects non-finite, inverted and incomplete windows', () => {
    for (const box of ['1,,2,3', '3,1,2,2', '1,2,3,181', 'NaN,2,3,4', '1,2,3'])
      expect(() => geoBounds(box)).toThrow();
  });
  it('uses a geo box instead of filtering by the displayed area label', () => {
    const filter = JSON.stringify(
      candidateQuery({ bounds: '0,0,2,2', location: 'Map area' }).post_filter,
    );
    expect(filter).toContain('geo_bounding_box');
    expect(filter).not.toContain('Map area');
  });
});

const isolated =
  process.env.B16_DATABASE_TEST === '1' &&
  /^postgres(ql)?:\/\/[^/]+@127\.0\.0\.1:/.test(
    process.env.DATABASE_URL ?? '',
  ) &&
  process.env.ELASTICSEARCH_NODE === 'http://127.0.0.1:19216'
    ? describe
    : describe.skip;

isolated('B16 PostgreSQL and Elasticsearch replay', () => {
  const db = new PrismaService();
  const client = new Client({ node: 'http://127.0.0.1:19216' });
  const elastic = new ElasticsearchService(client);
  const sync = new SearchSync(
    db,
    new ListingsIndexer(elastic, db),
    new UsersIndexer(elastic, db),
    elastic,
  );
  const candidates = new MarketplaceSearch(elastic, db);
  const service = new SearchService(elastic, db);
  const sellerId = randomUUID(),
    categoryId = randomUUID(),
    slug = 'geo-' + categoryId;
  const data = {
    title: 'Marina phone',
    description: 'B16 sample',
    sellerId,
    categoryId,
    status: 'ACTIVE' as const,
    location: 'Marina',
    price: 250,
    latitude: 25.08,
    longitude: 55.14,
  };
  const env = process.env;
  const query = {
    categorySlug: slug,
    bounds: '25,55,26,56',
    sort: 'distance' as const,
    centerLatitude: 25.08,
    centerLongitude: 55.14,
    includeAnalytics: false,
    includeSellerRatings: false,
    take: 2,
  };
  const visible = async (id: string) =>
    (await client.search({ index, query: { ids: { values: [id] } } })).hits.hits
      .length;
  async function flush() {
    while (await sync.drain()) {
      /* ready batch */
    }
  }
  beforeAll(async () => {
    expect((await client.info()).cluster_name).toBe('b16-isolated');
    process.env = {
      ...env,
      SEARCH_SYNC_ENABLED: 'true',
      MARKETPLACE_ELASTICSEARCH_ENABLED: 'true',
    };
    await db.user.create({
      data: { id: sellerId, email: sellerId + '@example.invalid' },
    });
    await db.category.create({ data: { id: categoryId, name: 'Geo', slug } });
    await flush();
  }, 30000);
  afterAll(async () => {
    sync.onModuleDestroy();
    await db.listing.deleteMany({ where: { categoryId } });
    await db.user.deleteMany({ where: { id: sellerId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await flush();
    await db.$disconnect();
    await client.close();
    process.env = env;
  }, 30000);
  it('agrees across search engines, restores missing documents and removes stale ones', async () => {
    const near = await db.listing.create({ data });
    const edge = await db.listing.create({
      data: { ...data, latitude: 25, longitude: 55 },
    });
    await db.listing.createMany({
      data: [
        { ...data, latitude: null },
        { ...data, longitude: 54.99 },
        { ...data, status: 'DRAFT' },
      ],
    });
    await flush();
    expect((await sync.status()).pending).toBe(0);
    const listings = new ListingsService(
      db,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      candidates,
    );
    const source = jest.fn();
    const ids = (rows: unknown) => (rows as { id: string }[]).map((r) => r.id);
    expect(ids(await listings.findAll(query, false, source))).toEqual([
      near.id,
      edge.id,
    ]);
    expect(source).toHaveBeenCalledWith('elasticsearch');
    expect(ids(await listings.findAll(query, false, undefined, false))).toEqual(
      [near.id, edge.id],
    );
    const ar = await service.autocomplete({ q: 'دبي' });
    const en = await service.autocomplete({ q: 'Dubai' });
    expect(ar.data.find((r) => r.id === 'dubai')?.label).toBe('دبي');
    expect(en.data.find((r) => r.id === 'dubai')?.subtitle).toBe('دبي');
    await client.delete({ index, id: near.id, refresh: true });
    expect(await visible(near.id)).toBe(0);
    await sync.replay();
    await flush();
    expect(await visible(near.id)).toBe(1);
    await db.listing.delete({ where: { id: edge.id } });
    expect(await candidates.candidates(query, [slug])).toBeUndefined();
    await flush();
    expect(await visible(edge.id)).toBe(0);
    expect((await candidates.candidates(query, [slug]))?.size).toBe(1);
    await db.listing.update({
      where: { id: near.id },
      data: { status: 'SOLD' },
    });
    await flush();
    await sync.replay();
    await flush();
    expect(await visible(near.id)).toBe(0);
    expect(await sync.status()).toMatchObject({ pending: 0, deadLetters: 0 });
  }, 60000);
  it('retries outages, quarantines repeated failures and restores the latest state', async () => {
    const item = await db.listing.create({ data });
    const where = { kind_sourceId: { kind: 'listing', sourceId: item.id } };
    const broken = jest
      .spyOn(elastic, 'syncBatch')
      .mockRejectedValue(new Error('simulated outage'));
    try {
      await sync.drain();
      expect(await db.searchChange.findUnique({ where })).toMatchObject({
        attempts: 1,
        completedAt: null,
      });
      await db.searchChange.update({
        where,
        data: { attempts: 7, availableAt: new Date(0) },
      });
      await sync.drain();
      expect((await sync.status()).deadLetters).toBe(1);
    } finally {
      broken.mockRestore();
    }
    await sync.replay(true);
    await flush();
    expect(await visible(item.id)).toBe(1);
    expect((await sync.status()).deadLetters).toBe(0);
  }, 30000);
  it('measures write-to-searchable lag with the scheduled worker', async () => {
    const samples: number[] = [];
    sync.onModuleInit();
    try {
      for (let i = 0; i < 20; i++) {
        const row = await db.listing.create({
          data: { ...data, title: 'Lag sample ' + i },
        });
        const started = Date.now();
        let lag: number | null = null;
        while (lag == null && Date.now() - started < 5000) {
          await wait(10);
          const result = await db.searchChange.findUniqueOrThrow({
            where: { kind_sourceId: { kind: 'listing', sourceId: row.id } },
          });
          lag = result.lagMs;
        }
        expect(lag).not.toBeNull();
        expect(await visible(row.id)).toBe(1);
        samples.push(lag!);
      }
    } finally {
      sync.onModuleDestroy();
    }
    samples.sort((a, b) => a - b);
    console.log(
      'B16 lag ms',
      JSON.stringify({
        samples,
        p95: samples[18],
        overTarget: samples.filter((n) => n >= 500).length,
      }),
    );
  }, 60000);
});
