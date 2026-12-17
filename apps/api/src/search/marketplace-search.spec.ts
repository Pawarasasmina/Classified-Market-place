import { MarketplaceSearch, candidateQuery } from './marketplace-search';
import { SearchService } from './search.service';
import { AutocompleteType } from './dto/autocomplete-query.dto';

describe('marketplace web search', () => {
  const original = process.env.MARKETPLACE_ELASTICSEARCH_ENABLED;
  const date = new Date('2026-12-17T00:00:00Z');
  const index = { search: jest.fn() };
  const db = {
    listing: { aggregate: jest.fn(), findMany: jest.fn() },
    user: { findMany: jest.fn() },
  };
  const service = new MarketplaceSearch(index as never, db as never);
  const snapshot = {
    hits: {
      total: { value: 1 },
      hits: [{ _id: 'a', _source: { updatedAt: date.toISOString() } }],
    },
    aggregations: { coverage: { value: 1 }, latest: { value: date.getTime() } },
    _shards: { failed: 0 },
  };
  beforeEach(() => {
    jest.resetAllMocks();
    process.env.MARKETPLACE_ELASTICSEARCH_ENABLED = 'true';
    index.search.mockResolvedValue(snapshot);
    db.listing.aggregate.mockResolvedValue({
      _count: 1,
      _max: { updatedAt: date },
    });
  });
  afterEach(() => {
    if (original === undefined)
      delete process.env.MARKETPLACE_ELASTICSEARCH_ENABLED;
    else process.env.MARKETPLACE_ELASTICSEARCH_ENABLED = original;
  });

  it('allows a complete snapshot and preserves category and zero price filters', async () => {
    expect(
      await service.candidates({ minPrice: 0 }, ['phones', 'apple']),
    ).toEqual(new Map([['a', date.getTime()]]));
    expect(index.search.mock.calls[0][0].post_filter.bool.filter).toEqual([
      { terms: { categorySlug: ['phones', 'apple'] } },
      { range: { basePrice: { gte: 0 } } },
    ]);
  });
  it('uses the map pin when both a radius and display location are present', () => {
    const filter = candidateQuery({
      centerLatitude: 0,
      centerLongitude: 0,
      radiusKilometers: 5,
      location: 'label',
    }).post_filter;
    expect(JSON.stringify(filter)).toContain('geo_distance');
    expect(JSON.stringify(filter)).not.toContain('label');
  });
  it.each([
    { timed_out: true },
    { _shards: { failed: 1 } },
    { aggregations: {} },
    { hits: { total: 2, hits: [] } },
  ])('discards incomplete results %j', async (change) => {
    index.search.mockResolvedValue({ ...snapshot, ...change });
    expect(await service.candidates({})).toBeUndefined();
  });
  it('falls back when a document changed after indexing', async () => {
    db.listing.aggregate.mockResolvedValue({
      _count: 1,
      _max: { updatedAt: new Date(0) },
    });
    expect(await service.candidates({})).toBeUndefined();
  });
  it('keeps PostgreSQL available during an outage', async () => {
    index.search.mockRejectedValue(new Error('offline'));
    expect(await service.candidates({})).toBeUndefined();
    db.listing.findMany.mockResolvedValue([
      { id: 'a', title: 'Tesla', category: { name: 'Cars' } },
    ]);
    db.user.findMany.mockResolvedValue([]);
    const search = new SearchService(index as never, db as never);
    const result = await search.autocomplete({
      q: 'Tes',
      type: AutocompleteType.ALL,
    });
    expect(result.meta.source).toBe('postgresql');
    expect(result.data[0].label).toBe('Tesla');
    expect(db.listing.findMany.mock.calls[0][0].where).toMatchObject({
      status: 'ACTIVE',
      AND: expect.any(Array),
    });
    expect(db.user.findMany.mock.calls[0][0].where).toMatchObject({
      role: 'USER',
      deactivatedAt: null,
    });
  });
  it('uses no index when disabled', async () => {
    process.env.MARKETPLACE_ELASTICSEARCH_ENABLED = 'false';
    expect(await service.candidates({})).toBeUndefined();
    expect(index.search).not.toHaveBeenCalled();
  });
});
