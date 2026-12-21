import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import {
  BoostPlacement,
  BoostStatus,
  ListingStatus,
  Prisma,
  TransactionStatus,
  TransactionType,
} from '@prisma/client';
import { ListingsIndexer } from '../search/indexers/listings.indexer';
import { BoostExpirationService } from './boost-expiration.service';
import {
  indexBoosts,
  lockBoosts,
  paidBoost,
  paidWindow,
  reserveListing,
  slotKey,
  syncBoosts,
  defaultSlots,
} from './boost-scheduling';
import { PaymentsService } from '../payments/payments.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SellerProfilesService } from '../seller-profiles/seller-profiles.service';
import { CompleteBoostPaymentDto } from './dto/complete-boost-payment.dto';
import { CreateBoostPackageDto } from './dto/create-boost-package.dto';
import { CreateBoostDto } from './dto/create-boost.dto';
import { QueryBoostsDto } from './dto/query-boosts.dto';
import { UpdateBoostPackageDto } from './dto/update-boost-package.dto';

type ActingUser = {
  id: string;
  role: string;
};

type ResolvedBoostPackage = {
  id?: string;
  name: string;
  placement: BoostPlacement;
  price: Prisma.Decimal;
  currency: string;
  durationDays: number;
};

type BoostableListing = {
  id: string;
  title: string;
  status: ListingStatus;
  sellerId: string;
  categoryId: string;
  category: {
    id: string;
    parentId: string | null;
  };
};

const defaultBoostPrice = new Prisma.Decimal(25);
const defaultBoostCurrency = 'AED';
const defaultBoostPlacement = BoostPlacement.HIGHLIGHTED_LISTING;
const activeBoostStatuses = [BoostStatus.ACTIVE];

const defaultBoostPackages = [
  {
    slug: 'top-listing-7-days',
    name: 'Top listing',
    description: 'Prioritized placement at the top of customer results.',
    placement: BoostPlacement.TOP_LISTING,
    price: new Prisma.Decimal(35),
    currency: defaultBoostCurrency,
    durationDays: 7,
    sortOrder: 10,
  },
  {
    slug: 'highlighted-listing-7-days',
    name: 'Highlighted listing',
    description: 'Highlighted badge and boosted ordering across lists.',
    placement: BoostPlacement.HIGHLIGHTED_LISTING,
    price: defaultBoostPrice,
    currency: defaultBoostCurrency,
    durationDays: 7,
    sortOrder: 20,
  },
  {
    slug: 'category-priority-7-days',
    name: 'Category priority',
    description: 'Priority placement inside category results.',
    placement: BoostPlacement.CATEGORY_PRIORITY,
    price: new Prisma.Decimal(30),
    currency: defaultBoostCurrency,
    durationDays: 7,
    sortOrder: 30,
  },
  {
    slug: 'homepage-promotion-7-days',
    name: 'Homepage promotion',
    description: 'Promoted placement on the customer-facing homepage.',
    placement: BoostPlacement.HOMEPAGE_PROMOTION,
    price: new Prisma.Decimal(45),
    currency: defaultBoostCurrency,
    durationDays: 7,
    sortOrder: 40,
  },
  {
    slug: 'time-based-boost-3-days',
    name: 'Time-based boost',
    description: 'Short campaign boost for a fixed promotion window.',
    placement: BoostPlacement.TIME_BASED_BOOST,
    price: new Prisma.Decimal(15),
    currency: defaultBoostCurrency,
    durationDays: 3,
    sortOrder: 50,
  },
] satisfies Prisma.BoostPackageCreateInput[];

const listingSelect = {
  id: true,
  title: true,
  status: true,
  sellerId: true,
  categoryId: true,
  category: {
    select: {
      id: true,
      parentId: true,
    },
  },
} satisfies Prisma.ListingSelect;

const boostPackageInclude = {
  categories: {
    include: {
      category: true,
    },
    orderBy: { createdAt: 'asc' as const },
  },
} satisfies Prisma.BoostPackageInclude;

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
  package: {
    select: {
      id: true,
      slug: true,
      name: true,
      placement: true,
      price: true,
      currency: true,
      durationDays: true,
      categories: {
        include: {
          category: {
            select: {
              id: true,
              name: true,
              slug: true,
              parentId: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.BoostInclude;

function isAdminRole(role: string) {
  return role.toUpperCase() === 'ADMIN';
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function parseDateInput(value: string | undefined, fallback: Date) {
  if (!value) {
    return fallback;
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException('Boost dates must be valid ISO timestamps');
  }

  return date;
}

function slugify(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeCurrency(value: string | undefined) {
  return (value ?? defaultBoostCurrency).trim().toUpperCase();
}

function buildBoostPackageMetadata(boostPackage: ResolvedBoostPackage) {
  return {
    ...(boostPackage.id ? { boostPackageId: boostPackage.id } : {}),
    boostPackageName: boostPackage.name,
    placement: boostPackage.placement,
    durationDays: boostPackage.durationDays,
  } satisfies Prisma.InputJsonObject;
}

function getListingCategoryScope(listing: BoostableListing) {
  return [
    listing.categoryId,
    ...(listing.category.parentId ? [listing.category.parentId] : []),
  ];
}

function buildPackageAvailabilityWhere(listing: BoostableListing) {
  const categoryIds = getListingCategoryScope(listing);

  return {
    OR: [
      { categories: { none: {} } },
      {
        categories: {
          some: {
            categoryId: { in: categoryIds },
          },
        },
      },
    ],
  } satisfies Prisma.BoostPackageWhereInput;
}

@Injectable()
export class BoostsService implements OnModuleInit {
  private readonly logger = new Logger(BoostsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentsService: PaymentsService,
    private readonly notifications?: NotificationsService,
    private readonly sellerProfilesService?: SellerProfilesService,
    private readonly expiration?: BoostExpirationService,
    private readonly indexer?: ListingsIndexer,
  ) {}

  async onModuleInit() {
    await this.seedDefaultPackages();
  }

  async createForListing(
    user: ActingUser,
    listingId: string,
    createBoostDto: CreateBoostDto,
  ) {
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
      select: listingSelect,
    });

    if (!listing || listing.status === ListingStatus.DELETED) {
      throw new NotFoundException('Listing not found');
    }

    if (!isAdminRole(user.role) && listing.sellerId !== user.id) {
      throw new ForbiddenException('You can only boost your own listings');
    }

    if (!isAdminRole(user.role)) {
      await this.requireSellerProfilesService().assertApprovedSeller(user.id);
    }

    if (listing.status !== ListingStatus.ACTIVE) {
      throw new BadRequestException('Only active listings can be boosted');
    }

    const now = new Date();
    const boostPackage = await this.resolveBoostPackage(
      listing,
      createBoostDto,
    );
    if (
      (createBoostDto.expectedPrice != null &&
        !boostPackage.price.equals(createBoostDto.expectedPrice)) ||
      (createBoostDto.expectedCurrency != null &&
        boostPackage.currency !== createBoostDto.expectedCurrency)
    ) {
      throw new BadRequestException('Price changed. Review the package again.');
    }
    const placement = boostPackage.placement;
    if (createBoostDto.endsAt)
      throw new BadRequestException('Package end time is set by the server');
    const startsAt = new Date(
      Math.max(
        now.getTime(),
        parseDateInput(createBoostDto.startsAt, now).getTime(),
      ),
    );
    const endsAt = addDays(startsAt, boostPackage.durationDays);

    if (createBoostDto.paymentMethod === 'WALLET') {
      return this.createWalletBoost({
        requestId: createBoostDto.requestId,
        user,
        listingId,
        listingTitle: listing.title,
        categoryId: listing.categoryId,
        boostPackage,
        startsAt,
        endsAt,
      });
    }

    if (
      this.paymentsService.providerName === 'dev' &&
      process.env.NODE_ENV === 'production'
    )
      throw new BadRequestException(
        'Gateway unavailable. Choose wallet payment.',
      );
    const boost = await this.prisma.$transaction(async (tx) => {
      await lockBoosts(tx);
      await reserveListing(tx, listingId, startsAt, endsAt);
      const transaction = await tx.transaction.create({
        data: {
          userId: user.id,
          listingId,
          type: TransactionType.BOOST_PURCHASE,
          status: TransactionStatus.PENDING,
          amount: boostPackage.price,
          currency: boostPackage.currency,
          provider: this.paymentsService.providerName,
          metadata: {
            ...buildBoostPackageMetadata(boostPackage),
            requestedStartsAt: startsAt.toISOString(),
            requestedEndsAt: endsAt.toISOString(),
          },
        },
        select: { id: true },
      });

      return tx.boost.create({
        data: {
          listingId,
          purchaserId: user.id,
          transactionId: transaction.id,
          packageId: boostPackage.id,
          placement,
          status: BoostStatus.SCHEDULED,
          startsAt,
          endsAt,
        },
        include: boostInclude,
      });
    });

    if (!boost.transaction) {
      return boost;
    }

    let paymentIntent: Awaited<
      ReturnType<PaymentsService['createBoostPaymentIntent']>
    >;
    try {
      paymentIntent = await this.paymentsService.createBoostPaymentIntent({
        transactionId: boost.transaction.id,
        boostId: boost.id,
        userId: user.id,
        listingId,
        listingTitle: listing.title,
        type: TransactionType.BOOST_PURCHASE,
        amount: new Prisma.Decimal(boost.transaction.amount),
        currency: boost.transaction.currency,
        metadata: {
          ...buildBoostPackageMetadata(boostPackage),
          requestedStartsAt: startsAt.toISOString(),
          requestedEndsAt: endsAt.toISOString(),
        },
      });
    } catch (error) {
      await this.prisma.transaction.update({
        where: { id: boost.transaction.id, status: 'PENDING' },
        data: {
          status: 'FAILED',
          boosts: {
            updateMany: {
              where: { status: 'SCHEDULED' },
              data: { status: 'CANCELLED' },
            },
          },
        },
      });
      throw error;
    }
    const paymentMetadata = {
      ...buildBoostPackageMetadata(boostPackage),
      requestedStartsAt: startsAt.toISOString(),
      requestedEndsAt: endsAt.toISOString(),
      checkoutUrl: paymentIntent.checkoutUrl,
      paymentProviderMetadata: (paymentIntent.metadata ??
        {}) as Prisma.InputJsonObject,
    } satisfies Prisma.InputJsonObject;

    const updatedBoost = await this.prisma.boost.update({
      where: { id: boost.id },
      data: {
        transaction: {
          update: {
            provider: paymentIntent.provider,
            providerRef: paymentIntent.providerRef,
            metadata: paymentMetadata,
          },
        },
      },
      include: boostInclude,
    });

    return {
      ...updatedBoost,
      payment: paymentIntent,
    };
  }

  async simulateFailure(userId: string, id: string) {
    const boost = await this.prisma.boost.findFirst({
      where: {
        id,
        purchaserId: userId,
        status: 'SCHEDULED',
        transaction: { provider: 'dev', status: 'PENDING' },
      },
      include: { transaction: true },
    });
    if (
      process.env.NODE_ENV === 'production' ||
      !boost?.transaction?.providerRef
    )
      throw new BadRequestException('Development checkout unavailable');
    return this.paymentsService.handleWebhook(
      'dev',
      { providerRef: boost.transaction.providerRef, status: 'failed' },
      {},
    );
  }

  async markPaymentSucceeded(
    user: ActingUser,
    boostId: string,
    completeBoostPaymentDto: CompleteBoostPaymentDto,
  ) {
    const boost = await this.paymentsService.completeBoostPaymentForActor(
      user,
      boostId,
      completeBoostPaymentDto,
    );

    return boost;
  }

  async listActiveForListing(listingId: string) {
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
      select: { id: true },
    });

    if (!listing) {
      throw new NotFoundException('Listing not found');
    }

    const now = new Date();

    return this.prisma.boost.findMany({
      where: {
        listingId,
        ...paidBoost,
        status: BoostStatus.ACTIVE,
        startsAt: { lte: now },
        endsAt: { gt: now },
      },
      orderBy: [{ placement: 'asc' }, { endsAt: 'asc' }],
      select: {
        id: true,
        listingId: true,
        placement: true,
        status: true,
        startsAt: true,
        endsAt: true,
        packageId: true,
      },
    });
  }

  async listMine(userId: string, query: QueryBoostsDto) {
    return this.prisma.boost.findMany({
      where: this.buildBoostWhere({ ...query, purchaserId: userId }),
      orderBy: { createdAt: 'desc' },
      include: boostInclude,
    });
  }

  async listForAdmin(query: QueryBoostsDto) {
    return this.prisma.boost.findMany({
      where: this.buildBoostWhere(query),
      orderBy: { createdAt: 'desc' },
      include: boostInclude,
    });
  }

  async listActiveBoostedListings(query: QueryBoostsDto) {
    const now = new Date();

    return this.prisma.boost.findMany({
      where: {
        ...this.buildBoostWhere(query),
        ...paidBoost,
        status: { in: activeBoostStatuses },
        startsAt: { lte: now },
        endsAt: { gt: now },
      },
      orderBy: [{ endsAt: 'asc' }, { createdAt: 'desc' }],
      include: boostInclude,
    });
  }

  expireEndedBoosts(id?: string) {
    return this.expiration!.expireEndedBoosts(new Date(), id);
  }

  async slotRules() {
    const rows = await this.prisma.marketplaceSetting.findMany({
      where: { key: { startsWith: slotKey } },
    });
    return {
      defaultSlots,
      limits: Object.fromEntries(
        rows.map((row) => [row.key.slice(slotKey.length), Number(row.value)]),
      ),
    };
  }
  async setSlots(categoryId: string, slots: number) {
    if (!(await this.prisma.category.findUnique({ where: { id: categoryId } })))
      throw new NotFoundException('Category not found');
    const key = slotKey + categoryId;
    await this.prisma.marketplaceSetting.upsert({
      where: { key },
      create: { key, value: slots },
      update: { value: slots },
    });
    return this.expireEndedBoosts();
  }

  listPackages(includeInactive = false) {
    return this.prisma.boostPackage.findMany({
      where: includeInactive ? undefined : { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { price: 'asc' }, { name: 'asc' }],
      include: boostPackageInclude,
    });
  }

  async listPackagesForListing(listingId: string) {
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
      select: listingSelect,
    });

    if (!listing || listing.status === ListingStatus.DELETED) {
      throw new NotFoundException('Listing not found');
    }

    return this.availablePackages(listing);
  }
  private async availablePackages(listing: BoostableListing) {
    const packages = await this.prisma.boostPackage.findMany({
      where: {
        isActive: true,
        ...buildPackageAvailabilityWhere(listing),
      },
      orderBy: [{ sortOrder: 'asc' }, { price: 'asc' }, { name: 'asc' }],
      include: boostPackageInclude,
    });
    const scope = (p: (typeof packages)[number]) =>
      p.categories.some((c) => c.categoryId === listing.categoryId)
        ? 2
        : p.categories.length
          ? 1
          : 0;
    return packages.filter(
      (p) =>
        !packages.some(
          (q) =>
            p.placement === q.placement &&
            p.durationDays === q.durationDays &&
            scope(q) > scope(p),
        ),
    );
  }

  async createPackage(dto: CreateBoostPackageDto) {
    const slug = slugify(dto.slug ?? dto.name);

    if (!slug) {
      throw new BadRequestException('Boost package slug is required');
    }

    return this.prisma.boostPackage.create({
      data: {
        slug,
        name: dto.name.trim(),
        description: dto.description,
        placement: dto.placement,
        price: new Prisma.Decimal(dto.price),
        currency: normalizeCurrency(dto.currency),
        durationDays: dto.durationDays,
        isActive: dto.isActive ?? true,
        sortOrder: dto.sortOrder ?? 0,
        categories: this.buildCategoryLinks(dto.categoryIds),
      },
      include: boostPackageInclude,
    });
  }

  async updatePackage(id: string, dto: UpdateBoostPackageDto) {
    const boostPackage = await this.prisma.boostPackage.findUnique({
      where: { id },
    });

    if (!boostPackage) {
      throw new NotFoundException('Boost package not found');
    }

    return this.prisma.boostPackage.update({
      where: { id },
      data: {
        slug: dto.slug ? slugify(dto.slug) : undefined,
        name: dto.name?.trim(),
        description: dto.description,
        placement: dto.placement,
        price:
          typeof dto.price === 'number'
            ? new Prisma.Decimal(dto.price)
            : undefined,
        currency: dto.currency ? normalizeCurrency(dto.currency) : undefined,
        durationDays: dto.durationDays,
        isActive: dto.isActive,
        sortOrder: dto.sortOrder,
        categories: dto.categoryIds
          ? {
              deleteMany: {},
              ...this.buildCategoryLinks(dto.categoryIds),
            }
          : undefined,
      },
      include: boostPackageInclude,
    });
  }

  async removePackage(id: string) {
    const boostPackage = await this.prisma.boostPackage.findUnique({
      where: { id },
    });

    if (!boostPackage) {
      throw new NotFoundException('Boost package not found');
    }

    return this.prisma.boostPackage.update({
      where: { id },
      data: { isActive: false },
      include: boostPackageInclude,
    });
  }

  private buildBoostWhere(query: QueryBoostsDto): Prisma.BoostWhereInput {
    return {
      ...(query.status ? { status: query.status } : {}),
      ...(query.placement ? { placement: query.placement } : {}),
      ...(query.listingId ? { listingId: query.listingId } : {}),
      ...(query.purchaserId ? { purchaserId: query.purchaserId } : {}),
    };
  }

  private async createWalletBoost(input: {
    requestId?: string;
    user: ActingUser;
    listingId: string;
    listingTitle: string;
    categoryId: string;
    boostPackage: ResolvedBoostPackage;
    startsAt: Date;
    endsAt: Date;
  }) {
    const { user, listingId, listingTitle, boostPackage, startsAt, endsAt } =
      input;
    const now = new Date();

    const providerRef = input.requestId
      ? `wallet:${user.id}:${input.requestId}`
      : `wallet:${user.id}:${now.getTime()}:${Math.random().toString(36).slice(2, 10)}`;
    const { boost, replay } = await this.prisma.$transaction(
      async (tx) => {
        await lockBoosts(tx);
        if (input.requestId) {
          const prior = await tx.boost.findFirst({
            where: {
              purchaserId: user.id,
              transaction: { provider: 'wallet', providerRef },
            },
            include: boostInclude,
          });
          if (prior) {
            if (
              prior.listingId !== listingId ||
              prior.packageId !== boostPackage.id ||
              prior.transaction?.status !== 'SUCCEEDED'
            ) {
              throw new BadRequestException(
                'This payment reference was already used. Check purchase history.',
              );
            }
            return { boost: prior, replay: true };
          }
        }
        await reserveListing(tx, listingId, startsAt, endsAt);
        const window = await paidWindow(
          tx,
          input.categoryId,
          boostPackage.placement,
          startsAt,
          endsAt,
          new Date(),
        );
        const wallet = await tx.walletAccount.upsert({
          where: { userId: user.id },
          update: {},
          create: {
            userId: user.id,
            currency: boostPackage.currency,
          },
        });

        if (wallet.currency !== boostPackage.currency) {
          throw new BadRequestException(
            'Wallet currency does not match boost package currency',
          );
        }

        if (new Prisma.Decimal(wallet.balance).lt(boostPackage.price)) {
          throw new BadRequestException('Insufficient wallet balance');
        }

        const nextBalance = new Prisma.Decimal(wallet.balance).minus(
          boostPackage.price,
        );

        const transaction = await tx.transaction.create({
          data: {
            userId: user.id,
            listingId,
            type: TransactionType.BOOST_PURCHASE,
            status: TransactionStatus.SUCCEEDED,
            amount: boostPackage.price,
            currency: boostPackage.currency,
            provider: 'wallet',
            providerRef,
            metadata: {
              ...buildBoostPackageMetadata(boostPackage),
              paidAt: now.toISOString(),
              walletPaidAt: now.toISOString(),
              requestedStartsAt: startsAt.toISOString(),
              requestedEndsAt: endsAt.toISOString(),
            },
          },
          select: { id: true },
        });

        const createdBoost = await tx.boost.create({
          data: {
            listingId,
            purchaserId: user.id,
            transactionId: transaction.id,
            packageId: boostPackage.id,
            placement: boostPackage.placement,
            ...window,
          },
          include: boostInclude,
        });

        await tx.walletAccount.update({
          where: { id: wallet.id, balance: wallet.balance },
          data: {
            balance: nextBalance,
          },
        });

        await tx.walletLedger.create({
          data: {
            walletId: wallet.id,
            transactionId: transaction.id,
            type: 'BOOST_PURCHASE',
            amount: boostPackage.price.mul(-1),
            currency: boostPackage.currency,
            balanceAfter: nextBalance,
            metadata: {
              boostId: createdBoost.id,
              listingId,
              ...buildBoostPackageMetadata(boostPackage),
            },
          },
        });

        if (window.status === 'ACTIVE')
          await syncBoosts(tx, [listingId], window.startsAt);

        return { boost: createdBoost, replay: false };
      },
      { maxWait: 3000, timeout: 18000 },
    );

    if (!replay && boost.transactionId) {
      try {
        await this.notifications?.notifyTransactionStatusChanged({
          userId: user.id,
          listingId,
          listingTitle,
          boostId: boost.id,
          transactionId: boost.transactionId,
          status: 'SUCCEEDED',
          type: 'BOOST_PURCHASE',
          amount: boostPackage.price,
          currency: boostPackage.currency,
          provider: 'wallet',
        });
      } catch {
        this.logger.warn(
          'Could not deliver wallet boost receipt for ' + boost.id,
        );
      }
    }
    // Search and notification delivery must not delay the committed receipt.
    if (!replay && boost.status === 'ACTIVE') {
      void indexBoosts(this.indexer, [listingId]);
      void this.notifications
        ?.notifyBoostActivated({
          userId: user.id,
          boostId: boost.id,
          listingId,
          listingTitle,
          transactionId: boost.transactionId,
          placement: boostPackage.placement,
          boostPackageId: boostPackage.id,
          boostPackageName: boostPackage.name,
          amount: boostPackage.price,
          currency: boostPackage.currency,
          provider: 'wallet',
          providerRef: boost.transaction?.providerRef,
          startsAt: boost.startsAt,
          endsAt: boost.endsAt,
          metadata: {
            paymentMethod: 'WALLET',
          },
        })
        .catch(() => {
          this.logger.warn(
            `Could not persist wallet boost activation notification for ${boost.id}`,
          );
        });
    }
    return {
      ...boost,
      payment: {
        provider: 'wallet',
        providerRef: boost.transaction?.providerRef ?? undefined,
      },
    };
  }

  private async seedDefaultPackages() {
    for (const boostPackage of defaultBoostPackages) {
      await this.prisma.boostPackage.upsert({
        where: { slug: boostPackage.slug },
        update: {},
        create: {
          ...boostPackage,
          isActive: true,
        },
      });
    }
  }

  private async resolveBoostPackage(
    listing: BoostableListing,
    createBoostDto: CreateBoostDto,
  ): Promise<ResolvedBoostPackage> {
    if (createBoostDto.packageId && createBoostDto.durationDays)
      throw new BadRequestException(
        'Boost package duration cannot be overridden',
      );
    const packages = await this.availablePackages(listing);
    const pkg = packages.find((p) =>
      createBoostDto.packageId
        ? p.id === createBoostDto.packageId
        : p.placement === (createBoostDto.placement ?? defaultBoostPlacement) &&
          (!createBoostDto.durationDays ||
            p.durationDays === createBoostDto.durationDays),
    );
    if (!pkg)
      throw new BadRequestException(
        'No active package matches this category and duration',
      );
    return {
      id: pkg.id,
      name: pkg.name,
      placement: pkg.placement,
      price: new Prisma.Decimal(pkg.price),
      currency: pkg.currency,
      durationDays: pkg.durationDays,
    };
  }

  private buildCategoryLinks(categoryIds: string[] | undefined) {
    const uniqueCategoryIds = [...new Set(categoryIds ?? [])];

    if (!uniqueCategoryIds.length) {
      return undefined;
    }

    return {
      create: uniqueCategoryIds.map((categoryId) => ({
        category: { connect: { id: categoryId } },
      })),
    };
  }

  private requireSellerProfilesService() {
    if (!this.sellerProfilesService) {
      throw new BadRequestException('Seller profiles are not configured');
    }

    return this.sellerProfilesService;
  }
}
