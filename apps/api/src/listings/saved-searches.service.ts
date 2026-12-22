import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma, SavedSearch } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MailService } from '../mail/mail.service';
import { QueryListingsDto } from './dto/query-listings.dto';
import { ListingsService } from './listings.service';
import { publicListingWhere } from './listing-visibility';

type Channels = Pick<SavedSearch, 'inApp' | 'email' | 'priceDrops'>;
type Match = Awaited<ReturnType<ListingsService['savedSearchMatches']>>[number];
const select = {
  id: true,
  criteria: true,
  inApp: true,
  email: true,
  priceDrops: true,
};

export function savedCriteria(q: QueryListingsDto) {
  const {
    centerLatitude,
    centerLongitude,
    radiusKilometers,
    minPrice,
    maxPrice,
  } = q;
  const invalid = () =>
    new BadRequestException('Choose valid search filters before saving.');
  if (
    (minPrice != null && maxPrice != null && minPrice > maxPrice) ||
    (radiusKilometers != null &&
      (centerLatitude == null || centerLongitude == null))
  )
    throw invalid();
  let attributeFilters: string | undefined;
  if (q.attributeFilters) {
    let attrs: unknown;
    try {
      attrs = JSON.parse(q.attributeFilters);
    } catch {
      throw invalid();
    }
    if (!attrs || typeof attrs !== 'object' || Array.isArray(attrs))
      throw invalid();
    const entries = Object.entries(attrs).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    if (
      entries.some(
        ([key, value]) =>
          !key.trim() ||
          !['string', 'boolean', 'number'].includes(typeof value),
      )
    )
      throw invalid();
    if (entries.length)
      attributeFilters = JSON.stringify(Object.fromEntries(entries));
  }
  const filters = {
    bounds: q.bounds,
    search: q.search?.trim() || undefined,
    categorySlug: q.categorySlug?.trim() || undefined,
    location: q.location?.trim() || undefined,
    centerLatitude,
    centerLongitude,
    radiusKilometers,
    minPrice,
    maxPrice,
    attributeFilters,
  };
  if (
    ![
      filters.bounds,
      filters.search,
      filters.categorySlug,
      filters.location,
      radiusKilometers,
      minPrice,
      maxPrice,
      attributeFilters,
    ].some((v) => v != null) ||
    JSON.stringify(filters).length > 4096
  )
    throw invalid();
  return { ...filters, sort: q.sort ?? 'recommended' };
}

function snapshot(row: Match) {
  return {
    listingId: row.id,
    price: row.price,
    currency: row.currency,
    observedAt: row.updatedAt,
  };
}

@Injectable()
export class SavedSearchesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SavedSearchesService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  constructor(
    private readonly db: PrismaService,
    private readonly listings: ListingsService,
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
  ) {}
  onModuleInit() {
    const tick = async () => {
      if (this.running) return;
      this.running = true;
      try {
        await this.sweep();
      } catch {
        this.logger.warn(
          'Saved search job failed. Check the B15 migration and database.',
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
  list(userId: string) {
    return this.db.savedSearch.findMany({
      where: { userId },
      select,
      orderBy: { createdAt: 'desc' },
    });
  }
  async save(userId: string, query: QueryListingsDto) {
    const criteria = savedCriteria(query);
    const fingerprint = createHash('sha256')
      .update(JSON.stringify(criteria))
      .digest('hex');
    const where = { userId_fingerprint: { userId, fingerprint } };
    const existing = await this.db.savedSearch.findUnique({ where, select });
    if (existing) return existing;
    const baseline = await this.listings.savedSearchMatches(userId, criteria);
    try {
      return await this.db.savedSearch.create({
        data: {
          userId,
          criteria,
          fingerprint,
          matches: { createMany: { data: baseline.map(snapshot) } },
        },
        select,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        return this.db.savedSearch.findUniqueOrThrow({ where, select });
      throw error;
    }
  }
  async update(userId: string, id: string, channels: Channels) {
    const current = await this.db.savedSearch.findFirst({
      where: { id, userId },
      select: { ...select, user: { select: { emailVerified: true } } },
    });
    if (!current) throw new NotFoundException();
    if (channels.email && !current.user.emailVerified)
      throw new BadRequestException(
        'Verify your email before enabling alerts.',
      );
    // Resume from current inventory without replaying the muted period.
    const resume =
      !current.inApp && !current.email && (channels.inApp || channels.email);
    const baseline = resume
      ? await this.listings.savedSearchMatches(
          userId,
          current.criteria as QueryListingsDto,
        )
      : [];
    return this.db.savedSearch.update({
      where: { id, userId },
      data: {
        ...channels,
        ...(resume
          ? {
              matches: {
                deleteMany: {},
                createMany: { data: baseline.map(snapshot) },
              },
            }
          : {}),
      },
      select,
    });
  }
  async remove(userId: string, id: string) {
    const result = await this.db.savedSearch.deleteMany({
      where: { id, userId },
    });
    if (!result.count) throw new NotFoundException();
    return { removed: true };
  }
  async sweep() {
    const searches = await this.db.savedSearch.findMany({
      where: {
        user: { deactivatedAt: null },
        OR: [{ email: true }, { inApp: true }],
      },
    });
    for (const search of searches) {
      try {
        await this.check(search);
      } catch {
        this.logger.warn('Could not refresh saved search ' + search.id);
      }
    }
  }
  private async check(search: SavedSearch) {
    const { id: searchId, userId } = search;
    const rows = await this.listings.savedSearchMatches(
      userId,
      search.criteria as QueryListingsDto,
    );
    const seen = await this.db.savedSearchMatch.findMany({
      where: { searchId },
    });
    const previous = new Map(seen.map((row) => [row.listingId, row]));
    for (const row of rows) {
      const before = previous.get(row.id);
      if (
        before &&
        (before.observedAt > row.updatedAt ||
          (row.currency === before.currency && row.price.eq(before.price)))
      )
        continue;
      const drop =
        before &&
        before.currency === row.currency &&
        row.price.lt(before.price);
      if (!before || drop) {
        const subscription = await this.db.savedSearch.findFirst({
          where: {
            id: searchId,
            userId,
            updatedAt: search.updatedAt,
            user: { deactivatedAt: null },
          },
          include: {
            user: {
              select: {
                email: true,
                emailVerified: true,
                alertPreferences: { select: { priceDrops: true } },
              },
            },
          },
        });
        if (!subscription || (!subscription.inApp && !subscription.email))
          return;
        if (
          !drop ||
          (subscription.priceDrops &&
            subscription.user.alertPreferences?.priceDrops !== false)
        ) {
          const visible = await this.db.listing.findFirst({
            where: {
              ...publicListingWhere(),
              id: row.id,
              updatedAt: row.updatedAt,
              seller: { deactivatedAt: null },
            },
            select: { id: true },
          });
          if (!visible) continue;
          const key = drop
            ? 'price:' + row.id + ':' + row.updatedAt.toISOString()
            : 'search:match:' + row.id;
          const title = drop
            ? 'Price dropped on a matching listing'
            : 'New saved search match';
          const body =
            row.title +
            ' — ' +
            row.currency +
            ' ' +
            row.price.toFixed(2) +
            (drop ? ' (was ' + before.price.toFixed(2) + ')' : '');
          const deepLink = '/listings/' + row.id;
          if (subscription.inApp)
            await this.notifications.createNotification({
              userId,
              listingId: row.id,
              eventKey: key,
              type: 'LISTING',
              title,
              body,
              metadata: { deepLink, searchId },
            });
          if (subscription.email && subscription.user.emailVerified) {
            const delivered = await this.sendEmail(
              subscription,
              key,
              title,
              body,
              deepLink,
            );
            if (!delivered) continue;
          }
        }
      }
      const data = snapshot(row);
      if (before)
        await this.db.savedSearchMatch.updateMany({
          where: { searchId, listingId: row.id, observedAt: before.observedAt },
          data,
        });
      else
        await this.db.savedSearchMatch.createMany({
          data: [{ searchId, ...data }],
          skipDuplicates: true,
        });
    }
  }
  private async sendEmail(
    search: SavedSearch & { user: { email: string } },
    event: string,
    subject: string,
    body: string,
    path: string,
  ) {
    const userId = search.userId;
    const key = 'email:' + event;
    // Separate the temporary worker lease from the durable delivery receipt.
    const lease = 'pending:' + key;
    const createdAt = new Date();
    await this.db.alertEvent.deleteMany({
      where: {
        userId,
        key: lease,
        createdAt: { lt: new Date(Date.now() - 600000) },
      },
    });
    const claim = await this.db.alertEvent.createMany({
      data: [{ userId, key: lease, createdAt }],
      skipDuplicates: true,
    });
    if (!claim.count) return false;
    const owned = { userId, key: lease, createdAt };
    try {
      const sent = await this.db.alertEvent.findUnique({
        where: { userId_key: { userId, key } },
      });
      if (sent) return true;
      const active = await this.db.savedSearch.findFirst({
        where: {
          id: search.id,
          userId,
          email: true,
          updatedAt: search.updatedAt,
          user: {
            emailVerified: true,
            email: search.user.email,
            deactivatedAt: null,
          },
        },
        select: { id: true },
      });
      if (!active) return false;
      const base = (process.env.WEB_APP_URL || 'http://localhost:3000').replace(
        /\/$/,
        '',
      );
      const result = await this.mail.sendMail({
        to: search.user.email,
        idempotencyKey: userId + ':' + key,
        subject,
        text:
          body +
          '\n' +
          base +
          path +
          '\n\nManage alerts or unsubscribe: ' +
          base +
          '/saved#search-' +
          search.id,
      });
      if (result.enabled && result.accepted.length && !result.rejected.length) {
        await this.db.alertEvent.updateMany({ where: owned, data: { key } });
        return true;
      }
    } catch {
      this.logger.warn('Saved search email delivery failed');
    } finally {
      await this.db.alertEvent.deleteMany({ where: owned });
    }
    return false;
  }
}
