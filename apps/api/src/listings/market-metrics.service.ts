import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { publicListingWhere } from './listing-visibility';

export function period(value?: string) {
  return value === '7' ? 7 : value === '90' ? 90 : 30;
}
export type Day = {
  day: string;
  views: number;
  saves: number;
  inquiries: number;
  offers: number;
  boostViews: number;
};
export function summarize(rows: Day[]) {
  return rows.reduce(
    (a, r) => ({
      views: a.views + r.views,
      saves: a.saves + r.saves,
      inquiries: a.inquiries + r.inquiries,
      offers: a.offers + r.offers,
      boostViews: a.boostViews + r.boostViews,
    }),
    { views: 0, saves: 0, inquiries: 0, offers: 0, boostViews: 0 },
  );
}

@Injectable()
export class MarketMetricsService {
  constructor(private readonly db: PrismaService) {}
  async prices(id: string) {
    const listing = await this.db.listing.findFirst({
      where: {
        id,
        ...publicListingWhere(),
        category: { isActive: true },
        seller: { deactivatedAt: null },
      },
      select: { currency: true, price: true },
    });
    if (!listing) throw new NotFoundException('Listing not available');
    const points = await this.db.$queryRaw<{ amount: number; at: Date }[]>`
 SELECT price::float8 amount,"recordedAt" AS "at" FROM "ListingPricePoint"
 WHERE "listingId"=${id} AND currency=${listing.currency}
 AND id>COALESCE((SELECT max(id) FROM "ListingPricePoint" WHERE "listingId"=${id} AND currency<>${listing.currency}),0)
 ORDER BY id DESC LIMIT 60`;
    return {
      currency: listing.currency,
      current: Number(listing.price),
      points: points.reverse(),
    };
  }
  async seller(userId: string, days: number, id?: string) {
    if (
      id &&
      !(await this.db.listing.findFirst({
        where: { id, sellerId: userId, status: { not: 'DELETED' } },
        select: { id: true },
      }))
    )
      throw new NotFoundException('Listing not available');
    const filter = id ? Prisma.sql`AND id=${id}` : Prisma.empty;
    const rows = await this.db.$queryRaw<Day[]>`
 WITH owned AS (SELECT id FROM "Listing" WHERE "sellerId"=${userId} AND status<>'DELETED' ${filter}),
 window_start AS (SELECT (now() AT TIME ZONE 'UTC')::date - (${days}::int*2 - 1) AS start),
 dates AS (SELECT generate_series(start::timestamp,(now() AT TIME ZONE 'UTC')::date::timestamp,interval '1 day')::date d FROM window_start),
 activity AS (
 SELECT "viewedAt"::date d,1 v,0 s,0 c,0 o,("boostId" IS NOT NULL)::int b FROM "ListingView",window_start WHERE "listingId" IN (SELECT id FROM owned) AND "viewedAt">=start
 UNION ALL SELECT "createdAt"::date,0,1,0,0,0 FROM "SavedListing",window_start WHERE "listingId" IN (SELECT id FROM owned) AND "createdAt">=start
 UNION ALL SELECT "createdAt"::date,0,0,1,0,0 FROM "Conversation",window_start WHERE "listingId" IN (SELECT id FROM owned) AND "createdAt">=start
 UNION ALL SELECT m."createdAt"::date,0,0,0,1,0 FROM "Message" m JOIN "Conversation" c ON c.id=m."conversationId",window_start WHERE c."listingId" IN (SELECT id FROM owned) AND m."createdAt">=start AND m."deletedAt" IS NULL AND m."offerAmount" IS NOT NULL AND m."senderId"<>${userId}
 )
 SELECT to_char(dates.d,'YYYY-MM-DD') AS "day",coalesce(sum(v),0)::int views,coalesce(sum(s),0)::int saves,coalesce(sum(c),0)::int inquiries,coalesce(sum(o),0)::int offers,coalesce(sum(b),0)::int "boostViews"
 FROM dates LEFT JOIN activity USING(d) GROUP BY dates.d ORDER BY dates.d`;
    return {
      days,
      rows: rows.slice(days),
      current: summarize(rows.slice(days)),
      previous: summarize(rows.slice(0, days)),
    };
  }
  async moderation(days: number) {
    const since = new Date(Date.now() - days * 86400000);
    const [decisions, signals, sellers] = await Promise.all([
      this.db.listingReviewEvent.groupBy({
        by: ['action'],
        where: { createdAt: { gte: since }, listingId: { not: null } },
        _count: { _all: true },
      }),
      this.db.$queryRaw<
        { signal: string; total: number; cleared: number; confirmed: number }[]
      >`
 SELECT flag->>'key' AS signal,count(*)::int total,
 (count(*) FILTER (WHERE action='FALSE_ALERT'))::int cleared,(count(*) FILTER (WHERE action='VIOLATION'))::int confirmed
 FROM "ListingReviewEvent",LATERAL jsonb_array_elements(evidence->'flags') flag
 WHERE "createdAt">=${since} GROUP BY 1 ORDER BY 2 DESC`,
      this.db.$queryRaw<
        {
          sellerId: string;
          name: string;
          violations: number;
          reports: number;
          ads: number;
        }[]
      >`
 WITH events AS (
   SELECT DISTINCT "listingId", 1 AS violation, 0 AS reports
   FROM "ListingReviewEvent" WHERE action='VIOLATION' AND "createdAt">=${since}
   UNION ALL
   SELECT "listingId", 0, count(*)::int
   FROM "ListingReport" WHERE status='OPEN' AND "createdAt">=${since} GROUP BY "listingId"
 )
 SELECT l."sellerId",u.name, sum(e.violation)::int violations,sum(e.reports)::int reports,
   count(DISTINCT l.id)::int ads
 FROM events e JOIN "Listing" l ON l.id=e."listingId" JOIN "User" u ON u.id=l."sellerId"
 WHERE l.status NOT IN ('DRAFT','DELETED')
 GROUP BY l."sellerId",u.name HAVING sum(e.violation)>0 OR sum(e.reports)>=2
 ORDER BY violations DESC,reports DESC,l."sellerId" LIMIT 20`,
    ]);
    return {
      days,
      counts: Object.fromEntries(
        decisions.map((r) => [r.action, r._count._all]),
      ),
      signals,
      sellers,
    };
  }
}
