import {
  ListingPaymentMode,
  ListingStatus,
  Prisma,
  TransactionStatus,
  TransactionType,
} from '@prisma/client';

// A05 wallet receipts predate the gateway. Development receipts never publish.
export const settledListingFee = {
  type: TransactionType.LISTING_FEE,
  status: TransactionStatus.SUCCEEDED,
  OR: [
    { provider: 'wallet' },
    { metadata: { path: ['verifiedListingPayment'], equals: true } },
  ],
} satisfies Prisma.TransactionWhereInput;

export function publicListingWhere(now = new Date()) {
  return {
    status: ListingStatus.ACTIVE,
    AND: [
      { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      {
        OR: [
          { listingPaymentMode: ListingPaymentMode.FREE },
          { transactions: { some: settledListingFee } },
        ],
      },
    ],
  } satisfies Prisma.ListingWhereInput;
}
