import { Prisma } from '@prisma/client';

export type ReconciliationTransaction = {
  id: string;
  userId: string;
  listingId: string | null;
  type: string;
  status: string;
  amount: Prisma.Decimal;
  currency: string;
  provider: string | null;
  createdAt: Date;
  listing: { sellerId: string; categoryId: string } | null;
  boosts: Array<{ id: string }>;
  walletLedgers: Array<{
    amount: Prisma.Decimal;
    currency: string;
    wallet: { userId: string };
  }>;
};

type Totals = {
  currency: string;
  listingFees: Prisma.Decimal;
  boosts: Prisma.Decimal;
  sellerUpgrades: Prisma.Decimal;
  revenue: Prisma.Decimal;
  topUps: Prisma.Decimal;
  refunded: Prisma.Decimal;
};
function emptyTotals(currency: string): Totals {
  return {
    currency,
    listingFees: new Prisma.Decimal(0),
    boosts: new Prisma.Decimal(0),
    sellerUpgrades: new Prisma.Decimal(0),
    revenue: new Prisma.Decimal(0),
    topUps: new Prisma.Decimal(0),
    refunded: new Prisma.Decimal(0),
  };
}

// Each transaction contributes once, even when several boost/ledger records link to it.
export function buildFinanceReconciliation(
  transactions: ReconciliationTransaction[],
) {
  const currencies = new Map<string, Totals>();
  const dimensions = new Map<
    string,
    Totals & { dimension: string; entityId: string }
  >();
  const discrepancies: Array<{ transactionId: string; reason: string }> = [];
  const rows = transactions.map((transaction) => {
    const upgrade = transaction.type === 'SELLER_LEVEL_UPGRADE';
    const income = [
      'LISTING_FEE',
      'BOOST_PURCHASE',
      'SELLER_LEVEL_UPGRADE',
    ].includes(transaction.type);
    const succeeded = transaction.status === 'SUCCEEDED';
    const revenue =
      income && succeeded ? transaction.amount : new Prisma.Decimal(0);
    const currency = transaction.currency;
    const total = currencies.get(currency) ?? emptyTotals(currency);
    if (transaction.status === 'REFUNDED' && income)
      total.refunded = total.refunded.plus(transaction.amount);
    if (succeeded && transaction.type === 'WALLET_TOP_UP')
      total.topUps = total.topUps.plus(transaction.amount);
    if (income && succeeded) {
      total.revenue = total.revenue.plus(revenue);
      const field =
        transaction.type === 'LISTING_FEE'
          ? 'listingFees'
          : upgrade
            ? 'sellerUpgrades'
            : 'boosts';
      total[field] = total[field].plus(revenue);
      for (const [dimension, entityId] of [
        ['seller', transaction.listing?.sellerId ?? transaction.userId],
        [
          'listing',
          transaction.listingId ??
            (upgrade ? 'not-applicable' : 'unattributed'),
        ],
        [
          'category',
          transaction.listing?.categoryId ??
            (upgrade ? 'not-applicable' : 'unattributed'),
        ],
        ['provider', transaction.provider ?? 'unknown'],
      ]) {
        const key = JSON.stringify([dimension, entityId, currency]);
        const item = dimensions.get(key) ?? {
          ...emptyTotals(currency),
          dimension,
          entityId,
        };
        item.revenue = item.revenue.plus(revenue);
        item[field] = item[field].plus(revenue);
        dimensions.set(key, item);
      }
      if (!transaction.listing && !upgrade)
        discrepancies.push({
          transactionId: transaction.id,
          reason: 'Income has no listing/category attribution',
        });
      if (
        transaction.type === 'BOOST_PURCHASE' &&
        transaction.boosts.length !== 1
      )
        discrepancies.push({
          transactionId: transaction.id,
          reason: `Successful boost purchase has ${transaction.boosts.length} linked boosts`,
        });
    }
    currencies.set(currency, total);
    const ledgerNet = transaction.walletLedgers.reduce(
      (sum, entry) => sum.plus(entry.amount),
      new Prisma.Decimal(0),
    );
    const walletPayment = transaction.provider === 'wallet' && income;
    const expectedNet =
      walletPayment && succeeded
        ? transaction.amount.negated()
        : transaction.type === 'WALLET_TOP_UP' && succeeded
          ? transaction.amount
          : walletPayment || transaction.type === 'WALLET_TOP_UP'
            ? new Prisma.Decimal(0)
            : null;
    if (expectedNet !== null && !ledgerNet.equals(expectedNet))
      discrepancies.push({
        transactionId: transaction.id,
        reason: 'Wallet ledger net does not match transaction status/amount',
      });
    if (
      transaction.walletLedgers.some(
        (entry) =>
          entry.currency !== currency ||
          entry.wallet.userId !== transaction.userId,
      )
    )
      discrepancies.push({
        transactionId: transaction.id,
        reason: 'Wallet ledger currency or owner differs from transaction',
      });
    return {
      id: transaction.id,
      userId: transaction.userId,
      listingId: transaction.listingId,
      sellerId: transaction.listing?.sellerId ?? null,
      categoryId: transaction.listing?.categoryId ?? null,
      type: transaction.type,
      status: transaction.status,
      currency,
      provider: transaction.provider,
      amount: transaction.amount.toFixed(2),
      revenue: revenue.toFixed(2),
      walletNet: ledgerNet.toFixed(2),
      linkedBoosts: transaction.boosts.length,
      createdAt: transaction.createdAt,
    };
  });
  const serialize = (total: Totals) => ({
    currency: total.currency,
    listingFees: total.listingFees.toFixed(2),
    boosts: total.boosts.toFixed(2),
    sellerUpgrades: total.sellerUpgrades.toFixed(2),
    revenue: total.revenue.toFixed(2),
    topUps: total.topUps.toFixed(2),
    refunded: total.refunded.toFixed(2),
  });
  return {
    totals: [...currencies.values()].map(serialize),
    dimensions: [...dimensions.values()].map((item) => ({
      dimension: item.dimension,
      entityId: item.entityId,
      ...serialize(item),
    })),
    discrepancies,
    transactions: rows,
  };
}
