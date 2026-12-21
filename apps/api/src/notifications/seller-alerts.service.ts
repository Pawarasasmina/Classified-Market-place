import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { publicListingWhere } from '../listings/listing-visibility';
import { NotificationsService } from './notifications.service';

@Injectable()
export class SellerAlertsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SellerAlertsService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    const tick = async () => {
      if (this.running) return;
      this.running = true;
      try {
        await this.sweep();
      } catch {
        this.logger.warn(
          'Seller alert sweep failed. Check the B08 migration and database connection.',
        );
      } finally {
        this.running = false;
      }
    };
    void tick();
    this.timer = setInterval(() => void tick(), 300000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async sweep(now = new Date()) {
    const until = new Date(now.getTime() + 86400000);
    const enabled = {
      deactivatedAt: null,
      NOT: { alertPreferences: { is: { expiry: false } } },
    };
    const listings = await this.db.listing.findMany({
      where: {
        ...publicListingWhere(now),
        seller: enabled,
        expiresAt: { gt: now, lte: until },
      },
      select: { id: true, title: true, sellerId: true, expiresAt: true },
    });
    const boosts = await this.db.boost.findMany({
      where: {
        status: 'ACTIVE',
        transaction: { status: 'SUCCEEDED', type: 'BOOST_PURCHASE' },
        purchaser: enabled,
        endsAt: { gt: now, lte: until },
      },
      select: {
        id: true,
        listingId: true,
        purchaserId: true,
        endsAt: true,
        listing: { select: { title: true } },
      },
    });
    const alerts = [
      ...listings.map((l) => ({
        userId: l.sellerId,
        listingId: l.id,
        type: 'LISTING' as const,
        title: 'Listing expires soon',
        name: l.title,
        end: l.expiresAt!,
        key: 'listing:soon:' + l.id + ':' + l.expiresAt!.toISOString(),
      })),
      ...boosts.map((b) => ({
        userId: b.purchaserId,
        listingId: b.listingId,
        type: 'BOOST' as const,
        title: 'Boost expires soon',
        name: b.listing.title,
        end: b.endsAt,
        key: 'boost:soon:' + b.id + ':' + b.endsAt.toISOString(),
      })),
    ];
    for (let i = 0; i < alerts.length; i += 100) {
      const batch = alerts.slice(i, i + 100);
      const receipts = await this.db.alertEvent.findMany({
        where: { OR: batch.map(({ key, userId }) => ({ key, userId })) },
        select: { key: true },
      });
      const sent = new Set(receipts.map((r) => r.key));
      for (const a of batch) {
        if (sent.has(a.key)) continue;
        await this.notifications.createNotification({
          userId: a.userId,
          listingId: a.listingId,
          type: a.type,
          title: a.title,
          eventKey: a.key,
          body:
            (a.type === 'BOOST' ? 'The boost for ' + a.name : a.name) +
            ' expires within 24 hours (' +
            a.end.toUTCString() +
            ').',
          metadata: { deepLink: '/my-listings', endsAt: a.end.toISOString() },
        });
      }
    }
    const changes = await this.db.listingAlertPrice.findMany({
      where: { listing: publicListingWhere(now) },
      select: { listingId: true },
    });
    for (const { listingId } of changes)
      await this.notifications.publishPriceDrop(listingId);
  }
}
