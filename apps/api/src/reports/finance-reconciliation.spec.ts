import { BadRequestException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  buildFinanceReconciliation,
  ReconciliationTransaction,
} from './finance-reconciliation';
import { ReportsService } from './reports.service';
import { AdminReportEmailType } from './dto/send-admin-report-email.dto';

const decimal = (amount: string) => new Prisma.Decimal(amount);
function transaction(
  id: string,
  overrides: Partial<ReconciliationTransaction> = {},
): ReconciliationTransaction {
  return {
    id,
    userId: 'seller-1',
    listingId: 'listing-1',
    type: 'LISTING_FEE',
    status: 'SUCCEEDED',
    amount: decimal('0.10'),
    currency: 'AED',
    provider: 'wallet',
    createdAt: new Date('2026-12-10T00:00:00Z'),
    listing: { sellerId: 'seller-1', categoryId: 'category-1' },
    boosts: [],
    walletLedgers: [
      {
        amount: decimal('-0.10'),
        currency: 'AED',
        wallet: { userId: 'seller-1' },
      },
    ],
    ...overrides,
  };
}

describe('Finance reconciliation', () => {
  it('retains seller upgrade revenue separately and reconciles its wallet debit', () => {
    const report = buildFinanceReconciliation([
      transaction('upgrade', {
        type: 'SELLER_LEVEL_UPGRADE',
        listingId: null,
        listing: null,
      }),
    ]);
    expect(report.totals[0]).toMatchObject({
      revenue: '0.10',
      sellerUpgrades: '0.10',
      listingFees: '0.00',
      boosts: '0.00',
    });
    expect(report.dimensions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          dimension: 'category',
          entityId: 'not-applicable',
          sellerUpgrades: '0.10',
        }),
      ]),
    );
    expect(report.discrepancies).toEqual([]);
  });
  it('uses exact decimals, includes all rows and reconciles each dimension/currency independently', () => {
    const transactions = Array.from({ length: 301 }, (_, index) =>
      transaction(`fee-${index}`),
    );
    transactions.push(
      transaction('boost', {
        type: 'BOOST_PURCHASE',
        amount: decimal('2.25'),
        boosts: [{ id: 'boost-1' }],
        walletLedgers: [
          {
            amount: decimal('-2.25'),
            currency: 'AED',
            wallet: { userId: 'seller-1' },
          },
        ],
      }),
    );
    transactions.push(
      transaction('usd', {
        currency: 'USD',
        provider: 'gateway',
        amount: decimal('100.19'),
        walletLedgers: [],
      }),
    );
    transactions.push(
      transaction('funding', {
        type: 'WALLET_TOP_UP',
        provider: 'gateway',
        amount: decimal('500.00'),
        walletLedgers: [
          {
            amount: decimal('500.00'),
            currency: 'AED',
            wallet: { userId: 'seller-1' },
          },
        ],
      }),
    );
    transactions.push(
      transaction('adjustment', {
        type: 'ADMIN_ADJUSTMENT',
        amount: decimal('200.00'),
        walletLedgers: [],
      }),
    );
    for (const status of ['PENDING', 'FAILED', 'CANCELLED', 'REFUNDED'])
      transactions.push(transaction(status, { status, walletLedgers: [] }));
    const report = buildFinanceReconciliation(transactions);
    expect(report.transactions).toHaveLength(309);
    expect(report.totals).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          currency: 'AED',
          listingFees: '30.10',
          boosts: '2.25',
          revenue: '32.35',
          topUps: '500.00',
          refunded: '0.10',
        }),
        expect.objectContaining({ currency: 'USD', revenue: '100.19' }),
      ]),
    );
    for (const dimension of ['seller', 'listing', 'category', 'provider']) {
      const total = report.dimensions
        .filter((row) => row.dimension === dimension && row.currency === 'AED')
        .reduce((sum, row) => sum.plus(row.revenue), decimal('0'));
      expect(total.toFixed(2)).toBe('32.35');
    }
    expect(report.discrepancies).toEqual([]);
  });

  it('counts a charge once with duplicate boost links and retains unattributed charges for review', () => {
    const report = buildFinanceReconciliation([
      transaction('duplicate', {
        type: 'BOOST_PURCHASE',
        boosts: [{ id: 'a' }, { id: 'b' }],
        walletLedgers: [],
      }),
      transaction('missing', {
        listingId: null,
        listing: null,
        walletLedgers: [
          {
            amount: decimal('-0.10'),
            currency: 'USD',
            wallet: { userId: 'other' },
          },
        ],
      }),
    ]);
    expect(report.totals[0].revenue).toBe('0.20');
    expect(report.discrepancies.map((row) => row.reason)).toEqual(
      expect.arrayContaining([
        'Successful boost purchase has 2 linked boosts',
        'Wallet ledger net does not match transaction status/amount',
        'Income has no listing/category attribution',
        'Wallet ledger currency or owner differs from transaction',
      ]),
    );
    expect(report.dimensions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          dimension: 'category',
          entityId: 'unattributed',
          revenue: '0.10',
        }),
      ]),
    );
  });

  it('checks refunded and unsuccessful wallet charges against zero net ledger movement', () => {
    const report = buildFinanceReconciliation([
      transaction('refunded', {
        status: 'REFUNDED',
        walletLedgers: [
          {
            amount: decimal('-0.10'),
            currency: 'AED',
            wallet: { userId: 'seller-1' },
          },
          {
            amount: decimal('0.10'),
            currency: 'AED',
            wallet: { userId: 'seller-1' },
          },
        ],
      }),
      transaction('failed', { status: 'FAILED' }),
    ]);
    expect(report.totals[0].revenue).toBe('0.00');
    expect(report.discrepancies).toEqual([
      {
        transactionId: 'failed',
        reason: 'Wallet ledger net does not match transaction status/amount',
      },
    ]);
  });

  it('uses one repeatable-read snapshot and emails JSON/CSV from the same report builder', async () => {
    const tx = {
      transaction: {
        findMany: jest.fn().mockResolvedValue([transaction('fee-1')]),
      },
      walletAccount: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'wallet-1',
            userId: 'seller-1',
            currency: 'AED',
            balance: decimal('10.00'),
          },
        ]),
      },
      walletLedger: {
        groupBy: jest.fn().mockResolvedValue([
          {
            walletId: 'wallet-1',
            currency: 'AED',
            _sum: { amount: decimal('9.90') },
          },
        ]),
      },
    };
    const prisma = {
      $transaction: jest.fn(
        async (run: (client: typeof tx) => Promise<unknown>) => run(tx),
      ),
    };
    const mail = {
      sendMail: jest
        .fn()
        .mockResolvedValue({ enabled: false, accepted: [], rejected: [] }),
    };
    const service = new ReportsService(prisma as never, mail as never);
    const filters = {
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-18T00:00:00.000Z',
    };
    const report = await service.getFinanceReconciliation(filters);
    expect(report.walletBalances[0]).toMatchObject({
      balance: '10.00',
      ledgerBalance: '9.90',
      difference: '0.10',
    });
    const logger = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    try {
      await service.sendAdminReportEmail(
        'admin-1',
        AdminReportEmailType.RECONCILIATION,
        { recipients: ['finance@example.com'], filters },
      );
    } finally {
      logger.mockRestore();
    }
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'RepeatableRead',
      timeout: 30000,
    });
    const query = (tx.transaction.findMany.mock.calls as unknown[][])[0][0] as {
      where: unknown;
      take?: number;
    };
    expect(query.take).toBeUndefined();
    expect(query.where).toEqual({
      createdAt: { gte: new Date(filters.from), lte: new Date(filters.to) },
    });
    const payload = (mail.sendMail.mock.calls as unknown[][])[0][0] as {
      attachments: Array<{ filename: string; content: string }>;
    };
    const json = JSON.parse(
      payload.attachments.find((item) => item.filename.endsWith('.json'))!
        .content,
    ) as {
      report: {
        totals: unknown;
        transactions: unknown;
        walletBalances: unknown;
      };
    };
    expect(json.report.totals).toEqual(report.totals);
    expect(json.report.transactions).toEqual(
      JSON.parse(JSON.stringify(report.transactions)),
    );
    expect(json.report.walletBalances).toEqual(report.walletBalances);
    const csv = payload.attachments.find(
      (item) => item.filename === 'reconciliation-transactions.csv',
    )!.content;
    expect(csv).toContain('fee-1');
    expect(csv).toContain('0.10');
    await expect(
      service.getFinanceReconciliation({
        from: '2025-01-01',
        to: '2026-12-18',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
