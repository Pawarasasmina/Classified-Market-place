import { BadRequestException } from '@nestjs/common';
import { Prisma, TransactionStatus, TransactionType } from '@prisma/client';

export const listingApprovalBillingVersion = 'approval-v1';

export async function cancelListingPaymentRequests(
  tx: Prisma.TransactionClient,
  listingId: string,
) {
  return tx.transaction.updateMany({
    where: {
      listingId,
      type: TransactionType.LISTING_FEE,
      status: TransactionStatus.PENDING,
    },
    data: { status: TransactionStatus.CANCELLED },
  });
}

// Call under the seller lock. Only proven wallet debits can create wallet refunds.
export async function refundListingWalletCharges(
  tx: Prisma.TransactionClient,
  listingId: string,
  userId: string,
  legacyOnly = false,
  since?: Date | null,
) {
  const charges = await tx.transaction.findMany({
    where: {
      listingId,
      userId,
      type: TransactionType.LISTING_FEE,
      status: TransactionStatus.SUCCEEDED,
      provider: 'wallet',
      ...(since ? { createdAt: { gte: since } } : {}),
    },
  });
  let refunded = 0;
  for (const charge of charges) {
    const metadata =
      charge.metadata &&
      typeof charge.metadata === 'object' &&
      !Array.isArray(charge.metadata)
        ? charge.metadata
        : {};
    if (legacyOnly && metadata.billingVersion === listingApprovalBillingVersion)
      continue;
    const debit = await tx.walletLedger.findFirst({
      where: {
        transactionId: charge.id,
        type: 'LISTING_FEE',
        amount: charge.amount.negated(),
        wallet: { userId, currency: charge.currency },
      },
    });
    if (!debit)
      throw new BadRequestException(
        `Listing charge ${charge.id} needs manual reconciliation: wallet debit evidence is missing`,
      );
    const wallet = await tx.walletAccount.update({
      where: { id: debit.walletId },
      data: { balance: { increment: charge.amount } },
    });
    const refund = await tx.transaction.create({
      data: {
        listingId,
        userId,
        type: TransactionType.LISTING_FEE_REFUND,
        status: TransactionStatus.SUCCEEDED,
        amount: charge.amount,
        currency: charge.currency,
        provider: 'wallet',
        providerRef: `listing-refund:${charge.id}`,
        metadata: {
          sourceTransactionId: charge.id,
          billingVersion: listingApprovalBillingVersion,
        },
      },
    });
    await tx.walletLedger.create({
      data: {
        walletId: wallet.id,
        transactionId: refund.id,
        type: 'LISTING_FEE_REFUND',
        amount: charge.amount,
        currency: charge.currency,
        balanceAfter: wallet.balance,
        metadata: { listingId, sourceTransactionId: charge.id },
      },
    });
    await tx.transaction.update({
      where: { id: charge.id },
      data: {
        status: TransactionStatus.REFUNDED,
        metadata: {
          ...metadata,
          refundedAt: new Date().toISOString(),
          refundTransactionId: refund.id,
          reconciliation: 'approval-before-payment',
        },
      },
    });
    refunded++;
  }
  return refunded;
}
