import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ListingsService } from './listings.service';
import { DevPaymentProvider } from '../payments/dev-payment.provider';
import { PaymentsService } from '../payments/payments.service';

jest.setTimeout(60000);
const dbTests =
  process.env.A05_DATABASE_TEST === '1' ? describe : describe.skip;
dbTests('A05 approval-before-payment PostgreSQL', () => {
  const db = new PrismaService();
  const userId = randomUUID();
  const categoryId = randomUUID();
  const slug = `a05-test-${categoryId}`;
  const actor = { id: userId, role: 'USER' };
  let free = 0;
  const sellers = {
    assertApprovedSeller: jest.fn(),
    getSellerListingPolicy: jest.fn(() =>
      Promise.resolve({
        monthlyFreeListingLimit: free,
        paidListingFee: new Prisma.Decimal(25),
        currency: 'AED',
        activeListingLimit: null,
        pendingListingLimit: null,
      }),
    ),
  };
  const service = new ListingsService(
    db,
    undefined,
    undefined,
    undefined,
    sellers as never,
  );
  const submit = () =>
    service.create(actor, {
      categorySlug: slug,
      title: 'A05 isolated listing',
      description: 'Approval billing database test',
      price: 100,
      location: 'Test',
    });

  beforeAll(async () => {
    await db.$connect();
    await db.user.create({
      data: {
        id: userId,
        email: `a05-${userId}@example.invalid`,
        displayName: 'A05 test',
      },
    });
    await db.category.create({
      data: { id: categoryId, slug, name: 'A05 isolated test' },
    });
    await db.walletAccount.create({
      data: { userId, balance: 100, currency: 'AED' },
    });
  });
  beforeEach(async () => {
    free = 0;
    await db.walletLedger.deleteMany({ where: { wallet: { userId } } });
    await db.transaction.deleteMany({ where: { userId } });
    await db.listing.deleteMany({ where: { sellerId: userId } });
    await db.walletAccount.update({
      where: { userId },
      data: { balance: 100 },
    });
  });
  afterAll(async () => {
    await db.walletLedger.deleteMany({ where: { wallet: { userId } } });
    await db.transaction.deleteMany({ where: { userId } });
    await db.listing.deleteMany({ where: { sellerId: userId } });
    await db.user.deleteMany({ where: { id: userId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.$disconnect();
  });

  it('submits with an empty wallet and rejects for zero cost', async () => {
    await db.walletAccount.update({ where: { userId }, data: { balance: 0 } });
    const listing = await submit();
    expect(listing.feeDecision.requiresCheckout).toBe(false);
    await service.moderate({ id: userId }, listing.id, { status: 'REJECTED' });
    expect(await db.transaction.count({ where: { userId } })).toBe(0);
    expect(
      (
        await db.walletAccount.findUniqueOrThrow({ where: { userId } })
      ).balance.toString(),
    ).toBe('0');
  });

  it('creates exactly one payment request under concurrent approvals and charges once under concurrent payment', async () => {
    const listing = await submit();
    await Promise.all([
      service.moderate({ id: userId }, listing.id, { status: 'ACTIVE' }),
      service.moderate({ id: userId }, listing.id, { status: 'ACTIVE' }),
    ]);
    expect(
      await db.transaction.count({
        where: { listingId: listing.id, type: 'LISTING_FEE' },
      }),
    ).toBe(1);
    expect(
      (await db.listing.findUniqueOrThrow({ where: { id: listing.id } }))
        .status,
    ).toBe('APPROVED_UNPAID');
    expect(
      (await service.getListingFeeDecision(listing.id)).requiresCheckout,
    ).toBe(true);
    await Promise.all([
      service.payListingFeeFromWallet(actor, listing.id),
      service.payListingFeeFromWallet(actor, listing.id),
    ]);
    expect(
      (
        await db.walletAccount.findUniqueOrThrow({ where: { userId } })
      ).balance.toString(),
    ).toBe('75');
    expect(
      await db.walletLedger.count({
        where: { wallet: { userId }, type: 'LISTING_FEE' },
      }),
    ).toBe(1);
    expect(
      (await db.listing.findUniqueOrThrow({ where: { id: listing.id } }))
        .status,
    ).toBe('ACTIVE');
  });

  it('activates a free approval without a payment request or checkout', async () => {
    free = 10;
    const listing = await submit();
    const result = await service.moderate({ id: userId }, listing.id, {
      status: 'ACTIVE',
    });
    expect(result.status).toBe('ACTIVE');
    expect(result.feeDecision.requiresCheckout).toBe(false);
    expect(await db.transaction.count({ where: { userId } })).toBe(0);
  });

  it('refuses payment before approval', async () => {
    const listing = await submit();
    await expect(
      service.payListingFeeFromWallet(actor, listing.id),
    ).rejects.toThrow('Only an approved listing');
    expect(
      (
        await db.walletAccount.findUniqueOrThrow({ where: { userId } })
      ).balance.toString(),
    ).toBe('100');
  });

  it('reconciles a proven legacy pending debit once', async () => {
    const listing = await submit();
    const wallet = await db.walletAccount.update({
      where: { userId },
      data: { balance: { decrement: 25 } },
    });
    const payment = await db.transaction.create({
      data: {
        userId,
        listingId: listing.id,
        type: 'LISTING_FEE',
        status: 'SUCCEEDED',
        provider: 'wallet',
        amount: 25,
        currency: 'AED',
      },
    });
    await db.walletLedger.create({
      data: {
        walletId: wallet.id,
        transactionId: payment.id,
        type: 'LISTING_FEE',
        amount: -25,
        currency: 'AED',
        balanceAfter: wallet.balance,
      },
    });
    await service.reconcileLegacyListingCharges(100, userId);
    await service.reconcileLegacyListingCharges(100, userId);
    expect(
      (
        await db.walletAccount.findUniqueOrThrow({ where: { userId } })
      ).balance.toString(),
    ).toBe('100');
    expect(
      await db.transaction.count({
        where: { userId, type: 'LISTING_FEE_REFUND' },
      }),
    ).toBe(1);
  });
});

describe('A05 disabled payment shortcuts', () => {
  const provider = new DevPaymentProvider();
  const payments = new PaymentsService({} as never, provider);
  it('does not accept client success claims for listings, boosts or wallet topups', async () => {
    const user = { id: 'user', role: 'ADMIN' };
    await expect(
      payments.completeListingFeePaymentForActor(user, 'payment', {}),
    ).rejects.toThrow('shortcuts are disabled');
    await expect(
      payments.completeBoostPaymentForActor(user, 'boost', {}),
    ).rejects.toThrow('shortcuts are disabled');
    await expect(
      payments.completeWalletTopUpPaymentForActor(user, 'payment', {}),
    ).rejects.toThrow('shortcuts are disabled');
  });
  it('disables the unsigned development webhook and fake checkout', async () => {
    await expect(
      provider.parseWebhook({ providerRef: 'fake', status: 'succeeded' }),
    ).rejects.toThrow('disabled');
    await expect(
      provider.createPaymentIntent({
        transactionId: 'id',
        userId: 'user',
        amount: '25',
        currency: 'AED',
      }),
    ).rejects.toThrow('unavailable');
  });
});
