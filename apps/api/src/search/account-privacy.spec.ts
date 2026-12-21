import { SearchService } from './search.service';
import { AutocompleteType } from './dto/autocomplete-query.dto';

describe('Deleted account search privacy', () => {
  it('suppresses stale index identities even when index cleanup has not completed', async () => {
    const hit = {
      _id: 'deleted',
      _score: 1,
      _source: {
        id: 'deleted',
        displayName: 'Original Name',
        title: 'Listing',
        sellerId: 'deleted',
        sellerName: 'Original Name',
      },
    };
    const elastic = {
      search: jest
        .fn()
        .mockResolvedValue({ hits: { total: { value: 1 }, hits: [hit] } }),
    };
    const prisma = {
      user: {
        findMany: jest
          .fn()
          .mockImplementation(({ where }) =>
            Promise.resolve(
              where.deactivatedAt === null ? [] : [{ id: 'deleted' }],
            ),
          ),
      },
      listing: {
        findMany: jest
          .fn()
          .mockImplementation(({ where }) =>
            Promise.resolve(
              where.seller?.deactivatedAt === null ? [] : [{ id: 'deleted' }],
            ),
          ),
      },
    };
    const service = new SearchService(elastic as never, prisma as never);
    await expect(service.searchUsers({})).resolves.toMatchObject({
      data: [],
    });
    await expect(service.searchListings({})).resolves.toMatchObject({
      data: [],
    });
    await expect(
      service.autocomplete({ q: 'Original', type: AutocompleteType.ALL }),
    ).resolves.toMatchObject({ data: [] });
  });
});
