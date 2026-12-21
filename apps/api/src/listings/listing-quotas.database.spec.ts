import { randomUUID } from 'node:crypto';
import { ListingStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ListingsService } from './listings.service';

// Explicit opt-in: creates isolated records and removes only those records.
jest.setTimeout(30000);

const databaseTests =
  process.env.A04_DATABASE_TEST === '1' ? describe : describe.skip;
databaseTests('A04 PostgreSQL concurrent submissions', () => {
  const prisma = new PrismaService();
  const sellerId = randomUUID();
  const categoryId = randomUUID();
  const slug = `a04-test-${categoryId}`;
  let policy = {
    monthlyFreeListingLimit: 1,
    paidListingFee: new Prisma.Decimal(25),
    currency: 'AED',
    activeListingLimit: null as number | null,
    pendingListingLimit: null as number | null,
  };
  const sellerProfiles = {
    assertApprovedSeller: jest.fn(),
    getSellerListingPolicy: jest.fn(() => Promise.resolve(policy)),
  };
  const service = new ListingsService(
    prisma,
    undefined,
    undefined,
    undefined,
    sellerProfiles as never,
  );
  const input = (title: string) => ({
    categorySlug: slug,
    title,
    description: 'Isolated A04 concurrency test listing',
    price: 100,
    location: 'Test location',
  });
  const actor = { id: sellerId, role: 'USER' };

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.create({
      data: {
        id: sellerId,
        email: `a04-${sellerId}@example.invalid`,
        passwordHash: 'test-only-no-login',
        displayName: 'A04 test',
      },
    });
    await prisma.category.create({
      data: { id: categoryId, name: 'A04 isolated test', slug },
    });
    await prisma.walletAccount.create({
      data: { userId: sellerId, balance: 1000, currency: 'AED' },
    });
  });
  beforeEach(async () => {
    await prisma.listing.deleteMany({ where: { sellerId, categoryId } });
    policy = {
      ...policy,
      monthlyFreeListingLimit: 1,
      paidListingFee: new Prisma.Decimal(25),
      pendingListingLimit: null,
    };
  });
  afterAll(async () => {
    await prisma.walletLedger.deleteMany({
      where: { wallet: { userId: sellerId } },
    });
    await prisma.transaction.deleteMany({ where: { userId: sellerId } });
    await prisma.listing.deleteMany({ where: { sellerId, categoryId } });
    await prisma.user.deleteMany({ where: { id: sellerId } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.$disconnect();
  });

  it('allocates the final free slot once across concurrent creates', async () => {
    const results = await Promise.all([
      service.create(actor, input('First')),
      service.create(actor, input('Second')),
    ]);
    expect(results.map((item) => item.listingPaymentMode).sort()).toEqual([
      'FREE',
      'PAID',
    ]);
  });

  it('coordinates draft publishing with a simultaneous new submission', async () => {
    const draft = await prisma.listing.create({
      data: {
        sellerId,
        categoryId,
        title: 'Draft',
        description: 'Draft',
        price: 100,
        location: 'Test',
        status: ListingStatus.DRAFT,
      },
    });
    const results = await Promise.all([
      service.create(actor, input('New')),
      service.publishDraft(actor, draft.id, input('Published draft')),
    ]);
    expect(results.map((item) => item.listingPaymentMode).sort()).toEqual([
      'FREE',
      'PAID',
    ]);
  });

  it('allows only one of two simultaneous submissions into the final pending slot', async () => {
    policy.pendingListingLimit = 1;
    const results = await Promise.allSettled([
      service.create(actor, input('First')),
      service.create(actor, input('Second')),
    ]);
    expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(
      1,
    );
    expect(
      await prisma.listing.count({
        where: { sellerId, status: ListingStatus.PENDING },
      }),
    ).toBe(1);
  });

  it('requires no wallet charge for a zero-fee category with no free slots', async () => {
    policy.monthlyFreeListingLimit = 0;
    policy.paidListingFee = new Prisma.Decimal(0);
    const before = await prisma.transaction.count({
      where: { userId: sellerId },
    });
    const result = await service.create(actor, input('Zero fee'));
    expect(result.listingPaymentMode).toBe('FREE');
    expect(
      await prisma.transaction.count({ where: { userId: sellerId } }),
    ).toBe(before);
  });
});
