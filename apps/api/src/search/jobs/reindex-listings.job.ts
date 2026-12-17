import { listingReindexInclude } from '../public-projection';
import { Injectable, Logger } from '@nestjs/common';
import { publicListingWhere } from '../../listings/listing-visibility';

import { PrismaService } from '../../prisma/prisma.service';
import { ListingsIndexer } from '../indexers/listings.indexer';

const DEFAULT_BATCH_SIZE = 500;

@Injectable()
export class ReindexListingsJob {
  private readonly logger = new Logger(ReindexListingsJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly listingsIndexer: ListingsIndexer,
  ) {}

  async run(
    index?: string,
    verify?: (documents: { id: string }[]) => Promise<void>,
  ): Promise<void> {
    const where = publicListingWhere();
    const stats = {
      total: await this.prisma.listing.count({ where }),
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
        where: { ...where, ...(lastId ? { id: { gt: lastId } } : {}) },
        orderBy: { id: 'asc' },
        take: DEFAULT_BATCH_SIZE,
        include: listingReindexInclude,
      });

      if (!listings.length) {
        break;
      }

      const documents: { id: string }[] = [];
      for (const listing of listings) {
        stats.processed += 1;

        try {
          documents.push(this.listingsIndexer.mapListingToDocument(listing));
          stats.indexed += 1;
        } catch (error) {
          stats.failed += 1;
          this.logger.error(
            `Failed to reindex listing ${listing.id}: ${this.getSafeErrorMessage(error)}`,
          );
        }
      }

      if (verify) await verify(documents);
      else await this.listingsIndexer.backfill(documents, index);
      lastId = listings[listings.length - 1]?.id;
      this.logger.log(
        `Listings reindex progress. processed=${stats.processed}, indexed=${stats.indexed}, skipped=${stats.skipped}, failed=${stats.failed}`,
      );
    }

    this.logger.log(
      `Listings reindex completed. total=${stats.total}, processed=${stats.processed}, indexed=${stats.indexed}, skipped=${stats.skipped}, failed=${stats.failed}`,
    );
    if (stats.failed) throw new Error('Listing backfill incomplete');
  }

  private getSafeErrorMessage(error: unknown) {
    if (error instanceof Error) {
      return error.message.replace(/\/\/([^/@\s]+)@/g, '//[redacted]@');
    }

    return 'Unknown reindex error';
  }
}
