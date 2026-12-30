import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import {
  MarketMetricsService,
  period,
  summarize,
} from './market-metrics.service';

describe('listing analytics', () => {
  it('limits time windows to supported periods', () => {
    expect(['7', '30', '90', '365', undefined].map(period)).toEqual([
      7, 30, 90, 30, 30,
    ]);
  });
  it('keeps boosted views separate from total views', () => {
    const row = {
      day: '2026-12-29',
      views: 3,
      saves: 1,
      inquiries: 2,
      offers: 1,
      boostViews: 2,
    };
    expect(summarize([row, row])).toEqual({
      views: 6,
      saves: 2,
      inquiries: 4,
      offers: 2,
      boostViews: 4,
    });
  });
  it('rejects private prices and non-owned selections before querying metrics', async () => {
    const db = {
      listing: { findFirst: jest.fn().mockResolvedValue(null) },
      $queryRaw: jest.fn(),
    };
    const metrics = new MarketMetricsService(db as unknown as PrismaService);
    await expect(metrics.prices('hidden')).rejects.toThrow(NotFoundException);
    await expect(metrics.seller('owner', 7, 'other')).rejects.toThrow(
      NotFoundException,
    );
    expect(db.listing.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: 'other', sellerId: 'owner', status: { not: 'DELETED' } },
      }),
    );
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
});
