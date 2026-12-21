import 'reflect-metadata';
import { ListingStatus } from '@prisma/client';
import { LISTINGS_CURRENT_ALIAS } from '../constants/elasticsearch-indices.constants';
import {
  SearchListingsDto,
  SearchListingsSortBy,
} from '../dto/search-listings.dto';
import { buildListingsSearchQuery } from './listings-query.builder';

type BoolQueryShape = {
  must?: unknown;
  filter?: unknown;
};

type ListingsSearchRequestShape = {
  query: {
    function_score: {
      query: {
        bool: BoolQueryShape;
      };
    };
  };
};

function getFunctionScoreQuery(dto: SearchListingsDto) {
  const request = buildListingsSearchQuery(dto) as ReturnType<
    typeof buildListingsSearchQuery
  > &
    ListingsSearchRequestShape;

  return {
    request,
    bool: request.query.function_score.query.bool,
  };
}

describe('buildListingsSearchQuery', () => {
  it('returns match_all with active status for an empty dto', () => {
    const { request, bool } = getFunctionScoreQuery({});

    expect(request.index).toBe(LISTINGS_CURRENT_ALIAS);
    expect(request.from).toBe(0);
    expect(request.size).toBe(20);
    expect(bool.must).toEqual([{ match_all: {} }]);
    expect(bool.filter).toContainEqual({
      term: { status: ListingStatus.ACTIVE },
    });
  });

  it('builds a multi_match keyword query', () => {
    const { bool } = getFunctionScoreQuery({ q: 'dslr camera' });

    expect(bool.must).toEqual([
      {
        multi_match: {
          query: 'dslr camera',
          fields: ['title^3', 'description', 'categoryName^2', 'sellerName'],
          fuzziness: 'AUTO',
          operator: 'and',
        },
      },
    ]);
  });

  it('adds category filters', () => {
    const { bool } = getFunctionScoreQuery({
      categoryId: 'cat-1',
      categorySlug: 'electronics',
    });

    expect(bool.filter).toEqual(
      expect.arrayContaining([
        { term: { categoryId: 'cat-1' } },
        { term: { categorySlug: 'electronics' } },
      ]),
    );
  });

  it('adds a price range filter', () => {
    const { bool } = getFunctionScoreQuery({
      minPrice: 100,
      maxPrice: 500,
    });

    expect(bool.filter).toContainEqual({
      range: {
        basePrice: {
          gte: 100,
          lte: 500,
        },
      },
    });
  });

  it('adds city and area filters', () => {
    const { bool } = getFunctionScoreQuery({
      city: 'Colombo',
      area: 'Fort',
    });

    expect(bool.filter).toEqual(
      expect.arrayContaining([
        { term: { city: 'Colombo' } },
        { term: { area: 'Fort' } },
      ]),
    );
  });

  it('keeps public searches active and unexpired even with a custom status', () => {
    const { bool } = getFunctionScoreQuery({
      status: ListingStatus.PENDING,
    });

    expect(bool.filter).not.toContainEqual({
      term: { status: ListingStatus.PENDING },
    });
    expect(bool.filter).toContainEqual({
      term: { status: ListingStatus.ACTIVE },
    });
    expect(bool.filter).toContainEqual({
      bool: { must_not: [{ range: { expiresAt: { lte: 'now' } } }] },
    });
  });

  it('calculates pagination from page and limit', () => {
    const request = buildListingsSearchQuery({
      page: 3,
      limit: 25,
    });

    expect(request.from).toBe(50);
    expect(request.size).toBe(25);
  });

  it('supports price_low sorting', () => {
    const request = buildListingsSearchQuery({
      sortBy: SearchListingsSortBy.PRICE_LOW,
    });

    expect(request.sort).toEqual([
      { basePrice: 'asc' },
      { boostRankScore: 'desc' },
      { createdAt: 'desc' },
      { id: 'asc' },
    ]);
  });

  it('falls back to relevance sorting when distance sort has no coordinates', () => {
    const request = buildListingsSearchQuery({
      sortBy: SearchListingsSortBy.DISTANCE,
    });

    expect(request.sort).toEqual([
      { _score: { order: 'desc' } },
      { boostRankScore: 'desc' },
      { createdAt: 'desc' },
      { id: 'asc' },
    ]);
  });
});
