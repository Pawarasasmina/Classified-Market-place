import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ElasticsearchService } from './elasticsearch.service';
import {
  LISTINGS_CURRENT_ALIAS,
  USERS_CURRENT_ALIAS,
} from './constants/elasticsearch-indices.constants';
import { ListingsIndexer } from './indexers/listings.indexer';
import { UsersIndexer } from './indexers/users.indexer';

const attemptLimit = 8;
type Change = {
  kind: string;
  sourceId: string;
  revision: bigint;
  attempts: number;
};

@Injectable()
export class SearchSync implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SearchSync.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = 0;
  constructor(
    private readonly db: PrismaService,
    private readonly listings: ListingsIndexer,
    private readonly users: UsersIndexer,
    private readonly elastic: ElasticsearchService,
  ) {}
  onModuleInit() {
    if (process.env.SEARCH_SYNC_ENABLED !== 'true') return;
    const tick = async () => {
      if (this.running >= 2) return;
      this.running++;
      try {
        await this.drain();
      } catch {
        this.logger.warn(
          'Search sync unavailable. Check database and B16 migration.',
        );
      } finally {
        this.running--;
      }
    };
    this.timer = setInterval(() => void tick(), 75);
    this.timer.unref();
    void tick();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async drain() {
    const batch = await this.db.$queryRaw<Change[]>`
 WITH ready AS (
   SELECT kind,"sourceId" FROM "SearchChange"
   WHERE "completedAt" IS NULL AND attempts < ${attemptLimit}
    AND "availableAt" <= now() AND ("leaseUntil" IS NULL OR "leaseUntil" < now())
   ORDER BY "availableAt",revision LIMIT 12 FOR UPDATE SKIP LOCKED
 )
 UPDATE "SearchChange" c SET "leaseUntil" = now()+interval '60 seconds'
 FROM ready WHERE c.kind=ready.kind AND c."sourceId"=ready."sourceId"
 RETURNING c.kind,c."sourceId",c.revision,c.attempts`;
    if (!batch.length) return 0;
    // User refreshes can take longer than listing refreshes. Record availability
    // independently so one slow shard doesn't hold back the other projection.
    await Promise.all(
      ['listing', 'user'].map((kind) =>
        this.publish(batch.filter((row) => row.kind === kind)),
      ),
    );
    return batch.length;
  }
  private async publish(batch: Change[]) {
    if (!batch.length) return;
    const projections = await Promise.allSettled(
      batch.map(async ({ kind, sourceId }) => ({
        id: sourceId,
        index:
          kind === 'listing' ? LISTINGS_CURRENT_ALIAS : USERS_CURRENT_ALIAS,
        document: await (
          kind === 'listing' ? this.listings : this.users
        ).currentDocument(sourceId),
      })),
    );
    const ready = projections.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : [],
    );
    // One refresh per batch. A missing delete is a successful replay.
    const results = ready.length
      ? await this.elastic.syncBatch(ready).catch(() => [])
      : [];
    let position = 0;
    await Promise.all(
      batch.map((row, i) =>
        this.complete(
          row,
          projections[i].status === 'fulfilled' && !!results[position++],
        ),
      ),
    );
  }
  private async complete(row: Change, success: boolean) {
    const { kind, sourceId, revision } = row;
    const where = { kind, sourceId, revision };
    if (success) {
      const done = await this.db.$executeRaw`
 UPDATE "SearchChange" SET "completedAt"=clock_timestamp(),"leaseUntil"=NULL,
 "lagMs"=LEAST(2147483647,ceil(EXTRACT(epoch FROM clock_timestamp()-"changedAt")*1000))::int
 WHERE kind=${kind} AND "sourceId"=${sourceId} AND revision=${revision}`;
      if (done) return;
    } else {
      const attempts = row.attempts + 1;
      const failed = await this.db.searchChange.updateMany({
        where,
        data: {
          attempts,
          leaseUntil: null,
          availableAt: new Date(
            Date.now() + Math.min(60000, 250 * 2 ** attempts),
          ),
        },
      });
      if (attempts >= attemptLimit)
        this.logger.error(
          'Search sync retry limit reached for ' +
            kind +
            ' revision ' +
            revision.toString(),
        );
      if (failed.count) return;
    }
    // A new transaction superseded this projection while Elasticsearch was writing.
    await this.db.searchChange.updateMany({
      where: { kind, sourceId, revision: { not: revision } },
      data: { leaseUntil: null, completedAt: null, lagMs: null },
    });
  }
  async replay(failedOnly = false) {
    return this.db.$executeRaw`
 UPDATE "SearchChange" SET revision=DEFAULT,attempts=0,"completedAt"=NULL,"lagMs"=NULL,
 "availableAt"=clock_timestamp(),"changedAt"=clock_timestamp(),action=CASE WHEN action='DELETE' THEN action ELSE 'REPLAY' END
 WHERE NOT ${failedOnly} OR attempts >= ${attemptLimit}`;
  }
  async status() {
    const [metrics] = await this.db.$queryRaw<
      {
        pending: number;
        deadLetters: number;
        deletions: number;
        samples: number;
        overTarget: number;
        p95Ms: number | null;
        maxMs: number | null;
        oldestPendingMs: number | null;
      }[]
    >`
 SELECT count(*) FILTER (WHERE "completedAt" IS NULL)::int AS pending,
 count(*) FILTER (WHERE attempts>=${attemptLimit})::int AS "deadLetters",
 count(*) FILTER (WHERE action='DELETE')::int AS deletions,
 count("lagMs")::int AS samples,
 count(*) FILTER (WHERE "lagMs">=500)::int AS "overTarget",
 percentile_disc(0.95) WITHIN GROUP (ORDER BY "lagMs") AS "p95Ms",
 max("lagMs") AS "maxMs",
 ceil(extract(epoch from now()-min("changedAt") FILTER (WHERE "completedAt" IS NULL))*1000)::float AS "oldestPendingMs"
 FROM "SearchChange"`;
    return {
      enabled: process.env.SEARCH_SYNC_ENABLED === 'true',
      targetMs: 500,
      ...metrics,
    };
  }
}
