import { Injectable, Logger } from '@nestjs/common';
import { ListingStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ListingsIndexer } from '../indexers/listings.indexer';

const DEFAULT_BATCH_SIZE = 500;

const listingReindexInclude = {
  category: true,
  seller: {
    select: {
      id: true,
      displayName: true,
      avatarUrl: true,
      location: true,
      emailVerified: true,
      phoneVerified: true,
      role: true,
      sellerPriorityTier: true,
      reputationScore: true,
      createdAt: true,
      updatedAt: true,
      sellerProfile: {
        include: {
          privilegeTier: true,
        },
      },
    },
  },
  images: {
    orderBy: [{ isPrimary: 'desc' as const }, { sortOrder: 'asc' as const }],
  },
  _count: {
    select: {
      views: true,
      savedBy: true,
    },
  },
} satisfies Prisma.ListingInclude;

@Injectable()
export class ReindexListingsJob {
  private readonly logger = new Logger(ReindexListingsJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly listingsIndexer: ListingsIndexer,
  ) {}

  async run(): Promise<void> {
    const stats = {
      total: await this.prisma.listing.count(),
      processed: 0,
      indexed: 0,
      skipped: 0,
      failed: 0,
    };
    let lastId: string | undefined;

    this.logger.log(
      `Starting listings reindex. total=${stats.total}, batchSize=${DEFAULT_BATCH_SIZE}`,
    );

    while (true) {
      const listings = await this.prisma.listing.findMany({
        where: lastId ? { id: { gt: lastId } } : undefined,
        orderBy: { id: 'asc' },
        take: DEFAULT_BATCH_SIZE,
        include: listingReindexInclude,
      });

      if (!listings.length) {
        break;
      }

      for (const listing of listings) {
        stats.processed += 1;

        try {
          if (listing.status !== ListingStatus.ACTIVE) {
            stats.skipped += 1;
            continue;
          }

          await this.listingsIndexer.indexListing(listing);
          stats.indexed += 1;
        } catch (error) {
          stats.failed += 1;
          this.logger.error(
            `Failed to reindex listing ${listing.id}: ${this.getSafeErrorMessage(error)}`,
          );
        }
      }

      lastId = listings[listings.length - 1]?.id;
      this.logger.log(
        `Listings reindex progress. processed=${stats.processed}, indexed=${stats.indexed}, skipped=${stats.skipped}, failed=${stats.failed}`,
      );
    }

    this.logger.log(
      `Listings reindex completed. total=${stats.total}, processed=${stats.processed}, indexed=${stats.indexed}, skipped=${stats.skipped}, failed=${stats.failed}`,
    );
  }

  private getSafeErrorMessage(error: unknown) {
    if (error instanceof Error) {
      return error.message.replace(/\/\/([^/@\s]+)@/g, '//[redacted]@');
    }

    return 'Unknown reindex error';
  }
}
