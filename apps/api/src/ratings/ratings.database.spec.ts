import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RatingsService } from './ratings.service';

jest.setTimeout(120000);
const dbTests =
  process.env.A06_DATABASE_TEST === '1' ? describe : describe.skip;
dbTests('A06 qualified ratings and moderation PostgreSQL', () => {
  const db = new PrismaService();
  const sellerId = randomUUID(),
    buyerId = randomUUID(),
    strangerId = randomUUID();
  const ids = [sellerId, buyerId, strangerId];
  const categoryId = randomUUID(),
    listingId = randomUUID();
  const notifications = new NotificationsService(db);
  const service = new RatingsService(db, notifications);
  const actor = { id: buyerId, role: 'USER' };
  const admin = { id: sellerId };
  async function interact(twoWay = true, acceptedOffer = false) {
    return db.conversation.create({
      data: {
        listingId,
        participants: { create: [{ userId: buyerId }, { userId: sellerId }] },
        messages: {
          create: [
            {
              senderId: buyerId,
              type: acceptedOffer ? 'OFFER' : 'TEXT',
              legacyBody: 'Interested',
              ...(acceptedOffer
                ? { offerStatus: 'ACCEPTED', offerAmount: 10 }
                : {}),
            },
            ...(twoWay
              ? [
                  {
                    senderId: sellerId,
                    type: 'TEXT' as const,
                    legacyBody: 'Available',
                  },
                ]
              : []),
          ],
        },
      },
    });
  }
  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: ids.map((id) => ({
        id,
        email: `a06-${id}@example.invalid`,
        displayName: 'A06 isolated test',
      })),
    });
    await db.category.create({
      data: {
        id: categoryId,
        name: 'A06 isolated test',
        slug: `a06-test-${categoryId}`,
      },
    });
    await db.listing.create({
      data: {
        id: listingId,
        sellerId,
        categoryId,
        title: 'A06 isolated listing',
        description: 'Test',
        price: 10,
        location: 'Test',
        status: 'ACTIVE',
      },
    });
  });
  beforeEach(async () => {
    await db.sellerRating.deleteMany({ where: { sellerId } });
    await db.notification.deleteMany({ where: { userId: sellerId } });
    await db.conversation.deleteMany({ where: { listingId } });
    await db.user.update({
      where: { id: sellerId },
      data: { reputationScore: 0 },
    });
  });
  afterAll(async () => {
    await db.notification.deleteMany({ where: { userId: { in: ids } } });
    await db.transaction.deleteMany({ where: { userId: { in: ids } } });
    await db.sellerRating.deleteMany({ where: { sellerId } });
    await db.conversation.deleteMany({ where: { listingId } });
    await db.listing.deleteMany({ where: { id: listingId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });

  it('rejects strangers, self-ratings, staff and one-sided conversations', async () => {
    await expect(
      service.upsertListingRating(actor, listingId, { stars: 5 }),
    ).rejects.toThrow('qualifying interaction');
    await expect(
      service.upsertListingRating({ id: sellerId, role: 'USER' }, listingId, {
        stars: 5,
      }),
    ).rejects.toThrow('own seller');
    await expect(
      service.upsertListingRating({ id: buyerId, role: 'ADMIN' }, listingId, {
        stars: 5,
      }),
    ).rejects.toThrow('Administrators');
    await interact(false);
    expect(
      (await service.getListingRatingEligibility(actor, listingId)).eligible,
    ).toBe(false);
    await expect(
      service.upsertListingRating(actor, listingId, { stars: 5 }),
    ).rejects.toThrow('qualifying interaction');
  });

  it('recognizes an accepted buyer offer but never treats platform fees as purchases', async () => {
    await interact(false, true);
    expect(
      (await service.getListingRatingEligibility(actor, listingId)).eligible,
    ).toBe(true);
    await service.upsertListingRating(actor, listingId, { stars: 4 });
    await db.transaction.create({
      data: {
        userId: strangerId,
        listingId,
        type: 'LISTING_FEE',
        status: 'SUCCEEDED',
        amount: 25,
        currency: 'AED',
      },
    });
    await expect(
      service.upsertListingRating({ id: strangerId, role: 'USER' }, listingId, {
        stars: 1,
      }),
    ).rejects.toThrow('qualifying interaction');
  });

  it('stores one buyer/listing row under simultaneous submissions and reconciles the approved summary', async () => {
    await interact();
    await Promise.all([
      service.upsertListingRating(actor, listingId, { stars: 4 }),
      service.upsertListingRating(actor, listingId, { stars: 5 }),
    ]);
    expect(
      await db.sellerRating.count({ where: { raterId: buyerId, listingId } }),
    ).toBe(1);
    const rating = await db.sellerRating.findFirstOrThrow({
      where: { raterId: buyerId, listingId },
    });
    await service.moderateReview(admin, rating.id, { status: 'APPROVED' });
    expect(await service.getSellerSummary(sellerId)).toMatchObject({
      ratingCount: 1,
      reviewCount: 0,
      averageRating: rating.stars,
      reputationScore: rating.stars * 20,
    });
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: sellerId } }))
        .reputationScore,
    ).toBe(rating.stars * 20);
  });

  it('keeps pending/hidden/rejected text, stars, internal notes and notifications private', async () => {
    await interact();
    const { rating } = await service.upsertListingRating(actor, listingId, {
      stars: 5,
      review: 'Private pending feedback',
    });
    expect((await service.getMyListingRating(buyerId, listingId))?.review).toBe(
      'Private pending feedback',
    );
    expect(await service.listSellerReviews(sellerId)).toEqual([]);
    expect(await service.listReceived(sellerId)).toEqual([]);
    expect((await service.getSellerSummary(sellerId)).ratingCount).toBe(0);
    await service.moderateReview(admin, rating.id, {
      status: 'APPROVED',
      note: 'Private moderator note',
    });
    const [publicReview] = await service.listSellerReviews(sellerId);
    expect(publicReview).not.toHaveProperty('reviewModerationNote');
    expect(await service.getSellerSummary(sellerId)).toMatchObject({
      ratingCount: 1,
      reviewCount: 1,
      averageRating: 5,
    });
    for (const status of ['HIDDEN', 'REJECTED'] as const) {
      await service.moderateReview(admin, rating.id, { status });
      expect(await service.getSellerSummary(sellerId)).toMatchObject({
        ratingCount: 0,
        reviewCount: 0,
        averageRating: null,
        reputationScore: 0,
      });
      expect(await service.listSellerReviews(sellerId)).toEqual([]);
    }
    const feed = await notifications.findMine(sellerId, {});
    expect(JSON.stringify(feed)).not.toContain('Private pending feedback');
    expect(JSON.stringify(feed)).not.toContain('Private moderator note');
    expect(feed[0].metadata).not.toHaveProperty('stars');
  });

  it('re-moderates edits and prevents withdrawal or removing text from bypassing moderation', async () => {
    await interact();
    const { rating } = await service.upsertListingRating(actor, listingId, {
      stars: 5,
      review: 'Original',
    });
    await service.moderateReview(admin, rating.id, { status: 'APPROVED' });
    const edited = await service.upsertListingRating(actor, listingId, {
      stars: 1,
      review: 'Original',
    });
    expect(edited.rating.reviewStatus).toBe('PENDING');
    expect(edited.summary.ratingCount).toBe(0);
    await expect(
      service.moderateReview(admin, rating.id, {
        status: 'APPROVED',
        expectedUpdatedAt: new Date(0).toISOString(),
      }),
    ).rejects.toThrow('changed');
    await service.moderateReview(admin, rating.id, { status: 'REJECTED' });
    const noText = await service.upsertListingRating(actor, listingId, {
      stars: 5,
    });
    expect(noText.rating.reviewStatus).toBe('PENDING');
    await service.removeListingRating(buyerId, listingId);
    const resubmitted = await service.upsertListingRating(actor, listingId, {
      stars: 5,
    });
    expect(resubmitted.rating.id).toBe(rating.id);
    expect(resubmitted.rating.reviewStatus).toBe('PENDING');
    expect(await db.sellerRating.count({ where: { sellerId } })).toBe(1);
    await service.deleteReview(admin, rating.id);
    expect((await service.getSellerSummary(sellerId)).ratingCount).toBe(0);
  });
});
