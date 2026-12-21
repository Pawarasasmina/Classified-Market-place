import { publicListingWhere } from '../listings/listing-visibility';
import {
  AlertPreferencesDto,
  preferences,
  sendWhatsApp,
} from './alert-preferences';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  BoostPlacement,
  ListingStatus,
  MessageType,
  NotificationType,
  Prisma,
  SellerPriorityTier,
  SellerReviewStatus,
  TransactionStatus,
  TransactionType,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MarkNotificationReadDto } from './dto/mark-notification-read.dto';
import { QueryNotificationsDto } from './dto/query-notifications.dto';

type CreateNotificationInput = {
  eventKey?: string;
  userId: string;
  actorId?: string | null;
  listingId?: string | null;
  conversationId?: string | null;
  messageId?: string | null;
  transactionId?: string | null;
  type: NotificationType;
  title: string;
  body?: string | null;
  metadata?: Prisma.InputJsonValue;
};

type NotifyMessageInput = {
  sellerId?: string;
  recipientIds: string[];
  actorId: string;
  conversationId: string;
  messageId: string;
  listingId?: string | null;
  messageType?: MessageType;
  notificationType?: NotificationType;
  senderName: string;
  preview: string;
  metadata?: Prisma.InputJsonObject;
};

type NotifyListingStatusChangedInput = {
  userId: string;
  actorId?: string | null;
  listingId: string;
  listingTitle: string;
  version?: Date;
  status: ListingStatus;
  body?: string | null;
  metadata?: Prisma.InputJsonObject;
};

type NotifyBoostActivatedInput = {
  userId: string;
  actorId?: string | null;
  boostId?: string | null;
  listingId: string;
  listingTitle: string;
  transactionId?: string | null;
  placement?: BoostPlacement | null;
  boostPackageId?: string | null;
  boostPackageName?: string | null;
  amount?: Prisma.Decimal | string | number | null;
  currency?: string | null;
  provider?: string | null;
  providerRef?: string | null;
  startsAt: Date;
  endsAt: Date;
  metadata?: Prisma.InputJsonObject;
};

type NotifyTransactionStatusChangedInput = {
  userId: string;
  transactionId: string;
  status: TransactionStatus;
  amount?: Prisma.Decimal | string | number | null;
  currency?: string | null;
  listingId?: string | null;
  listingTitle?: string | null;
  boostId?: string | null;
  type?: TransactionType;
  provider?: string | null;
  providerRef?: string | null;
  metadata?: Prisma.InputJsonObject;
};

type NotifyPaymentRequestedInput = {
  userId: string;
  transactionId: string;
  listingId?: string | null;
  listingTitle?: string | null;
  boostId?: string | null;
  type?: TransactionType;
  amount: Prisma.Decimal | string | number;
  currency?: string | null;
  provider?: string | null;
  providerRef?: string | null;
  checkoutUrl?: string | null;
  metadata?: Prisma.InputJsonObject;
};

type NotifySellerRatedInput = {
  userId: string;
  actorId: string;
  ratingId?: string | null;
  listingId: string;
  listingTitle: string;
  stars: number;
  review?: string | null;
  reviewStatus?: SellerReviewStatus | null;
  version?: Date;
  updated: boolean;
  averageRating: number | null;
  ratingCount: number;
};

type NotifySellerAccountDecisionInput = {
  userId: string;
  actorId?: string | null;
  version?: Date;
  previousTier: SellerPriorityTier;
  nextTier: SellerPriorityTier;
  metadata?: Prisma.InputJsonObject;
};

type NotifyWalletTopUpInput = {
  userId: string;
  actorId?: string | null;
  transactionId?: string | null;
  walletId: string;
  ledgerId: string;
  amount: Prisma.Decimal | string | number;
  currency?: string | null;
  balanceAfter: Prisma.Decimal | string | number;
  note?: string | null;
};

const notificationInclude = {
  actor: {
    select: {
      id: true,
      displayName: true,
      avatarUrl: true,
    },
  },
  listing: {
    select: {
      id: true,
      title: true,
      status: true,
    },
  },
  conversation: {
    select: {
      id: true,
      listingId: true,
    },
  },
  message: {
    select: {
      id: true,
      type: true,
      conversationId: true,
      listingId: true,
      createdAt: true,
    },
  },
  transaction: {
    select: {
      id: true,
      type: true,
      status: true,
      amount: true,
      currency: true,
      createdAt: true,
    },
  },
} satisfies Prisma.NotificationInclude;

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  private readonly logger = new Logger(NotificationsService.name);

  preferences(userId: string, input?: AlertPreferencesDto) {
    return preferences(this.prisma, userId, input);
  }

  async createNotification(input: CreateNotificationInput) {
    try {
      const notification = await this.prisma.notification.create({
        data: {
          userId: input.userId,
          ...(input.eventKey
            ? {
                event: {
                  create: { userId: input.userId, key: input.eventKey },
                },
              }
            : {}),
          actorId: input.actorId ?? undefined,
          listingId: input.listingId ?? undefined,
          conversationId: input.conversationId ?? undefined,
          messageId: input.messageId ?? undefined,
          transactionId: input.transactionId ?? undefined,
          type: input.type,
          title: input.title,
          body: input.body ?? undefined,
          metadata: input.metadata,
        },
        include: notificationInclude,
      });
      return this.redactRatingNotification(notification);
    } catch (error) {
      if (
        input.eventKey &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const receipt = await this.prisma.alertEvent.findUnique({
          where: { userId_key: { userId: input.userId, key: input.eventKey } },
          include: { notification: { include: notificationInclude } },
        });
        if (receipt)
          return receipt.notification
            ? this.redactRatingNotification(receipt.notification)
            : null;
      }
      throw error;
    }
  }

  async create(input: CreateNotificationInput) {
    return this.createNotification(input);
  }

  async notifyMessage(input: NotifyMessageInput) {
    const recipientIds = [
      ...new Set(input.recipientIds.filter((id) => id !== input.actorId)),
    ];

    if (!recipientIds.length) {
      return [];
    }

    const alerts = await Promise.all(
      recipientIds.map((recipientId) =>
        this.createNotification({
          eventKey: 'message:' + input.messageId,
          userId: recipientId,
          actorId: input.actorId,
          listingId: input.listingId,
          conversationId: input.conversationId,
          messageId: input.messageId,
          type:
            input.notificationType ??
            (input.messageType === MessageType.OFFER
              ? NotificationType.OFFER
              : NotificationType.MESSAGE),
          title: `New message from ${input.senderName}`,
          body: input.preview,
          metadata: {
            deepLink: `/messages?conversation=${input.conversationId}`,
            messageType: input.messageType,
            ...input.metadata,
          },
        }),
      ),
    );
    if (
      input.sellerId &&
      recipientIds.includes(input.sellerId) &&
      input.messageType &&
      (
        [
          MessageType.TEXT,
          MessageType.IMAGE,
          MessageType.FILE,
          MessageType.OFFER,
        ] as MessageType[]
      ).includes(input.messageType)
    ) {
      const offer = input.messageType === MessageType.OFFER;
      void sendWhatsApp(
        this.prisma,
        input.sellerId,
        offer ? 'offer' : 'lead',
        offer ? input.messageId : input.conversationId,
      ).catch(() =>
        this.logger.warn('Could not deliver WhatsApp seller alert'),
      );
    }
    return alerts;
  }

  async notifyListingStatusChanged(input: NotifyListingStatusChangedInput) {
    return this.createNotification({
      userId: input.userId,
      actorId: input.actorId,
      listingId: input.listingId,
      eventKey:
        input.version &&
        [
          'listing',
          input.listingId,
          input.status,
          input.version.toISOString(),
        ].join(':'),
      type: NotificationType.LISTING,
      title: this.getListingStatusTitle(input.status),
      body:
        input.body ??
        (input.status === ListingStatus.APPROVED_UNPAID
          ? `${input.listingTitle} was approved. It stays private until payment is confirmed.`
          : `${input.listingTitle} is now ${input.status.toLowerCase()}.`),
      metadata: {
        deepLink:
          input.status === ListingStatus.ACTIVE
            ? `/listings/${input.listingId}`
            : '/my-listings',
        status: input.status,
        ...input.metadata,
      },
    });
  }

  async notifyBoostActivated(input: NotifyBoostActivatedInput) {
    return this.createNotification({
      userId: input.userId,
      actorId: input.actorId,
      listingId: input.listingId,
      transactionId: input.transactionId,
      eventKey:
        'boost:active:' +
        (input.boostId ??
          input.transactionId ??
          input.listingId + ':' + input.startsAt.toISOString()),
      type: NotificationType.BOOST,
      title: 'Boost activated',
      body: `${input.listingTitle} is boosted until ${this.formatNotificationDate(
        input.endsAt,
      )}.`,
      metadata: {
        deepLink: `/listings/${input.listingId}`,
        boostId: input.boostId,
        placement: input.placement,
        boostPackageId: input.boostPackageId,
        boostPackageName: input.boostPackageName,
        amount: input.amount == null ? null : String(input.amount),
        currency: input.currency,
        provider: input.provider,
        providerRef: input.providerRef,
        startsAt: input.startsAt.toISOString(),
        endsAt: input.endsAt.toISOString(),
        ...input.metadata,
      },
    });
  }

  async notifyTransactionStatusChanged(
    input: NotifyTransactionStatusChangedInput,
  ) {
    return this.createNotification({
      userId: input.userId,
      listingId: input.listingId,
      transactionId: input.transactionId,
      type: NotificationType.TRANSACTION,
      eventKey: 'payment:' + input.transactionId + ':' + input.status,
      title: this.getTransactionStatusTitle(input.status),
      body: this.getTransactionStatusBody(input),
      metadata: {
        deepLink: this.getTransactionStatusDeepLink(input),
        status: input.status,
        transactionType: input.type,
        boostId: input.boostId,
        provider: input.provider,
        providerRef: input.providerRef,
        ...input.metadata,
      },
    });
  }

  async notifyPaymentRequested(input: NotifyPaymentRequestedInput) {
    return this.createNotification({
      userId: input.userId,
      listingId: input.listingId,
      transactionId: input.transactionId,
      type: NotificationType.TRANSACTION,
      eventKey: 'payment:' + input.transactionId + ':PENDING',
      title: 'Payment request created',
      body: this.getPaymentRequestBody(input),
      metadata: {
        deepLink: this.getPaymentRequestDeepLink(input),
        status: TransactionStatus.PENDING,
        transactionType: input.type,
        provider: input.provider,
        providerRef: input.providerRef,
        checkoutUrl: input.checkoutUrl,
        boostId: input.boostId,
        ...input.metadata,
      },
    });
  }

  async notifySellerRated(input: NotifySellerRatedInput) {
    return this.createNotification({
      userId: input.userId,
      actorId: input.actorId,
      listingId: input.listingId,
      eventKey: input.ratingId
        ? 'rating:' +
          input.ratingId +
          ':' +
          (input.version?.toISOString() ?? input.updated)
        : undefined,
      type: NotificationType.RATING,
      title: input.updated
        ? 'Customer feedback updated'
        : 'New customer feedback',
      body: 'Seller feedback was updated. Approved feedback is available on the seller profile.',
      metadata: {
        deepLink: '/my-listings#seller-feedback',
        ratingId: input.ratingId,
      },
    });
  }

  async notifySellerAccountDecision(input: NotifySellerAccountDecisionInput) {
    const profileStatus = input.metadata?.sellerProfileStatus;
    const status =
      typeof profileStatus === 'string' ? profileStatus : undefined;
    if (!status && input.previousTier === input.nextTier) {
      return null;
    }

    const approved = status
      ? status === 'APPROVED'
      : input.previousTier === SellerPriorityTier.NONE &&
        input.nextTier !== SellerPriorityTier.NONE;
    const rejected = status
      ? status === 'REJECTED'
      : input.previousTier !== SellerPriorityTier.NONE &&
        input.nextTier === SellerPriorityTier.NONE;

    return this.createNotification({
      userId: input.userId,
      actorId: input.actorId,
      type: NotificationType.SYSTEM,
      eventKey:
        input.version &&
        'seller:' +
          input.version.toISOString() +
          ':' +
          (status ?? input.nextTier),
      title:
        status === 'SUSPENDED'
          ? 'Seller account suspended'
          : approved
            ? 'Seller account approved'
            : rejected
              ? 'Seller account rejected'
              : 'Seller account status updated',
      body:
        status === 'SUSPENDED'
          ? 'Your seller account has been suspended. Check your profile for next steps.'
          : approved && input.nextTier === SellerPriorityTier.NONE
            ? 'Your seller account has been approved.'
            : this.getSellerAccountDecisionBody(input.nextTier, {
                approved,
                rejected,
              }),
      metadata: {
        deepLink: '/profile',
        previousTier: input.previousTier,
        sellerPriorityTier: input.nextTier,
        ...input.metadata,
      },
    });
  }

  async notifyWalletTopUp(input: NotifyWalletTopUpInput) {
    const amount = this.formatPaymentAmount(input.amount, input.currency);
    const balanceAfter = this.formatPaymentAmount(
      input.balanceAfter,
      input.currency,
    );

    return this.createNotification({
      userId: input.userId,
      actorId: input.actorId,
      transactionId: input.transactionId,
      type: NotificationType.TRANSACTION,
      eventKey: input.transactionId
        ? 'payment:' + input.transactionId + ':SUCCEEDED'
        : 'wallet:' + input.ledgerId,
      title: 'Wallet topped up',
      body: `${amount} was added to your wallet. New balance: ${balanceAfter}.`,
      metadata: {
        deepLink: '/wallet',
        walletId: input.walletId,
        walletLedgerId: input.ledgerId,
        amount: String(input.amount),
        currency: input.currency ?? 'AED',
        balanceAfter: String(input.balanceAfter),
        note: input.note ?? null,
      },
    });
  }

  async publishPriceDrop(listingId: string) {
    const snapshot = await this.prisma.listingAlertPrice.findUnique({
      where: { listingId },
    });
    if (!snapshot) return;
    const listing = await this.prisma.listing.findFirst({
      where: {
        id: listingId,
        ...publicListingWhere(),
        seller: { deactivatedAt: null },
      },
      select: {
        price: true,
        currency: true,
        title: true,
        sellerId: true,
        updatedAt: true,
      },
    });
    if (!listing) return;
    if (
      listing.currency === snapshot.currency &&
      listing.price.lt(snapshot.price)
    ) {
      const saved = await this.prisma.savedListing.findMany({
        where: {
          listingId,
          userId: { not: listing.sellerId },
          createdAt: { lte: listing.updatedAt },
          user: {
            deactivatedAt: null,
            NOT: { alertPreferences: { is: { priceDrops: false } } },
          },
        },
        select: { userId: true },
      });
      for (const { userId } of saved) {
        await this.createNotification({
          userId,
          listingId,
          type: 'LISTING',
          title: 'Saved listing price dropped',
          eventKey:
            'price:' + listingId + ':' + listing.updatedAt.toISOString(),
          body:
            listing.title +
            ' is now ' +
            this.formatPaymentAmount(listing.price, listing.currency) +
            '.',
          metadata: {
            deepLink: '/listings/' + listingId,
            previousPrice: snapshot.price.toFixed(2),
            price: listing.price.toFixed(2),
            currency: listing.currency,
          },
        });
      }
    }
    await this.prisma.listingAlertPrice.deleteMany({
      where: {
        listingId,
        price: snapshot.price,
        currency: snapshot.currency,
        listing: { status: 'ACTIVE', updatedAt: listing.updatedAt },
      },
    });
  }

  async notifyBoostEnded(row: {
    id: string;
    listingId: string;
    purchaserId: string;
    status: string;
    transactionId: string | null;
  }) {
    return this.createNotification({
      userId: row.purchaserId,
      listingId: row.listingId,
      transactionId: row.transactionId,
      type: 'BOOST',
      title: row.status === 'CANCELLED' ? 'Boost cancelled' : 'Boost expired',
      body: 'Check your listing and promotion history.',
      eventKey: 'boost:end:' + row.id,
      metadata: {
        deepLink: '/boosts/' + row.id + '/checkout',
        boostId: row.id,
        status: row.status,
      },
    });
  }

  async findMine(userId: string, query: QueryNotificationsDto) {
    const take = query.take ?? 25;

    const notifications = await this.prisma.notification.findMany({
      where: this.buildUserNotificationWhere(userId, query),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      ...(query.cursor
        ? {
            cursor: { id: query.cursor },
            skip: 1,
          }
        : {}),
      include: notificationInclude,
    });
    return notifications.map((notification) =>
      this.redactRatingNotification(notification),
    );
  }

  async getUnreadCount(userId: string) {
    const count = await this.prisma.notification.count({
      where: {
        userId,
        readAt: null,
      },
    });

    return { count };
  }

  async markRead(
    userId: string,
    notificationId: string,
    dto: MarkNotificationReadDto,
  ) {
    const notification = await this.prisma.notification.findUnique({
      where: { id: notificationId },
      select: {
        id: true,
        userId: true,
        readAt: true,
      },
    });

    if (!notification || notification.userId !== userId) {
      throw new NotFoundException('Notification not found');
    }

    const read = dto.read ?? true;

    const updated = await this.prisma.notification.update({
      where: { id: notificationId },
      data: {
        readAt: read ? (notification.readAt ?? new Date()) : null,
      },
      include: notificationInclude,
    });
    return this.redactRatingNotification(updated);
  }

  async markAllRead(userId: string) {
    const result = await this.prisma.notification.updateMany({
      where: {
        userId,
        readAt: null,
      },
      data: {
        readAt: new Date(),
      },
    });

    return { count: result.count };
  }

  async remove(userId: string, notificationId: string) {
    const notification = await this.prisma.notification.findUnique({
      where: { id: notificationId },
      select: {
        id: true,
        userId: true,
      },
    });

    if (!notification || notification.userId !== userId) {
      throw new NotFoundException('Notification not found');
    }

    await this.prisma.notification.delete({
      where: { id: notificationId },
    });

    return { deleted: true };
  }

  private buildUserNotificationWhere(
    userId: string,
    query: QueryNotificationsDto,
  ): Prisma.NotificationWhereInput {
    return {
      userId,
      ...(query.unread === undefined
        ? {}
        : query.unread
          ? { readAt: null }
          : { readAt: { not: null } }),
      ...(query.type ? { type: query.type } : {}),
      ...(query.listingId ? { listingId: query.listingId } : {}),
      ...(query.conversationId ? { conversationId: query.conversationId } : {}),
      ...(query.messageId ? { messageId: query.messageId } : {}),
      ...(query.transactionId ? { transactionId: query.transactionId } : {}),
    };
  }

  private getListingStatusTitle(status: ListingStatus) {
    switch (status) {
      case ListingStatus.APPROVED_UNPAID:
        return 'Listing approved, payment required';
      case ListingStatus.ACTIVE:
        return 'Listing approved';
      case ListingStatus.REJECTED:
        return 'Listing rejected';
      case ListingStatus.PENDING:
        return 'Listing submitted for review';
      case ListingStatus.PAUSED:
        return 'Listing paused';
      case ListingStatus.EXPIRED:
        return 'Listing expired';
      case ListingStatus.REMOVED:
      case ListingStatus.DELETED:
        return 'Listing removed';
      case ListingStatus.DRAFT:
        return 'Listing saved as draft';
      default:
        return 'Listing status changed';
    }
  }

  private getTransactionStatusTitle(status: TransactionStatus) {
    switch (status) {
      case TransactionStatus.SUCCEEDED:
        return 'Payment succeeded';
      case TransactionStatus.FAILED:
        return 'Payment failed';
      case TransactionStatus.CANCELLED:
        return 'Payment cancelled';
      case TransactionStatus.REFUNDED:
        return 'Payment refunded';
      default:
        return 'Payment update';
    }
  }

  private redactRatingNotification<
    T extends {
      type: NotificationType;
      body: string | null;
      metadata: Prisma.JsonValue;
    },
  >(notification: T): T {
    if (notification.type !== NotificationType.RATING) return notification;
    const metadata =
      notification.metadata &&
      typeof notification.metadata === 'object' &&
      !Array.isArray(notification.metadata)
        ? notification.metadata
        : {};
    return {
      ...notification,
      body: 'Seller feedback was updated. Approved feedback is available on the seller profile.',
      metadata: {
        deepLink: '/my-listings#seller-feedback',
        ratingId:
          typeof metadata.ratingId === 'string' ? metadata.ratingId : null,
      },
    };
  }

  private getTransactionStatusBody(input: NotifyTransactionStatusChangedInput) {
    const amount =
      input.amount == null
        ? null
        : this.formatPaymentAmount(input.amount, input.currency);
    const target = input.listingTitle
      ? ` for ${input.listingTitle}`
      : input.listingId
        ? ' for your listing'
        : '';

    switch (input.status) {
      case TransactionStatus.SUCCEEDED:
        return amount
          ? `Your ${amount} payment${target} was successful.`
          : `Your payment${target} was successful.`;
      case TransactionStatus.FAILED:
        return amount
          ? `Your ${amount} payment${target} failed.`
          : `Your payment${target} failed.`;
      case TransactionStatus.CANCELLED:
        return amount
          ? `Your ${amount} payment${target} was cancelled.`
          : `Your payment${target} was cancelled.`;
      case TransactionStatus.REFUNDED:
        return amount
          ? `Your ${amount} payment${target} was refunded.`
          : `Your payment${target} was refunded.`;
      default:
        return `Your payment${target} status changed.`;
    }
  }

  private getTransactionStatusDeepLink(
    input: NotifyTransactionStatusChangedInput,
  ) {
    if (input.type === TransactionType.WALLET_TOP_UP) return '/wallet';
    if (
      input.status !== TransactionStatus.SUCCEEDED &&
      input.type === TransactionType.LISTING_FEE
    )
      return '/transactions?type=LISTING_FEE';
    if (input.boostId) {
      const params = new URLSearchParams({
        status: input.status,
      });

      if (input.listingId) {
        params.set('listingId', input.listingId);
      }

      params.set('transactionId', input.transactionId);

      return `/boosts/${input.boostId}/checkout?${params.toString()}`;
    }

    if (input.type === TransactionType.LISTING_FEE && input.listingId) {
      const params = new URLSearchParams({
        status: input.status,
        transactionId: input.transactionId,
      });

      return `/listings/${input.listingId}/checkout?${params.toString()}`;
    }

    return input.listingId ? `/listings/${input.listingId}` : '/transactions';
  }

  private getPaymentRequestBody(input: NotifyPaymentRequestedInput) {
    const amount = this.formatPaymentAmount(input.amount, input.currency);
    const target = input.listingTitle
      ? ` for ${input.listingTitle}`
      : input.listingId
        ? ' for your listing'
        : '';

    return `Complete your ${amount} payment${target}.`;
  }

  private getPaymentRequestDeepLink(input: NotifyPaymentRequestedInput) {
    if (input.type === TransactionType.WALLET_TOP_UP) return '/wallet';
    if (input.boostId) {
      const params = new URLSearchParams({
        status: TransactionStatus.PENDING,
      });

      if (input.listingId) {
        params.set('listingId', input.listingId);
      }

      params.set('transactionId', input.transactionId);

      return `/boosts/${input.boostId}/checkout?${params.toString()}`;
    }

    if (input.type === TransactionType.LISTING_FEE && input.listingId) {
      const params = new URLSearchParams({
        status: TransactionStatus.PENDING,
        transactionId: input.transactionId,
      });

      return `/listings/${input.listingId}/checkout?${params.toString()}`;
    }

    return input.listingId ? `/listings/${input.listingId}` : '/transactions';
  }

  private formatPaymentAmount(
    amount: Prisma.Decimal | string | number,
    currency?: string | null,
  ) {
    return `${currency ?? 'AED'} ${Number(amount).toLocaleString()}`;
  }

  private formatNotificationDate(value: Date) {
    return new Intl.DateTimeFormat('en', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(value);
  }

  private getSellerAccountDecisionBody(
    tier: SellerPriorityTier,
    decision: { approved: boolean; rejected: boolean },
  ) {
    if (decision.approved) {
      return `Your seller account has been approved as ${this.formatSellerTier(tier)}.`;
    }

    if (decision.rejected) {
      return 'Your seller account approval was rejected or removed. Contact support if you need more details.';
    }

    return `Your seller account status changed to ${this.formatSellerTier(tier)}.`;
  }

  private formatSellerTier(tier: SellerPriorityTier) {
    return tier
      .toLowerCase()
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (letter) => letter.toUpperCase());
  }
}
