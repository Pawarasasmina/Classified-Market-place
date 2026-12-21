import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  BoostPlacement,
  BoostStatus,
  ListingStatus,
  Prisma,
  TransactionStatus,
  TransactionType,
} from '@prisma/client';
import type { Transaction } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { ListingsIndexer } from '../search/indexers/listings.indexer';
import { PAYMENT_PROVIDER } from './payment-provider';
import type {
  PaymentIntent,
  PaymentProvider,
  PaymentWebhookEvent,
} from './payment-provider';

type ActingUser = {
  id: string;
  role: string;
};

type CompleteBoostPaymentInput = {
  providerRef?: string;
  startsAt?: string;
  endsAt?: string;
  durationDays?: number;
};

import {
  indexBoosts,
  lockBoosts,
  paidWindow,
  syncBoosts,
} from '../boosts/boost-scheduling';

const boostInclude = {
  listing: {
    select: {
      id: true,
      title: true,
      status: true,
      sellerId: true,
      categoryId: true,
    },
  },
  purchaser: {
    select: {
      id: true,
      displayName: true,
      email: true,
      role: true,
    },
  },
  transaction: {
    select: {
      id: true,
      status: true,
      amount: true,
      currency: true,
      provider: true,
      providerRef: true,
      createdAt: true,
    },
  },
} satisfies Prisma.BoostInclude;


function mergeMetadata(
  existing: Prisma.JsonValue | null,
  next: Prisma.InputJsonObject,
) {
  const existingObject =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? (existing as Prisma.InputJsonObject)
      : {};

  return {
    ...existingObject,
    ...next,
  } satisfies Prisma.InputJsonObject;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PAYMENT_PROVIDER)
    private readonly paymentProvider: PaymentProvider,
    private readonly notifications?: NotificationsService,
    private readonly listingsIndexer?: ListingsIndexer,
  ) {}

  get providerName() {
    return this.paymentProvider.name;
  }

  createBoostPaymentIntent(input: {
    transactionId: string;
    boostId: string;
    userId: string;
    listingId: string;
    listingTitle?: string | null;
    type?: TransactionType;
    amount: Prisma.Decimal;
    currency: string;
    metadata?: Record<string, unknown>;
  }): Promise<PaymentIntent> {
    return this.paymentProvider
      .createPaymentIntent({
        ...input,
        amount: input.amount.toFixed(2),
      })
      .then(async (paymentIntent) => {
        try {
          await this.notifications?.notifyPaymentRequested({
            userId: input.userId,
            transactionId: input.transactionId,
            listingId: input.listingId,
            listingTitle: input.listingTitle,
            boostId: input.boostId,
            type: input.type,
            amount: input.amount,
            currency: input.currency,
            provider: paymentIntent.provider,
            providerRef: paymentIntent.providerRef,
            checkoutUrl: paymentIntent.checkoutUrl,
            metadata: {
              ...((input.metadata ?? {}) as Prisma.InputJsonObject),
              paymentProviderMetadata: (paymentIntent.metadata ??
                {}) as Prisma.InputJsonObject,
            },
          });
        } catch {
          this.logger.warn(
            `Could not persist payment request notification for ${input.transactionId}`,
          );
        }

        return paymentIntent;
      });
  }

  createListingFeePaymentIntent(input: {
    transactionId: string;
    userId: string;
    listingId: string;
    listingTitle?: string | null;
    amount: Prisma.Decimal;
    currency: string;
    metadata?: Record<string, unknown>;
  }): Promise<PaymentIntent> {
    return this.paymentProvider
      .createPaymentIntent({
        ...input,
        boostId: null,
        amount: input.amount.toFixed(2),
      })
      .then(async (paymentIntent) => {
        if (
          paymentIntent.provider !== this.providerName ||
          !paymentIntent.providerRef ||
          this.providerName === 'dev'
        ) {
          throw new BadRequestException(
            'A configured gateway is required for listing fees',
          );
        }
        const bound = await this.prisma.transaction.updateMany({
          where: {
            id: input.transactionId,
            listingId: input.listingId,
            userId: input.userId,
            type: TransactionType.LISTING_FEE,
            status: TransactionStatus.PENDING,
            amount: input.amount,
            currency: input.currency,
            providerRef: null,
            listing: { status: ListingStatus.APPROVED_UNPAID },
          },
          data: {
            provider: paymentIntent.provider,
            providerRef: paymentIntent.providerRef,
            metadata: mergeMetadata(
              (input.metadata ?? {}) as Prisma.JsonObject,
              {
                checkoutUrl: paymentIntent.checkoutUrl ?? null,
              },
            ),
          },
        });
        if (!bound.count)
          throw new BadRequestException(
            'Listing fee request is no longer available',
          );
        try {
          await this.notifications?.notifyPaymentRequested({
            userId: input.userId,
            transactionId: input.transactionId,
            listingId: input.listingId,
            listingTitle: input.listingTitle,
            boostId: null,
            type: TransactionType.LISTING_FEE,
            amount: input.amount,
            currency: input.currency,
            provider: paymentIntent.provider,
            providerRef: paymentIntent.providerRef,
            checkoutUrl: paymentIntent.checkoutUrl,
            metadata: {
              ...((input.metadata ?? {}) as Prisma.InputJsonObject),
              paymentProviderMetadata: (paymentIntent.metadata ??
                {}) as Prisma.InputJsonObject,
            },
          });
        } catch {
          this.logger.warn(
            `Could not persist listing fee payment request notification for ${input.transactionId}`,
          );
        }

        return paymentIntent;
      });
  }

  createWalletTopUpPaymentIntent(input: {
    transactionId: string;
    userId: string;
    amount: Prisma.Decimal;
    currency: string;
    metadata?: Record<string, unknown>;
  }): Promise<PaymentIntent> {
    return this.paymentProvider
      .createPaymentIntent({
        ...input,
        boostId: null,
        listingId: null,
        amount: input.amount.toFixed(2),
      })
      .then(async (paymentIntent) => {
        try {
          await this.notifications?.notifyPaymentRequested({
            userId: input.userId,
            transactionId: input.transactionId,
            listingId: null,
            boostId: null,
            type: TransactionType.WALLET_TOP_UP,
            amount: input.amount,
            currency: input.currency,
            provider: paymentIntent.provider,
            providerRef: paymentIntent.providerRef,
            checkoutUrl: paymentIntent.checkoutUrl,
            metadata: {
              ...((input.metadata ?? {}) as Prisma.InputJsonObject),
              paymentProviderMetadata: (paymentIntent.metadata ??
                {}) as Prisma.InputJsonObject,
            },
          });
        } catch {
          this.logger.warn(
            `Could not persist wallet top-up payment request notification for ${input.transactionId}`,
          );
        }

        return paymentIntent;
      });
  }

  completeBoostPaymentForActor(
    _user: ActingUser,
    _boostId: string,
    _input: CompleteBoostPaymentInput,
  ): Promise<Prisma.BoostGetPayload<{ include: typeof boostInclude }>> {
    void _user;
    void _boostId;
    void _input;
    return Promise.reject(
      new ForbiddenException(
        'Client payment-success shortcuts are disabled. Use a verified payment method.',
      ),
    );
  }

  completeListingFeePaymentForActor(
    _user: ActingUser,
    _transactionId: string,
    _input: { providerRef?: string },
  ): Promise<Transaction> {
    void _user;
    void _transactionId;
    void _input;
    return Promise.reject(
      new ForbiddenException(
        'Client payment-success shortcuts are disabled. Use a verified payment method.',
      ),
    );
  }

  completeWalletTopUpPaymentForActor(
    _user: ActingUser,
    _transactionId: string,
    _input: { providerRef?: string },
  ): Promise<Transaction> {
    void _user;
    void _transactionId;
    void _input;
    return Promise.reject(
      new ForbiddenException(
        'Client payment-success shortcuts are disabled. Use a verified payment method.',
      ),
    );
  }

  async handleWebhook(
    providerName: string,
    payload: unknown,
    headers: Record<string, string | string[] | undefined>,
  ) {
    if (providerName !== this.paymentProvider.name) {
      throw new NotFoundException('Payment provider not configured');
    }

    const event = await this.paymentProvider.parseWebhook(payload, headers);

    if (event.status === 'succeeded') {
      const payment = await this.completePaymentByProviderRef(event);

      return {
        received: true,
        status: event.status,
        payment,
      };
    }

    const { transaction, changed } = await this.markTransactionTerminal(event);

    if (changed) {
      await this.notifyTransactionStatusChanged(transaction);
    }

    return {
      received: true,
      status: event.status,
      transaction,
    };
  }

  private async completePaymentByProviderRef(event: PaymentWebhookEvent) {
    const transaction = await this.prisma.transaction.findFirst({
      where: {
        provider: event.provider,
        providerRef: event.providerRef,
      },
      include: {
        listing: {
          select: {
            id: true,
            title: true,
            status: true,
            sellerId: true,
            categoryId: true,
          },
        },
      },
    });

    if (!transaction) {
      throw new NotFoundException('Transaction not found');
    }

    if (transaction.type === TransactionType.LISTING_FEE) {
      this.assertListingConfirmation(transaction, event);
      return this.completeListingFeeTransaction(transaction);
    }

    if (transaction.type === TransactionType.WALLET_TOP_UP) {
      return this.completeWalletTopUpTransaction(transaction, {
        providerRef: event.providerRef,
      });
    }

    this.assertBoostConfirmation(transaction, event);
    const boost = await this.prisma.boost.findFirst({
      where: { transactionId: transaction.id },
      include: {
        transaction: true,
        listing: {
          select: {
            id: true,
            title: true,
            status: true,
            sellerId: true,
            categoryId: true,
          },
        },
      },
    });

    if (!boost) {
      throw new NotFoundException('Boost not found');
    }

    if (transaction.status === TransactionStatus.SUCCEEDED) {
      return this.prisma.boost.findFirst({
        where: { transactionId: transaction.id },
        include: boostInclude,
      });
    }

    return this.activateBoostPayment(boost, transaction, {
      providerRef: event.providerRef,
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      durationDays: event.durationDays,
    });
  }

  private assertBoostConfirmation(
    transaction: Transaction,
    event: PaymentWebhookEvent,
  ) {
    if (transaction.type !== 'BOOST_PURCHASE')
      throw new BadRequestException('Invalid purchase');
    if (
      this.providerName === 'dev' &&
      process.env.NODE_ENV !== 'production' &&
      transaction.provider === 'dev' &&
      transaction.providerRef
    )
      return;
    this.assertListingConfirmation(transaction, event);
  }

  private async markTransactionTerminal(event: PaymentWebhookEvent) {
    const transaction = await this.prisma.transaction.findFirst({
      where: {
        provider: event.provider,
        providerRef: event.providerRef,
      },
    });

    if (!transaction) {
      throw new NotFoundException('Transaction not found');
    }

    if (transaction.type === TransactionType.LISTING_FEE) {
      this.assertListingConfirmation(transaction, event);
    }
    if (transaction.type === 'BOOST_PURCHASE')
      this.assertBoostConfirmation(transaction, event);
    const status = this.getTerminalTransactionStatus(event);

    if (transaction.status === status) {
      return { transaction, changed: false };
    }

    if (!this.canApplyTerminalStatus(transaction.status, status)) {
      return { transaction, changed: false };
    }

    if (transaction.type === 'BOOST_PURCHASE') {
      const updated = await this.prisma.$transaction(async (tx) => {
        await lockBoosts(tx);
        const row = await tx.transaction.update({
          where: { id: transaction.id, status: transaction.status },
          data: {
            status,
            metadata: mergeMetadata(transaction.metadata, {
              terminalPaymentStatus: event.status,
              terminalAt: new Date().toISOString(),
            }),
          },
        });
        await tx.boost.updateMany({
          where: {
            transactionId: row.id,
            status: { in: ['ACTIVE', 'SCHEDULED'] },
          },
          data: { status: 'CANCELLED' },
        });
        if (row.listingId) await syncBoosts(tx, [row.listingId], new Date());
        return row;
      });
      if (updated.listingId)
        await indexBoosts(this.listingsIndexer, [updated.listingId]);
      return { transaction: updated, changed: true };
    }
    const updatedTransaction = await this.prisma.transaction.update({
      where: {
        id: transaction.id,
        ...(transaction.type === TransactionType.LISTING_FEE
          ? { status: transaction.status }
          : {}),
      },
      data: {
        status,
        metadata: mergeMetadata(transaction.metadata, {
          terminalPaymentStatus: event.status,
          terminalAt: new Date().toISOString(),
        }),
      },
    });

    return { transaction: updatedTransaction, changed: true };
  }

  private getTerminalTransactionStatus(event: PaymentWebhookEvent) {
    switch (event.status) {
      case 'failed':
        return TransactionStatus.FAILED;
      case 'cancelled':
        return TransactionStatus.CANCELLED;
      case 'refunded':
        return TransactionStatus.REFUNDED;
      default:
        return TransactionStatus.CANCELLED;
    }
  }

  private canApplyTerminalStatus(
    currentStatus: TransactionStatus,
    nextStatus: TransactionStatus,
  ) {
    if (nextStatus === TransactionStatus.REFUNDED) {
      return (
        currentStatus === TransactionStatus.PENDING ||
        currentStatus === TransactionStatus.SUCCEEDED
      );
    }

    return currentStatus === TransactionStatus.PENDING;
  }

  private async activateBoostPayment(
    boost: {
      id: string;
      status: BoostStatus;
      placement: BoostPlacement;
      startsAt: Date;
      endsAt: Date;
      listing: {
        categoryId: string;
        id: string;
        title: string;
        status: ListingStatus;
        sellerId: string;
      };
    },
    transaction: Transaction,
    input: CompleteBoostPaymentInput,
  ) {
    if (transaction.status === TransactionStatus.SUCCEEDED) {
      throw new BadRequestException('Boost payment has already succeeded');
    }

    if (transaction.status !== TransactionStatus.PENDING) {
      throw new BadRequestException('Boost payment is not pending');
    }

    if (
      boost.status === BoostStatus.CANCELLED ||
      boost.status === BoostStatus.EXPIRED
    ) {
      throw new BadRequestException('This boost can no longer be activated');
    }

    if (boost.listing.status !== ListingStatus.ACTIVE) {
      throw new BadRequestException(
        'Only active listings can have active boosts',
      );
    }

    const now = new Date();
    if (input.startsAt || input.endsAt || input.durationDays)
      throw new BadRequestException('Payment cannot override package dates');
    const updatedBoost = await this.prisma.$transaction(async (tx) => {
      await lockBoosts(tx);
      const current = await tx.boost.findUnique({
        where: { id: boost.id },
        include: { listing: true, transaction: true },
      });
      if (
        !current ||
        current.status !== 'SCHEDULED' ||
        current.listing.status !== 'ACTIVE' ||
        current.transaction?.status !== 'PENDING' ||
        !current.transaction.providerRef ||
        current.transaction.providerRef !== transaction.providerRef
      )
        throw new BadRequestException('Boost payment is no longer available');
      const window = await paidWindow(
        tx,
        current.listing.categoryId,
        boost.placement,
        boost.startsAt,
        boost.endsAt,
        new Date(),
      );
      await tx.transaction.update({
        where: { id: transaction.id, status: 'PENDING' },
        data: {
          status: 'SUCCEEDED',
          providerRef: transaction.providerRef,
          metadata: mergeMetadata(transaction.metadata, {
            paidAt: now.toISOString(),
          }),
        },
      });
      const result = await tx.boost.update({
        where: { id: boost.id },
        data: window,
        include: boostInclude,
      });
      if (window.status === 'ACTIVE')
        await syncBoosts(tx, [boost.listing.id], window.startsAt);
      return result;
    });
    if (updatedBoost.status === 'ACTIVE') {
      await indexBoosts(this.listingsIndexer, [boost.listing.id]);
      const { startsAt, endsAt } = updatedBoost;
      try {
        await this.notifications?.notifyBoostActivated({
          userId: transaction.userId,
          boostId: boost.id,
          listingId: boost.listing.id,
          listingTitle: boost.listing.title,
          transactionId: transaction.id,
          placement: boost.placement,
          amount: transaction.amount,
          currency: transaction.currency,
          provider: transaction.provider,
          providerRef: input.providerRef ?? transaction.providerRef,
          startsAt,
          endsAt,
        });
      } catch {
        this.logger.warn(
          `Could not persist boost activation notification for ${boost.id}`,
        );
      }
    }
    await this.notifyTransactionStatusChanged({
      ...transaction,
      status: TransactionStatus.SUCCEEDED,
    });
    return updatedBoost;
  }

  // A14 sets verified only after server-side signature and provider checks.
  private assertListingConfirmation(
    transaction: Transaction,
    event: PaymentWebhookEvent,
  ) {
    if (
      this.providerName === 'dev' ||
      event.verified !== true ||
      event.provider !== this.providerName ||
      !event.providerRef ||
      transaction.provider !== event.provider ||
      transaction.providerRef !== event.providerRef ||
      !event.amount ||
      !/^\d+(\.\d{1,2})?$/.test(event.amount) ||
      !transaction.amount.equals(event.amount) ||
      transaction.currency !== event.currency
    ) {
      throw new BadRequestException(
        'Listing fee confirmation is not verified or does not match the request',
      );
    }
  }

  private async completeListingFeeTransaction(transaction: Transaction) {
    if (transaction.status === TransactionStatus.SUCCEEDED) return transaction;
    if (
      transaction.status !== TransactionStatus.PENDING ||
      !transaction.listingId
    ) {
      throw new BadRequestException('Listing payment is not pending');
    }
    const listingId = transaction.listingId;
    const result = await this.prisma.$transaction(async (tx) => {
      const listing = await tx.listing.findUnique({
        where: { id: listingId },
        include: { category: true },
      });
      if (
        !listing ||
        listing.sellerId !== transaction.userId ||
        listing.listingPaymentMode !== 'PAID'
      ) {
        throw new BadRequestException(
          'Listing fee owner or listing does not match',
        );
      }
      const now = new Date();
      const expiresAt = new Date(
        now.getTime() + listing.category.listingExpiryDays * 86400000,
      );
      const claimed = await tx.listing.updateMany({
        where: {
          id: listingId,
          status: ListingStatus.APPROVED_UNPAID,
          sellerId: transaction.userId,
          listingPaymentMode: 'PAID',
          seller: { sellerProfile: { status: 'APPROVED' } },
        },
        data: { status: ListingStatus.ACTIVE, publishedAt: now, expiresAt },
      });
      if (!claimed.count) {
        const prior = await tx.transaction.findUnique({
          where: { id: transaction.id },
        });
        if (prior?.status === TransactionStatus.SUCCEEDED) return null;
        throw new BadRequestException(
          'Listing is no longer approved for payment',
        );
      }
      return tx.transaction.update({
        where: {
          id: transaction.id,
          status: TransactionStatus.PENDING,
          updatedAt: transaction.updatedAt,
        },
        data: {
          status: TransactionStatus.SUCCEEDED,
          metadata: mergeMetadata(transaction.metadata, {
            paidAt: now.toISOString(),
            verifiedListingPayment: true,
          }),
        },
      });
    });
    if (!result)
      return this.prisma.transaction.findUnique({
        where: { id: transaction.id },
      });
    if (this.listingsIndexer) {
      try {
        const listing = await this.prisma.listing.findUnique({
          where: { id: listingId, status: ListingStatus.ACTIVE },
          include: {
            seller: { select: { displayName: true } },
            category: true,
            images: true,
            boosts: true,
          },
        });
        if (listing) await this.listingsIndexer.indexListing(listing);
      } catch {
        this.logger.warn('Could not index paid listing ' + listingId);
      }
    }
    await this.notifyTransactionStatusChanged(result);
    return result;
  }

  private async completeWalletTopUpTransaction(
    transaction: Transaction,
    input: { providerRef?: string },
  ) {
    if (transaction.status === TransactionStatus.SUCCEEDED) {
      return this.prisma.transaction.findUnique({
        where: { id: transaction.id },
      });
    }

    if (transaction.status !== TransactionStatus.PENDING) {
      throw new BadRequestException('Wallet top-up payment is not pending');
    }

    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const updatedTransaction = await tx.transaction.update({
        where: { id: transaction.id },
        data: {
          status: TransactionStatus.SUCCEEDED,
          providerRef: input.providerRef ?? transaction.providerRef,
          metadata: mergeMetadata(transaction.metadata, {
            paidAt: now.toISOString(),
          }),
        },
      });
      const wallet = await tx.walletAccount.upsert({
        where: { userId: transaction.userId },
        update: {},
        create: {
          userId: transaction.userId,
          currency: transaction.currency,
        },
      });

      if (wallet.currency !== transaction.currency) {
        throw new BadRequestException(
          'Wallet currency does not match top-up currency',
        );
      }

      const nextBalance = new Prisma.Decimal(wallet.balance).plus(
        transaction.amount,
      );
      const updatedWallet = await tx.walletAccount.update({
        where: { id: wallet.id },
        data: { balance: nextBalance },
      });
      const ledger = await tx.walletLedger.create({
        data: {
          walletId: wallet.id,
          transactionId: transaction.id,
          type: 'SELF_TOP_UP',
          amount: transaction.amount,
          currency: transaction.currency,
          balanceAfter: nextBalance,
          metadata: {
            provider: transaction.provider,
            providerRef: input.providerRef ?? transaction.providerRef,
            paidAt: now.toISOString(),
          },
        },
      });

      return {
        ledger,
        transaction: updatedTransaction,
        wallet: updatedWallet,
      };
    });

    try {
      await this.notifications?.notifyWalletTopUp({
        userId: transaction.userId,
        transactionId: transaction.id,
        walletId: result.wallet.id,
        ledgerId: result.ledger.id,
        amount: transaction.amount,
        currency: transaction.currency,
        balanceAfter: result.wallet.balance,
        note: 'Seller wallet top-up',
      });
    } catch {
      this.logger.warn(
        `Could not persist wallet top-up notification for ${result.wallet.id}`,
      );
    }

    await this.notifyTransactionStatusChanged({
      ...transaction,
      status: TransactionStatus.SUCCEEDED,
      providerRef: input.providerRef ?? transaction.providerRef,
    });

    return result;
  }

  private async notifyTransactionStatusChanged(
    transaction: Pick<
      Transaction,
      | 'id'
      | 'userId'
      | 'listingId'
      | 'type'
      | 'status'
      | 'amount'
      | 'currency'
      | 'provider'
      | 'providerRef'
    >,
  ) {
    try {
      const context = await this.getTransactionNotificationContext(
        transaction.id,
      );

      await this.notifications?.notifyTransactionStatusChanged({
        userId: transaction.userId,
        transactionId: transaction.id,
        listingId: transaction.listingId ?? context.listingId,
        listingTitle: context.listingTitle,
        boostId: context.boostId,
        type: transaction.type,
        status: transaction.status,
        amount: transaction.amount,
        currency: transaction.currency,
        provider: transaction.provider,
        providerRef: transaction.providerRef,
      });
    } catch {
      this.logger.warn(
        `Could not persist transaction notification for ${transaction.id}`,
      );
    }
  }

  private async getTransactionNotificationContext(transactionId: string) {
    const boost = await this.prisma.boost.findFirst({
      where: { transactionId },
      select: {
        id: true,
        listing: {
          select: {
            id: true,
            title: true,
          },
        },
      },
    });

    if (boost?.listing) {
      return {
        boostId: boost.id,
        listingId: boost.listing.id,
        listingTitle: boost.listing.title,
      };
    }

    const transaction = await this.prisma.transaction.findFirst({
      where: { id: transactionId },
      select: {
        listing: {
          select: {
            id: true,
            title: true,
          },
        },
      },
    });

    return {
      boostId: null,
      listingId: transaction?.listing?.id ?? null,
      listingTitle: transaction?.listing?.title ?? null,
    };
  }
}
