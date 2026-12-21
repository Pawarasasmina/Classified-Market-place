import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { BadRequestException } from '@nestjs/common';
import { NotificationsService } from '../notifications/notifications.service';
import { ListingsIndexer } from '../search/indexers/listings.indexer';
import {
  indexBoosts,
  lockBoosts,
  paidBoost,
  paidWindow,
  syncBoosts,
} from './boost-scheduling';
import { PrismaService } from '../prisma/prisma.service';
import {
  getPrismaErrorMessage,
  isPrismaConnectionError,
} from '../prisma/prisma-errors';

const closedBoostSelect = {
  id: true,
  listingId: true,
  purchaserId: true,
  status: true,
  transactionId: true,
} as const;

const defaultSweepIntervalMs = 60_000;

function getSweepIntervalMs() {
  const configured = Number(process.env.BOOST_EXPIRATION_SWEEP_MS);

  if (Number.isFinite(configured) && configured >= 10_000) {
    return configured;
  }

  return defaultSweepIntervalMs;
}

@Injectable()
export class BoostExpirationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BoostExpirationService.name);
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications?: NotificationsService,
    private readonly indexer?: ListingsIndexer,
  ) {}

  async onModuleInit() {
    await this.expireEndedBoosts().catch((error: unknown) => {
      this.logSweepFailure(error);
    });

    this.timer = setInterval(() => {
      void this.expireEndedBoosts().catch((error: unknown) => {
        this.logSweepFailure(error);
      });
    }, getSweepIntervalMs());
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
    }
  }

  async expireEndedBoosts(now = new Date(), manualId?: string) {
    const result = await this.prisma.$transaction(
      async (tx) => {
        await lockBoosts(tx);
        const ended = await tx.boost.updateManyAndReturn({
          where: manualId
            ? { id: manualId, status: 'ACTIVE', ...paidBoost }
            : {
                OR: [
                  { status: 'ACTIVE', endsAt: { lte: now } },
                  {
                    status: 'SCHEDULED',
                    endsAt: { lte: now },
                    transaction: { status: 'PENDING' },
                  },
                ],
              },
          data: { status: 'EXPIRED', ...(manualId ? { endsAt: now } : {}) },
          select: closedBoostSelect,
        });
        if (manualId && !ended.length)
          throw new BadRequestException(
            'Only an active paid boost can be ended',
          );
        const cancelled = await tx.boost.updateManyAndReturn({
          where: {
            status: { in: ['SCHEDULED', 'ACTIVE'] },
            transaction: {
              status: { in: ['FAILED', 'CANCELLED', 'REFUNDED'] },
            },
          },
          data: { status: 'CANCELLED' },
          select: closedBoostSelect,
        });
        const due = await tx.boost.findMany({
          where: {
            status: 'SCHEDULED',
            startsAt: { lte: now },
            ...paidBoost,
            listing: { status: 'ACTIVE' },
          },
          include: {
            listing: { select: { categoryId: true, title: true } },
            transaction: true,
          },
          orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        });
        const activated: typeof due = [];
        for (const row of due) {
          const window = await paidWindow(
            tx,
            row.listing.categoryId,
            row.placement,
            row.startsAt,
            row.endsAt,
            now,
            true,
          );
          if (window.status !== 'ACTIVE') continue;
          await tx.boost.update({ where: { id: row.id }, data: window });
          activated.push({ ...row, ...window });
        }
        const ids = [...ended, ...cancelled, ...activated].map(
          (row) => row.listingId,
        );
        await syncBoosts(tx, ids, now);
        return { count: ended.length, ids, activated, closed: [...ended, ...cancelled] };
      },
      { timeout: 30000 },
    );
    await indexBoosts(this.indexer, result.ids);
    for (const row of result.closed) {
      try {
        await this.notifications?.notifyBoostEnded(row);
      } catch {
        this.logger.warn('Could not notify seller for boost ' + row.id);
      }
    }
    for (const row of result.activated) {
      const payment = row.transaction!;
      try {
        await this.notifications?.notifyBoostActivated({
          userId: row.purchaserId,
          boostId: row.id,
          listingId: row.listingId,
          listingTitle: row.listing.title,
          transactionId: payment.id,
          placement: row.placement,
          amount: payment.amount,
          currency: payment.currency,
          provider: payment.provider,
          providerRef: payment.providerRef,
          startsAt: row.startsAt,
          endsAt: row.endsAt,
        });
      } catch {
        this.logger.warn('Could not notify seller for boost ' + row.id);
      }
    }
    return { count: result.count };
  }

  private logSweepFailure(error: unknown) {
    if (isPrismaConnectionError(error)) {
      this.logger.warn(
        `Skipping boost expiration sweep because the database is unavailable: ${getPrismaErrorMessage(
          error,
        )}`,
      );
      return;
    }

    this.logger.warn(
      error instanceof Error ? error.message : 'Could not expire ended boosts',
    );
  }
}
