import { NotificationsService } from '../notifications/notifications.service';
import { SearchService } from '../search/search.service';

describe('A06 review privacy beyond the review endpoint', () => {
  it('redacts legacy notification text and stars when listing and marking it read', async () => {
    const legacy = {
      id: 'notification',
      userId: 'seller',
      type: 'RATING',
      body: 'Hidden review text',
      metadata: {
        ratingId: 'rating',
        review: 'Hidden review text',
        stars: 1,
        averageRating: 1,
        ratingCount: 20,
      },
    };
    const db = {
      notification: {
        findMany: jest.fn().mockResolvedValue([legacy]),
        findUnique: jest.fn().mockResolvedValue(legacy),
        update: jest.fn().mockResolvedValue(legacy),
      },
    };
    const service = new NotificationsService(db as never);
    for (const response of [
      await service.findMine('seller', {}),
      await service.markRead('seller', 'notification', {}),
    ]) {
      expect(JSON.stringify(response)).not.toContain('Hidden review text');
      expect(JSON.stringify(response)).not.toContain('averageRating');
      expect(JSON.stringify(response)).not.toContain('stars');
    }
  });

  it('replaces stale search-index rating totals with approved-only database totals', async () => {
    const elastic = {
      search: jest.fn().mockResolvedValue({
        hits: {
          total: { value: 1 },
          hits: [
            {
              _id: 'seller',
              _source: {
                id: 'seller',
                averageRating: 5,
                reputationScore: 100,
                totalReviews: 99,
              },
            },
          ],
        },
      }),
    };
    const db = {
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'seller' }]) },
      sellerRating: {
        groupBy: jest
          .fn()
          .mockResolvedValue([
            { sellerId: 'seller', _avg: { stars: 3 }, _count: { review: 1 } },
          ]),
      },
    };
    const service = new SearchService(elastic as never, db as never);
    expect((await service.searchUsers({})).data[0]).toMatchObject({
      averageRating: 3,
      reputationScore: 60,
      totalReviews: 1,
    });
    db.sellerRating.groupBy.mockResolvedValue([]);
    expect((await service.searchUsers({})).data[0]).toMatchObject({
      reputationScore: 0,
      totalReviews: 0,
    });
    expect(db.sellerRating.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { sellerId: { in: ['seller'] }, reviewStatus: 'APPROVED' },
      }),
    );
  });
});
