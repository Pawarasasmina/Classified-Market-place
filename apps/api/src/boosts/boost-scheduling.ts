import { BadRequestException, Logger } from '@nestjs/common';
import { BoostPlacement, BoostStatus, Prisma } from '@prisma/client';
import { ListingsIndexer } from '../search/indexers/listings.indexer';

export const slotKey = 'boost.slots.';
export const defaultSlots = 3;
export const topPlacements: BoostPlacement[] = [
  'CATEGORY_TOP',
  'CATEGORY_PRIORITY',
  'TOP_LISTING',
];
export const paidBoost = {
  transaction: { status: 'SUCCEEDED', type: 'BOOST_PURCHASE' },
} satisfies Prisma.BoostWhereInput;

// Serialize capacity checks, payment claims and queue movement across API instances.
export async function lockBoosts(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(9041909)`;
}

export async function reserveListing(
  tx: Prisma.TransactionClient,
  listingId: string,
  startsAt: Date,
  endsAt: Date,
) {
  // The caller holds the boost lock through payment and reservation.
  const existing = await tx.boost.findFirst({
    where: {
      listingId,
      status: { in: ['ACTIVE', 'SCHEDULED'] },
      transaction: { status: { in: ['PENDING', 'SUCCEEDED'] } },
      OR: [
        { startsAt: { lt: endsAt }, endsAt: { gt: startsAt } },
        { status: 'SCHEDULED', transaction: { status: 'SUCCEEDED' } },
      ],
    },
    select: { id: true },
  });
  if (existing)
    throw new BadRequestException(
      'This listing already has an overlapping active or scheduled boost',
    );
}

export async function paidWindow(
  tx: Prisma.TransactionClient,
  categoryId: string,
  placement: BoostPlacement,
  requested: Date,
  end: Date,
  now: Date,
  fromQueue = false,
) {
  const startsAt = new Date(Math.max(requested.getTime(), now.getTime()));
  const endsAt = new Date(
    startsAt.getTime() + end.getTime() - requested.getTime(),
  );
  const waiting = { status: BoostStatus.SCHEDULED, startsAt, endsAt };
  if (requested > now) return waiting;
  if (topPlacements.includes(placement)) {
    const scope = {
      ...paidBoost,
      placement: { in: topPlacements },
      listing: { categoryId, status: 'ACTIVE' as const },
      startsAt: { lte: now },
    };
    const rule = await tx.marketplaceSetting.findUnique({
      where: { key: slotKey + categoryId },
    });
    const used = await tx.boost.count({
      where: { ...scope, status: 'ACTIVE', endsAt: { gt: now } },
    });
    if (used >= Number(rule?.value ?? defaultSlots)) return waiting;
    if (
      !fromQueue &&
      (await tx.boost.count({ where: { ...scope, status: 'SCHEDULED' } }))
    )
      return waiting;
  }
  return { status: BoostStatus.ACTIVE, startsAt, endsAt };
}

export async function syncBoosts(
  tx: Prisma.TransactionClient,
  ids: string[],
  now: Date,
) {
  if (!ids.length) return;
  const active = await tx.boost.findMany({
    where: {
      ...paidBoost,
      listingId: { in: ids },
      status: 'ACTIVE',
      startsAt: { lte: now },
      endsAt: { gt: now },
    },
    select: { listingId: true, endsAt: true },
    orderBy: { endsAt: 'desc' },
  });
  for (const id of new Set(ids)) {
    const rows = active.filter((row) => row.listingId === id);
    await tx.listing.update({
      where: { id },
      data: {
        boostedUntil: rows[0]?.endsAt ?? null,
        boostPriority: rows.length || null,
      },
    });
  }
}

export async function indexBoosts(
  indexer: ListingsIndexer | undefined,
  ids: string[],
) {
  if (!indexer) return;
  for (const id of new Set(ids)) {
    try {
      await indexer.indexListing({ id });
    } catch {
      Logger.warn('Could not refresh search placement for ' + id, 'Boosts');
    }
  }
}
