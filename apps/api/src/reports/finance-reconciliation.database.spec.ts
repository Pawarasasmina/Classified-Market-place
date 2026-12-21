import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ReportsService } from './reports.service';
import { AdminReportEmailType } from './dto/send-admin-report-email.dto';

jest.setTimeout(60000);
const databaseTests =
  process.env.A09_DATABASE_TEST === '1' ? describe : describe.skip;

databaseTests('A09 finance reconciliation PostgreSQL', () => {
  const db = new PrismaService();
  const userId = randomUUID(),
    categoryId = randomUUID(),
    listingId = randomUUID();
  const walletId = randomUUID(),
    boostId = randomUUID();
  const topUpId = randomUUID(),
    walletFeeId = randomUUID(),
    refundId = randomUUID(),
    adjustmentId = randomUUID();
  const boostTransactionId = randomUUID();
  const timestamp = new Date('2041-01-15T12:00:00.000Z');
  const filters = {
    from: '2041-01-15T00:00:00.000Z',
    to: '2041-01-16T00:00:00.000Z',
  };
  const mail = {
    sendMail: jest
      .fn()
      .mockResolvedValue({ enabled: false, accepted: [], rejected: [] }),
  };
  const service = new ReportsService(db, mail as never);

  beforeAll(async () => {
    await db.$connect();
    await db.$transaction(
      async (tx) => {
        await tx.user.create({
          data: {
            id: userId,
            email: `a09-${userId}@example.invalid`,
            displayName: 'A09 isolated finance test',
          },
        });
        await tx.category.create({
          data: {
            id: categoryId,
            name: 'A09 isolated category',
            slug: `a09-${categoryId}`,
          },
        });
        await tx.listing.create({
          data: {
            id: listingId,
            sellerId: userId,
            categoryId,
            title: 'A09 isolated listing',
            description: 'Finance reconciliation fixture',
            price: 10,
            location: 'Test',
            status: 'ACTIVE',
            listingPaymentMode: 'PAID',
          },
        });
        await tx.walletAccount.create({
          data: { id: walletId, userId, balance: '105.75', currency: 'AED' },
        });
        await tx.transaction.createMany({
          data: [
            ...Array.from({ length: 205 }, () => ({
              id: randomUUID(),
              userId,
              listingId,
              type: 'LISTING_FEE' as const,
              status: 'SUCCEEDED' as const,
              amount: '0.10',
              currency: 'AED',
              provider: 'gateway',
              createdAt: timestamp,
            })),
            {
              id: boostTransactionId,
              userId,
              listingId,
              type: 'BOOST_PURCHASE',
              status: 'SUCCEEDED',
              amount: '2.25',
              currency: 'AED',
              provider: 'gateway',
              createdAt: timestamp,
            },
            {
              id: topUpId,
              userId,
              type: 'WALLET_TOP_UP',
              status: 'SUCCEEDED',
              amount: '100.00',
              currency: 'AED',
              provider: 'gateway',
              createdAt: timestamp,
            },
            {
              id: walletFeeId,
              userId,
              listingId,
              type: 'LISTING_FEE',
              status: 'SUCCEEDED',
              amount: '1.25',
              currency: 'AED',
              provider: 'wallet',
              createdAt: timestamp,
            },
            {
              id: refundId,
              userId,
              listingId,
              type: 'LISTING_FEE',
              status: 'REFUNDED',
              amount: '3.00',
              currency: 'AED',
              provider: 'wallet',
              createdAt: timestamp,
            },
            {
              id: adjustmentId,
              userId,
              type: 'ADMIN_ADJUSTMENT',
              status: 'SUCCEEDED',
              amount: '7.00',
              currency: 'AED',
              provider: 'admin',
              createdAt: timestamp,
            },
            {
              id: randomUUID(),
              userId,
              listingId,
              type: 'LISTING_FEE',
              status: 'SUCCEEDED',
              amount: '8.19',
              currency: 'USD',
              provider: 'gateway',
              createdAt: timestamp,
            },
            {
              id: randomUUID(),
              userId,
              listingId,
              type: 'LISTING_FEE',
              status: 'FAILED',
              amount: '20.00',
              currency: 'AED',
              provider: 'wallet',
              createdAt: timestamp,
            },
          ],
        });
        await tx.boost.create({
          data: {
            id: boostId,
            transactionId: boostTransactionId,
            listingId,
            purchaserId: userId,
            status: 'EXPIRED',
            placement: 'TOP_LISTING',
            startsAt: timestamp,
            endsAt: new Date('2041-01-16'),
            createdAt: new Date('2040-12-01'),
          },
        });
        await tx.walletLedger.createMany({
          data: [
            {
              walletId,
              transactionId: topUpId,
              type: 'TOP_UP',
              amount: '100.00',
              balanceAfter: '100.00',
              currency: 'AED',
              createdAt: timestamp,
            },
            {
              walletId,
              transactionId: walletFeeId,
              type: 'LISTING_FEE',
              amount: '-1.25',
              balanceAfter: '98.75',
              currency: 'AED',
              createdAt: timestamp,
            },
            {
              walletId,
              transactionId: refundId,
              type: 'LISTING_FEE',
              amount: '-3.00',
              balanceAfter: '95.75',
              currency: 'AED',
              createdAt: timestamp,
            },
            {
              walletId,
              transactionId: refundId,
              type: 'REFUND',
              amount: '3.00',
              balanceAfter: '98.75',
              currency: 'AED',
              createdAt: timestamp,
            },
            {
              walletId,
              transactionId: adjustmentId,
              type: 'ADMIN_ADJUSTMENT',
              amount: '7.00',
              balanceAfter: '105.75',
              currency: 'AED',
              createdAt: timestamp,
            },
          ],
        });
        const movements = Array.from({ length: 24 }, (_, index) => ({
          id: randomUUID(),
          userId,
          listingId: index % 2 === 0 ? null : listingId,
          type:
            index % 2 === 0
              ? ('WALLET_TOP_UP' as const)
              : ('LISTING_FEE' as const),
          status: 'SUCCEEDED' as const,
          amount: index % 2 === 0 ? '10.10' : '2.25',
          provider: index % 2 === 0 ? 'gateway' : 'wallet',
          currency: 'AED',
          createdAt: timestamp,
        }));
        await tx.transaction.createMany({ data: movements });
        let balance = 105.75;
        await tx.walletLedger.createMany({
          data: movements.map((movement, index) => {
            const amount = index % 2 === 0 ? 10.1 : -2.25;
            balance = Number((balance + amount).toFixed(2));
            return {
              walletId,
              transactionId: movement.id,
              type: movement.type,
              amount: amount.toFixed(2),
              balanceAfter: balance.toFixed(2),
              currency: 'AED',
              createdAt: timestamp,
            };
          }),
        });
        await tx.walletAccount.update({
          where: { id: walletId },
          data: { balance: '199.95' },
        });
      },
      { timeout: 30000 },
    );
  });

  afterAll(async () => {
    await db.walletLedger.deleteMany({ where: { walletId } });
    await db.boost.deleteMany({ where: { id: boostId } });
    await db.transaction.deleteMany({ where: { userId } });
    await db.listing.deleteMany({ where: { id: listingId } });
    await db.user.deleteMany({ where: { id: userId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.$disconnect();
  });

  it('reconciles complete transaction evidence and real wallet balances without merging currencies', async () => {
    const report = await service.getFinanceReconciliation(filters);
    expect(
      report.transactions.filter((row) => row.userId === userId),
    ).toHaveLength(236);
    expect(report.dimensions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          dimension: 'seller',
          entityId: userId,
          currency: 'AED',
          listingFees: '48.75',
          boosts: '2.25',
          revenue: '51.00',
        }),
        expect.objectContaining({
          dimension: 'category',
          entityId: categoryId,
          currency: 'USD',
          revenue: '8.19',
        }),
      ]),
    );
    expect(
      report.discrepancies.filter((row) =>
        report.transactions.some(
          (item) => item.userId === userId && item.id === row.transactionId,
        ),
      ),
    ).toEqual([]);
    expect(
      report.walletBalances.find((row) => row.walletId === walletId),
    ).toMatchObject({
      balance: '199.95',
      ledgerBalance: '199.95',
      difference: '0.00',
    });
  });

  it('matches category, paid listing and boost reports even when the boost was created outside the transaction range', async () => {
    const category = await service.getCategoryIncomeReport(filters);
    const paid = await service.getPaidListingsReport(filters);
    const boost = await service.getBoostRevenueReport({ ...filters, take: 1 });
    expect(
      category.categories.find((row) => row.id === categoryId),
    ).toMatchObject({
      revenue: 51,
      listingFeeRevenue: 48.75,
      boostRevenue: 2.25,
    });
    expect(paid.listings.find((row) => row.id === listingId)).toMatchObject({
      paymentRevenue: 48.75,
    });
    expect(boost.topListings.find((row) => row.id === listingId)).toMatchObject(
      { revenue: 2.25 },
    );
    expect(boost.commerce.revenue).toBeGreaterThanOrEqual(2.25);
  });

  it('wallet row totals include every in-range ledger entry, while the detail preview remains bounded', async () => {
    const report = await service.getWalletPaymentsReport({
      ...filters,
      take: 200,
    });
    const wallet = report.wallets.find((row) => row.id === walletId);
    expect(wallet).toMatchObject({
      creditTotal: 231.2,
      debitTotal: 31.25,
      netMovement: 199.95,
      ledgerEntryCount: 29,
    });
    expect(wallet?.ledger).toHaveLength(10);
  });

  it('generates emailed evidence from the same persisted transactions without sending real mail', async () => {
    await service.sendAdminReportEmail(
      userId,
      AdminReportEmailType.RECONCILIATION,
      { recipients: ['a09@example.invalid'], filters },
    );
    const message = (mail.sendMail.mock.calls as unknown[][])[0][0] as {
      attachments: Array<{ filename: string; content: string }>;
    };
    const evidence = JSON.parse(
      message.attachments.find((item) => item.filename.endsWith('.json'))!
        .content,
    ) as {
      report: {
        transactions: Array<{ userId: string; amount: string; id: string }>;
      };
    };
    const rows = evidence.report.transactions.filter(
      (row) => row.userId === userId,
    );
    expect(rows).toHaveLength(
      await db.transaction.count({ where: { userId } }),
    );
    expect(rows.find((row) => row.id === boostTransactionId)?.amount).toBe(
      '2.25',
    );
    expect(
      message.attachments.find(
        (item) => item.filename === 'reconciliation-transactions.csv',
      )?.content,
    ).toContain(boostTransactionId);
  });
});
