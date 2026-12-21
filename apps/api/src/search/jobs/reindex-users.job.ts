import { SellerReviewStatus } from '@prisma/client';
import { userReindexSelect } from '../public-projection';
import { Injectable, Logger } from '@nestjs/common';
import { publicListingWhere } from '../../listings/listing-visibility';
import { PrismaService } from '../../prisma/prisma.service';
import { UsersIndexer } from '../indexers/users.indexer';

const DEFAULT_BATCH_SIZE = 500;

@Injectable()
export class ReindexUsersJob {
  private readonly logger = new Logger(ReindexUsersJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly usersIndexer: UsersIndexer,
  ) {}

  async run(
    index?: string,
    verify?: (documents: { id: string }[]) => Promise<void>,
  ): Promise<void> {
    const where = { deactivatedAt: null, role: 'USER' };
    const stats = {
      total: await this.prisma.user.count({ where }),
      processed: 0,
      indexed: 0,
      skipped: 0,
      failed: 0,
    };
    let lastId: string | undefined;

    this.logger.log(
      `Starting users reindex. total=${stats.total}, batchSize=${DEFAULT_BATCH_SIZE}`,
    );

    while (true) {
      const users = await this.prisma.user.findMany({
        where: { ...where, ...(lastId ? { id: { gt: lastId } } : {}) },
        orderBy: { id: 'asc' },
        take: DEFAULT_BATCH_SIZE,
        select: userReindexSelect,
      });

      if (!users.length) {
        break;
      }

      const userIds = users.map((user) => user.id);
      const [activeListingCounts, ratingSummaries, reviewCounts] =
        await Promise.all([
          this.getActiveListingCounts(userIds),
          this.getRatingSummaries(userIds),
          this.getReviewCounts(userIds),
        ]);

      const documents: { id: string }[] = [];
      for (const user of users) {
        stats.processed += 1;

        try {
          const ratingSummary = ratingSummaries.get(user.id);

          const input = {
            ...user,
            totalListings: activeListingCounts.get(user.id) ?? 0,
            activeListings: activeListingCounts.get(user.id) ?? 0,
            averageRating: ratingSummary?.averageRating,
            totalReviews: reviewCounts.get(user.id) ?? 0,
          };
          documents.push(this.usersIndexer.mapUserToDocument(input));
          stats.indexed += 1;
        } catch (error) {
          stats.failed += 1;
          this.logger.error(
            `Failed to reindex user ${user.id}: ${this.getSafeErrorMessage(error)}`,
          );
        }
      }

      if (verify) await verify(documents);
      else await this.usersIndexer.backfill(documents, index);
      lastId = users[users.length - 1]?.id;
      this.logger.log(
        `Users reindex progress. processed=${stats.processed}, indexed=${stats.indexed}, skipped=${stats.skipped}, failed=${stats.failed}`,
      );
    }

    this.logger.log(
      `Users reindex completed. total=${stats.total}, processed=${stats.processed}, indexed=${stats.indexed}, skipped=${stats.skipped}, failed=${stats.failed}`,
    );
    if (stats.failed) throw new Error('User backfill incomplete');
  }

  private async getActiveListingCounts(userIds: string[]) {
    const rows = await this.prisma.listing.groupBy({
      by: ['sellerId'],
      where: {
        sellerId: { in: userIds },
        ...publicListingWhere(),
      },
      _count: {
        _all: true,
      },
    });

    return new Map(rows.map((row) => [row.sellerId, row._count._all]));
  }

  private async getRatingSummaries(userIds: string[]) {
    const rows = await this.prisma.sellerRating.groupBy({
      by: ['sellerId'],
      where: {
        sellerId: { in: userIds },
        reviewStatus: SellerReviewStatus.APPROVED,
      },
      _avg: {
        stars: true,
      },
      _count: {
        _all: true,
      },
    });

    return new Map(
      rows.map((row) => [
        row.sellerId,
        {
          averageRating:
            row._avg.stars == null
              ? undefined
              : Number(row._avg.stars.toFixed(1)),
          ratingCount: row._count._all,
        },
      ]),
    );
  }

  private async getReviewCounts(userIds: string[]) {
    const rows = await this.prisma.sellerRating.groupBy({
      by: ['sellerId'],
      where: {
        sellerId: { in: userIds },
        review: { not: null },
        reviewStatus: SellerReviewStatus.APPROVED,
      },
      _count: {
        _all: true,
      },
    });

    return new Map(rows.map((row) => [row.sellerId, row._count._all]));
  }

  private getSafeErrorMessage(error: unknown) {
    if (error instanceof Error) {
      return error.message.replace(/\/\/([^/@\s]+)@/g, '//[redacted]@');
    }

    return 'Unknown reindex error';
  }
}
