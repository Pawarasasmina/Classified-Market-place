import { BoostStatus } from '@prisma/client';
import { BoostExpirationService } from './boost-expiration.service';

describe('BoostExpirationService', () => {
  const updateManyAndReturn = jest
    .fn()
    .mockResolvedValueOnce([{ listingId: 'one' }, { listingId: 'two' }])
    .mockResolvedValue([]);
  const tx = {
    $executeRaw: jest.fn(),
    boost: { updateManyAndReturn, findMany: jest.fn().mockResolvedValue([]) },
    listing: { update: jest.fn() },
  };
  const service = new BoostExpirationService({
    $transaction: (fn: (client: typeof tx) => unknown) => fn(tx),
  } as never);

  it('marks ended scheduled and active boosts as expired', async () => {
    const now = new Date('2026-06-01T12:00:00.000Z');

    await expect(service.expireEndedBoosts(now)).resolves.toEqual({ count: 2 });

    expect(updateManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { status: BoostStatus.ACTIVE, endsAt: { lte: now } },
            {
              status: BoostStatus.SCHEDULED,
              endsAt: { lte: now },
              transaction: { status: 'PENDING' },
            },
          ],
        },
      }),
    );
    expect(tx.listing.update).toHaveBeenCalledTimes(2);
  });
});
