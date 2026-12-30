import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import {
  assess,
  duplicateEvidence,
  defaults,
  estimate,
  normalize,
  Rules,
  similarity,
  Item,
} from './listing-signals';
import { publicListingWhere } from './listing-visibility';

const key = 'listingReviewRules';
const summary = {
  id: true,
  title: true,
  price: true,
  currency: true,
  location: true,
  attributes: true,
  categoryId: true,
  sellerId: true,
} as const;
const candidate = {
  ...summary,
  description: true,
  images: {
    orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }],
    select: { id: true, url: true, mediaAsset: { select: { metadata: true } } },
  },
} satisfies Prisma.ListingSelect;
const review = {
  ...candidate,
  status: true,
  reports: {
    where: { status: { in: ['OPEN', 'REVIEWED'] } },
    orderBy: { createdAt: 'desc' },
    take: 5,
    select: { id: true, reason: true, details: true },
  },
  updatedAt: true,
  submittedAt: true,
  createdAt: true,
  reviewEvents: { orderBy: { createdAt: 'desc' }, take: 4 },
  _count: { select: { reports: true } },
} satisfies Prisma.ListingSelect;
type Ad = Prisma.ListingGetPayload<{ select: typeof review }>;
type Match = NonNullable<ReturnType<typeof duplicateEvidence>> & {
  id: string;
  title: string;
  description: string;
  status: string;
  price: string;
  currency: string;
  createdAt: Date;
  sameSeller: boolean;
  points: number;
  cover?: string;
};
export const appealKey = (ad: { id: string; submittedAt: Date | null }) =>
  ad.id + '/' + (ad.submittedAt?.toISOString() ?? 'original');

export function validatedRules(value: unknown) {
  const rules = value as Rules;
  const valid = (v: number) => Number.isInteger(v) && v >= 0 && v <= 100;
  if (
    !rules ||
    !valid(rules.threshold) ||
    rules.threshold < 1 ||
    !valid(rules.urgent) ||
    rules.urgent <= rules.threshold ||
    !Array.isArray(rules.keywords) ||
    rules.keywords.length > 100 ||
    rules.keywords.some(
      (k) => typeof k !== 'string' || !normalize(k) || k.length > 64,
    ) ||
    !rules.weights ||
    Object.keys(rules.weights).length !==
      Object.keys(defaults.weights).length ||
    !Object.keys(defaults.weights).every((k) =>
      valid(rules.weights[k as keyof Rules['weights']]),
    )
  )
    throw new BadRequestException(
      'Check the risk thresholds, weights and keyword list.',
    );
  return {
    threshold: rules.threshold,
    urgent: rules.urgent,
    weights: rules.weights,
    keywords: [...new Set(rules.keywords.map((k) => k.trim()))],
  };
}

@Injectable()
export class ListingReviewService {
  constructor(private readonly db: PrismaService) {}
  async rules() {
    const row = await this.db.marketplaceSetting.findUnique({ where: { key } });
    return row ? validatedRules(row.value) : defaults;
  }
  async configure(actorId: string, input: unknown) {
    const value = validatedRules(input);
    await this.db.$transaction([
      this.db.marketplaceSetting.upsert({
        where: { key },
        create: { key, value },
        update: { value },
      }),
      this.db.listingReviewEvent.create({
        data: {
          actorId,
          action: 'RULES',
          note: 'Review rules updated',
          evidence: value,
        },
      }),
    ]);
    return value;
  }
  async appeal(
    sellerId: string,
    id: string,
    note: string,
    version: string,
    tx: Prisma.TransactionClient,
    mode: 'FREE' | 'PAID',
  ) {
    const ad = await tx.listing.findFirst({
      where: { id, sellerId, status: 'REJECTED' },
    });
    if (!ad) throw new NotFoundException('Rejected listing not found');
    if (ad.reviewedAt?.toISOString() !== version || note.trim().length < 10)
      throw new BadRequestException(
        'Refresh your listing and provide at least 10 characters.',
      );
    const existing = await tx.listingReviewEvent.findUnique({
      where: { appealKey: appealKey(ad) },
    });
    if (existing)
      throw new ConflictException(
        'Already appealed. Edit the listing to resubmit.',
      );
    const claim = await tx.listing.updateMany({
      where: { id, sellerId, status: 'REJECTED', updatedAt: ad.updatedAt },
      data: {
        status: 'PENDING',
        listingPaymentMode: mode,
        reviewedById: null,
        reviewedAt: null,
        rejectedAt: null,
        rejectionReason: null,
        approvedAt: null,
        publishedAt: null,
        expiresAt: null,
      },
    });
    if (!claim.count)
      throw new ConflictException('Refresh this listing before appealing.');
    await tx.listingReviewEvent.create({
      data: {
        listingId: id,
        actorId: sellerId,
        action: 'APPEAL',
        note: note.trim(),
        appealKey: appealKey(ad),
        evidence: { rejection: ad.rejectionReason },
      },
    });
    return { status: 'PENDING' };
  }
  async market(target: Item) {
    const rows = await this.db.listing.findMany({
      where: {
        ...publicListingWhere(),
        categoryId: target.categoryId,
        currency: target.currency,
        seller: { deactivatedAt: null },
        sellerId: { not: target.sellerId },
        price: { gt: 0 },
      },
      orderBy: { publishedAt: 'desc' },
      take: 500,
      select: summary,
    });
    return estimate(target, rows);
  }
  async quote(
    sellerId: string,
    slug: string,
    title: string,
    location: string,
    attributes: Record<string, unknown>,
  ) {
    const category = await this.db.category.findUnique({ where: { slug } });
    if (!category?.isActive)
      throw new BadRequestException('Select an active category.');
    return {
      estimate: await this.market({
        sellerId,
        categoryId: category.id,
        title,
        location,
        attributes,
        id: '',
        price: 0,
        currency: 'AED',
      }),
    };
  }
  private async evaluate(ad: Ad, rules: Rules) {
    const start = ad.submittedAt ?? ad.createdAt;
    const [market, burst, prior] = await Promise.all([
      this.market(ad),
      this.db.listing.count({
        where: {
          sellerId: ad.sellerId,
          submittedAt: { gte: new Date(+start - 3600000), lte: start },
        },
      }),
      this.db.listingReviewEvent.count({
        where: {
          listing: { sellerId: ad.sellerId },
          listingId: { not: ad.id },
          action: 'VIOLATION',
          createdAt: { gte: new Date(Date.now() - 90 * 86400000) },
        },
      }),
    ]);
    const result = assess(ad, [], rules, market, burst, prior);
    return {
      ad,
      market,
      result,
      matches: [] as Match[],
      appeal:
        ad.reviewEvents.find((e) => e.appealKey === appealKey(ad))?.note ??
        null,
    };
  }
  private async batch(ads: Ad[], rules: Rules) {
    const rows = await Promise.all(ads.map((ad) => this.evaluate(ad, rules)));
    // Walk all eligible ads in bounded batches, sharing each read across the queue page.
    let cursor = '';
    const imageCheck =
      rules.weights.photo > 0 && rows.some((r) => r.ad.images.length);
    const textCheck = rules.weights.duplicate > 0;
    while (rows.length && (textCheck || imageCheck)) {
      const others = await this.db.listing.findMany({
        where: {
          id: { gt: cursor },
          ...(!imageCheck
            ? { categoryId: { in: ads.map((ad) => ad.categoryId) } }
            : {}),
          status: { in: ['ACTIVE', 'PENDING', 'APPROVED_UNPAID', 'PAUSED'] },
        },
        orderBy: { id: 'asc' },
        take: 250,
        select: {
          id: true,
          sellerId: true,
          title: true,
          description: true,
          categoryId: true,
          price: true,
          createdAt: true,
          currency: true,
          status: true,
          images: {
            ...candidate.images,
            where: imageCheck ? {} : { id: { in: [] } },
          },
        },
      });
      for (const row of rows) {
        for (const other of others) {
          const ev = duplicateEvidence(row.ad, other);
          if (!ev) continue;
          const points =
            (ev.text ? rules.weights.duplicate : 0) +
            (ev.photo ? rules.weights.photo : 0);
          if (!points) continue;
          const { id, title, description, status, price, currency, createdAt } =
            other;
          row.matches.push({
            ...ev,
            id,
            title,
            description,
            status,
            price: String(price),
            currency,
            createdAt,
            sameSeller: row.ad.sellerId === other.sellerId,
            points,
            cover: other.images[0]?.url,
          });
          row.matches.sort(
            (a, b) =>
              b.points - a.points ||
              b.descriptionPercent - a.descriptionPercent ||
              b.titlePercent - a.titlePercent,
          );
          if (row.matches.length > 5) row.matches.pop();
          const flags = assess(row.ad, [other], rules, null, 0, 0).flags;
          for (const f of flags)
            if (!row.result.flags.some((g) => g.key === f.key))
              row.result.flags.push(f);
        }
      }
      if (others.length < 250) break;
      cursor = others[others.length - 1].id;
    }
    return rows.map(({ ad, market, result, appeal, matches }) => {
      const score = Math.min(
        100,
        result.flags.reduce((sum, f) => sum + f.points, 0),
      );
      const level =
        score >= rules.urgent
          ? 'Urgent'
          : score >= rules.threshold
            ? 'Flagged'
            : 'Standard';
      const evidenceId = createHash('sha256')
        .update(
          JSON.stringify([
            ad.updatedAt,
            result.flags,
            matches,
            ad.reports.map((r) => r.id),
          ]),
        )
        .digest('hex');
      const dismissed = ad.reviewEvents.some(
        (event) =>
          event.action === 'FALSE_ALERT' &&
          (event.evidence as { evidenceId?: string } | null)?.evidenceId ===
            evidenceId,
      );
      return {
        id: ad.id,
        evidenceId,
        dismissed,
        status: ad.status,
        spin: (ad.attributes as { __spin?: boolean } | null)?.__spin === true,
        createdAt: ad.createdAt,
        matches,
        openReports: ad.reports.map((r) => ({
          ...r,
          reason: r.reason.replace(/( · Photo \d+) · [a-f0-9-]{36}$/i, '$1'),
          photo: ad.images.find((i) => r.reason.endsWith(' · ' + i.id))?.url,
        })),
        title: ad.title,
        description: ad.description,
        price: ad.price,
        currency: ad.currency,
        location: ad.location,
        images: ad.images.map((i) => i.url),
        version: ad.updatedAt.toISOString(),
        reports: ad._count.reports,
        history: ad.reviewEvents,
        appeal,
        market,
        score,
        level,
        flags: result.flags,
      };
    });
  }
  async inspect(id: string) {
    const ad = await this.db.listing.findUnique({
      where: { id },
      select: review,
    });
    if (!ad) throw new NotFoundException();
    return (await this.batch([ad], await this.rules()))[0];
  }
  async dismiss(actorId: string, id: string, evidenceId: string, note: string) {
    const item = await this.inspect(id);
    if (!note.trim() || !item.flags.length)
      throw new BadRequestException('Explain why this alert is incorrect.');
    if (item.status !== 'ACTIVE' || item.evidenceId !== evidenceId)
      throw new ConflictException('The evidence changed. Refresh the listing.');
    return this.db.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        { updatedAt: Date }[]
      >`SELECT "updatedAt" FROM "Listing" WHERE id=${id} AND status='ACTIVE' FOR UPDATE`;
      if (locked[0]?.updatedAt.toISOString() !== item.version)
        throw new ConflictException('Listing changed during review.');
      const previous = await tx.listingReviewEvent.findFirst({
        where: {
          listingId: id,
          action: 'FALSE_ALERT',
          evidence: { path: ['evidenceId'], equals: evidenceId },
        },
      });
      if (!previous)
        await tx.listingReviewEvent.create({
          data: {
            actorId,
            listingId: id,
            action: 'FALSE_ALERT',
            note: note.trim(),
            evidence: {
              evidenceId,
              version: item.version,
              score: item.score,
              flags: item.flags,
            },
          },
        });
      return { dismissed: true };
    });
  }
  async queue(
    page: number,
    scope = 'pending',
    listingId?: string,
    search?: string,
  ) {
    const where: Prisma.ListingWhereInput = {
      ...(listingId
        ? { id: listingId, status: { not: 'DELETED' } }
        : scope === 'reported'
          ? {
              status: { not: 'DELETED' },
              reports: { some: { status: { in: ['OPEN', 'REVIEWED'] } } },
            }
          : { status: scope === 'active' ? 'ACTIVE' : 'PENDING' }),
      ...(search?.trim()
        ? {
            OR: [
              { title: { contains: search.trim(), mode: 'insensitive' } },
              { id: search.trim() },
            ],
          }
        : {}),
    };
    const [rules, ads, total, history, cleared, confirmed] = await Promise.all([
      this.rules(),
      this.db.listing.findMany({
        where,
        orderBy: [
          { submittedAt: scope === 'active' ? 'desc' : 'asc' },
          { id: 'asc' },
        ],
        skip: (page - 1) * 12,
        take: 12,
        select: review,
      }),
      this.db.listing.count({ where }),
      this.db.listingReviewEvent.findMany({
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: { listing: { select: { title: true } } },
      }),
      this.db.listingReviewEvent.count({ where: { action: 'FALSE_ALERT' } }),
      this.db.listingReviewEvent.count({ where: { action: 'VIOLATION' } }),
    ]);
    return {
      rules,
      rows: (await this.batch(ads, rules)).sort((a, b) => b.score - a.score),
      total,
      history,
      cleared,
      confirmed,
    };
  }
  private async alsoViewed(id: string) {
    const since = new Date(Date.now() - 30 * 86400000);
    const rows = await this.db.$queryRaw<{ listingId: string }[]>`
      SELECT v."listingId" FROM "ListingView" v
      WHERE v."viewedAt" >= ${since} AND v."listingId" <> ${id}
      AND v."viewerId" IN (
        SELECT "viewerId" FROM "ListingView"
        WHERE "listingId" = ${id} AND "viewerId" IS NOT NULL AND "viewedAt" >= ${since}
      )
      GROUP BY v."listingId" HAVING COUNT(DISTINCT v."viewerId") >= 5
      ORDER BY COUNT(DISTINCT v."viewerId") DESC LIMIT 12`;
    return rows.map((r) => r.listingId);
  }
  async picks(userId?: string, id?: string) {
    const visible = {
      ...publicListingWhere(),
      category: { isActive: true },
      seller: { deactivatedAt: null },
    };
    const anchor = id
      ? await this.db.listing.findFirst({
          where: { ...visible, id },
          select: summary,
        })
      : null;
    if (id && !anchor) throw new NotFoundException();
    const [saved, views, searches] = userId
      ? await Promise.all([
          this.db.savedListing.findMany({
            where: { userId, listing: visible },
            orderBy: { createdAt: 'desc' },
            take: 20,
            select: { listing: { select: summary } },
          }),
          this.db.listingView.findMany({
            where: { viewerId: userId, listing: visible },
            orderBy: { viewedAt: 'desc' },
            take: 30,
            select: { listing: { select: summary } },
          }),
          this.db.savedSearchMatch.findMany({
            where: { search: { userId } },
            take: 100,
            select: { listingId: true },
          }),
        ])
      : [[], [], []];
    const recent = [
      ...new Map(views.map((v) => [v.listing.id, v.listing])).values(),
    ].slice(0, 8);
    const since = new Date(Date.now() - 7 * 86400000);
    const pool = await this.db.listing.findMany({
      where: {
        ...visible,
        ...(anchor ? { categoryId: anchor.categoryId, id: { not: id } } : {}),
        ...(userId ? { sellerId: { not: userId } } : {}),
      },
      select: {
        ...summary,
        _count: {
          select: {
            views: { where: { viewedAt: { gte: since } } },
            savedBy: { where: { createdAt: { gte: since } } },
          },
        },
      },
      orderBy: { publishedAt: 'desc' },
      take: 400,
    });
    const rank = (score: (row: (typeof pool)[number]) => number) =>
      pool
        .map((r) => ({ id: r.id, score: score(r) }))
        .sort((a, b) => b.score - a.score)
        .map((r) => r.id);
    const candidates = new Map(pool.map((row) => [row.id, row]));
    const trending = rank((r) => r._count.views + 4 * r._count.savedBy).filter(
      (id) =>
        Boolean(
          candidates.get(id)?._count.views ||
          candidates.get(id)?._count.savedBy,
        ),
    );
    const related = anchor ? rank((r) => similarity(anchor, r)) : [];
    const lower = anchor
      ? related.filter((key) => {
          const row = candidates.get(key);
          return (
            row &&
            row.currency === anchor.currency &&
            Number(row.price) > 0 &&
            Number(row.price) < Number(anchor.price)
          );
        })
      : [];
    const seller = anchor
      ? await this.db.listing.findMany({
          where: {
            ...visible,
            id: { not: anchor.id },
            sellerId: anchor.sellerId,
          },
          orderBy: { publishedAt: 'desc' },
          take: 3,
          select: { id: true },
        })
      : [];
    const area = recent[0]?.location ?? saved[0]?.listing.location;
    const nearby = area
      ? trending.filter(
          (key) =>
            normalize(candidates.get(key)?.location ?? '') === normalize(area),
        )
      : [];
    const interests = [...saved.map((s) => s.listing), ...recent];
    const personal =
      interests.length || searches.length
        ? rank(
            (r) =>
              Math.max(0, ...interests.map((i) => similarity(i, r))) +
              (searches.some((s) => s.listingId === r.id) ? 5 : 0),
          ).filter((v) => !interests.some((i) => i.id === v))
        : [];
    return {
      trending: anchor ? [] : trending.slice(0, 8),
      nearby: nearby.slice(0, 8),
      lower: lower.slice(0, 3),
      seller: seller.map((r) => r.id),
      together: anchor ? await this.alsoViewed(anchor.id) : [],
      related: related.slice(0, 6),
      personal: personal.slice(0, 8),
      recent: recent.map((r) => r.id),
    };
  }
}
