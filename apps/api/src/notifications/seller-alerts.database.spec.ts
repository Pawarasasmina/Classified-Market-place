import { PaymentsService } from '../payments/payments.service';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { ListingsService } from '../listings/listings.service';
import { WalletsService } from '../wallets/wallets.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from './notifications.service';
import { SellerAlertsService } from './seller-alerts.service';

const sandbox =
  process.env.B08_DATABASE_TEST === '1' &&
  /^postgres(ql)?:\/\/[^/]+@127\.0\.0\.1:/.test(process.env.DATABASE_URL ?? '')
    ? describe
    : describe.skip;
sandbox('B08 isolated PostgreSQL seller alerts', () => {
  const db = new PrismaService();
  const alerts = new NotificationsService(db);
  const worker = new SellerAlertsService(db, alerts);
  const seller = randomUUID(),
    buyer = randomUUID(),
    categoryId = randomUUID(),
    slug = 'test-' + categoryId;
  const sellers = {
    assertApprovedSeller: jest.fn(),
    getSellerListingPolicy: () =>
      Promise.resolve({
        monthlyFreeListingLimit: 0,
        paidListingFee: new Prisma.Decimal(25),
        currency: 'AED',
        activeListingLimit: null,
        pendingListingLimit: null,
      }),
  };
  const listings = new ListingsService(
    db,
    undefined,
    alerts,
    undefined,
    sellers as never,
  );
  beforeAll(async () => {
    await db.user.createMany({
      data: [seller, buyer].map((id) => ({
        id,
        displayName: 'Sandbox',
        email: id + '@example.invalid',
      })),
    });
    await db.category.create({ data: { id: categoryId, name: 'B08', slug } });
  });
  afterAll(async () => {
    await db.walletLedger.deleteMany({ where: { wallet: { userId: seller } } });
    await db.boost.deleteMany({ where: { purchaserId: seller } });
    await db.transaction.deleteMany({ where: { userId: seller } });
    await db.listing.deleteMany({ where: { sellerId: seller } });
    await db.user.deleteMany({ where: { id: { in: [seller, buyer] } } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.$disconnect();
  });

  it('delivers one alert per financial transition through wallet credit, concurrent approvals and payments', async () => {
    const actor = { id: seller, role: 'USER' };
    const wallet = new WalletsService(db, alerts);
    await wallet.creditWallet(seller, { amount: 100, currency: 'AED' });
    const item = await listings.create(actor, {
      categorySlug: slug,
      title: 'Sandbox phone',
      description: 'Isolated B08 sandbox listing',
      location: 'Test',
      price: 100,
    });
    const approve = () =>
      listings.moderate({ id: buyer }, item.id, { status: 'ACTIVE' });
    await Promise.all([approve(), approve()]);
    const pay = () => listings.payListingFeeFromWallet(actor, item.id);
    await Promise.all([pay(), pay()]);
    const rows = await alerts.findMine(seller, {});
    expect(rows.map((r) => r.title).sort()).toEqual(
      [
        'Wallet topped up',
        'Listing approved, payment required',
        'Payment request created',
        'Payment succeeded',
      ].sort(),
    );
    expect(
      rows.find((r) => r.title === 'Payment request created')?.metadata,
    ).toMatchObject({
      deepLink: expect.stringContaining(
        '/listings/' + item.id + '/checkout',
      ) as unknown,
    });
    expect(
      (
        await db.walletAccount.findUniqueOrThrow({ where: { userId: seller } })
      ).balance.toString(),
    ).toBe('75');
    await alerts.markAllRead(seller);
  });

  it('deduplicates failure retries even after dismissal and enforces read ownership', async () => {
    const tx = await db.transaction.create({
      data: {
        userId: seller,
        type: 'WALLET_TOP_UP',
        status: 'FAILED',
        amount: 30,
      },
    });
    const fail = () =>
      alerts.notifyTransactionStatusChanged({
        userId: seller,
        type: tx.type,
        transactionId: tx.id,
        status: 'FAILED',
      });
    await Promise.all([fail(), fail()]);
    expect(await alerts.getUnreadCount(seller)).toEqual({ count: 1 });
    const [alert] = await alerts.findMine(seller, { unread: true });
    expect(alert.metadata).toMatchObject({ deepLink: '/wallet' });
    await expect(alerts.markRead(buyer, alert.id, {})).rejects.toThrow();
    await alerts.markRead(seller, alert.id, {});
    await fail();
    expect(await alerts.getUnreadCount(seller)).toEqual({ count: 0 });
    await alerts.markRead(seller, alert.id, { read: false });
    expect(await alerts.getUnreadCount(seller)).toEqual({ count: 1 });
    await alerts.remove(seller, alert.id);
    await fail();
    expect(await alerts.getUnreadCount(seller)).toEqual({ count: 0 });
  });

  it('routes simulated top-up success and failure webhooks without duplicating the credit alert', async () => {
    for (const status of ['succeeded', 'failed'] as const) {
      const providerRef = randomUUID();
      const payment = await db.transaction.create({
        data: {
          userId: seller,
          provider: 'sandbox',
          providerRef,
          type: 'WALLET_TOP_UP',
          amount: 10,
        },
      });
      const provider = {
        name: 'sandbox',
        createPaymentIntent: jest.fn(),
        parseWebhook: () =>
          Promise.resolve({
            status,
            provider: 'sandbox',
            providerRef,
            amount: '10.00',
            currency: 'AED',
            verified: true,
          }),
      };
      const service = new PaymentsService(db, provider, alerts);
      await service.handleWebhook(provider.name, {}, {});
      await service.handleWebhook(provider.name, {}, {});
      const rows = await alerts.findMine(seller, { transactionId: payment.id });
      expect(rows.map((n) => n.title)).toEqual([
        status === 'succeeded' ? 'Wallet topped up' : 'Payment failed',
      ]);
      expect(rows[0].metadata).toMatchObject({ deepLink: '/wallet' });
    }
    await alerts.markAllRead(seller);
  });

  it('waits for publication and sends saved price and 24-hour reminders only once', async () => {
    const end = new Date(Date.now() + 3600000);
    const listing = await db.listing.create({
      data: {
        categoryId,
        sellerId: seller,
        title: 'Phone',
        description: 'Sandbox',
        location: 'Test',
        price: 100,
        status: 'ACTIVE',
        expiresAt: end,
        savedBy: { create: { userId: buyer } },
      },
    });
    await listings.update({ id: seller, role: 'USER' }, listing.id, {
      price: 70,
    });
    expect(
      (await db.listing.findUniqueOrThrow({ where: { id: listing.id } }))
        .status,
    ).toBe('PENDING');
    await worker.sweep();
    expect(await alerts.getUnreadCount(buyer)).toEqual({ count: 0 });
    await db.listing.update({
      where: { id: listing.id },
      data: { status: 'ACTIVE', listingPaymentMode: 'FREE', expiresAt: end },
    });
    const tx = await db.transaction.create({
      data: {
        userId: seller,
        listingId: listing.id,
        amount: 10,
        type: 'BOOST_PURCHASE',
        status: 'SUCCEEDED',
      },
    });
    await db.boost.create({
      data: {
        transactionId: tx.id,
        listingId: listing.id,
        purchaserId: seller,
        status: 'ACTIVE',
        startsAt: new Date(),
        endsAt: end,
      },
    });
    await worker.sweep();
    await worker.sweep();
    expect((await alerts.findMine(buyer, {})).map((a) => a.title)).toEqual([
      'Saved listing price dropped',
    ]);
    expect(
      (await alerts.findMine(seller, { listingId: listing.id }))
        .map((a) => a.title)
        .sort(),
    ).toEqual(['Boost expires soon', 'Listing expires soon']);
    await alerts.preferences(seller, {
      expiry: false,
      priceDrops: true,
      whatsappLeads: false,
      whatsappOffers: false,
    });
    await db.listing.update({
      where: { id: listing.id },
      data: { expiresAt: new Date(Date.now() + 7200000) },
    });
    await worker.sweep();
    expect(
      await db.notification.count({
        where: { userId: seller, listingId: listing.id },
      }),
    ).toBe(2);
  });
});
