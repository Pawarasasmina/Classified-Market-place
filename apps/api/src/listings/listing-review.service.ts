import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  assess,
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
  images: { select: { url: true, mediaAsset: { select: { metadata: true } } } },
} as const;
const review = {
  ...candidate,
  updatedAt: true,
  submittedAt: true,
  createdAt: true,
  reviewEvents: { orderBy: { createdAt: 'desc' }, take: 4 },
  _count: { select: { reports: true } },
} as const;
type Ad = Prisma.ListingGetPayload<{ select: typeof review }>;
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
          images: {
            ...candidate.images,
            where: imageCheck ? {} : { id: { in: [] } },
          },
        },
      });
      for (const row of rows) {
        const matches = assess(row.ad, others, rules, null, 0, 0).flags;
        for (const f of matches)
          if (!row.result.flags.some((g) => g.key === f.key))
            row.result.flags.push(f);
      }
      if (
        others.length < 250 ||
        rows.every(
          (r) =>
            (!imageCheck ||
              !r.ad.images.length ||
              r.result.flags.some((f) => f.key === 'photo')) &&
            (!textCheck || r.result.flags.some((f) => f.key === 'duplicate')),
        )
      )
        break;
      cursor = others[others.length - 1].id;
    }
    return rows.map(({ ad, market, result, appeal }) => {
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
      return {
        id: ad.id,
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
  async queue(page: number) {
    const [rules, ads, total, history, cleared, confirmed] = await Promise.all([
      this.rules(),
      this.db.listing.findMany({
        where: { status: 'PENDING' },
        orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * 12,
        take: 12,
        select: review,
      }),
      this.db.listing.count({ where: { status: 'PENDING' } }),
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
    const trending = rank((r) => r._count.views + 4 * r._count.savedBy).filter(
      (id) =>
        pool.some((r) => r.id === id && (r._count.views || r._count.savedBy)),
    );
    const related = anchor ? rank((r) => similarity(anchor, r)) : [];
    const lower = anchor
      ? related.filter((key) =>
          pool.some(
            (r) =>
              r.id === key &&
              r.currency === anchor.currency &&
              Number(r.price) < Number(anchor.price) &&
              Number(r.price) > 0,
          ),
        )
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
      ? trending.filter((key) =>
          pool.some(
            (r) => r.id === key && normalize(r.location) === normalize(area),
          ),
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
