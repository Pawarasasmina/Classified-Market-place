import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  BoostPlacement,
  BoostStatus,
  ListingPaymentMode,
  ListingPriorityRuleTarget,
  ListingStatus,
  Prisma,
  SellerReviewStatus,
  TransactionStatus,
  TransactionType,
} from '@prisma/client';
import { MAX_LISTING_IMAGES } from '../media/media.constants';
import { ListingsService } from './listings.service';

function hasPriorityBranch(filters: unknown) {
  return Array.isArray(filters) && filters.some((filter) =>
    /"(paidPriorityEnabled|adminPriorityPinned|categoryId)"/.test(JSON.stringify(filter)),
  );
}

describe('ListingsService normal-user posting', () => {
  let service: ListingsService;
  let prisma: {
    category: {
      count: jest.Mock;
      findMany: jest.Mock;
      findUnique: jest.Mock;
    };
    listing: {
      count: jest.Mock;
      create: jest.Mock;
      findFirst: jest.Mock;
      findMany: jest.Mock;
      findUnique: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
      updateManyAndReturn: jest.Mock;
    };
    marketplaceSetting: {
      findUnique: jest.Mock;
      upsert: jest.Mock;
    };
    sellerRating: {
      groupBy: jest.Mock;
    };
    transaction: {
      create: jest.Mock;
      findFirst: jest.Mock;
      findMany: jest.Mock;
      updateMany: jest.Mock;
      update: jest.Mock;
    };
    walletAccount: {
      upsert: jest.Mock;
      update: jest.Mock;
    };
    walletLedger: {
      create: jest.Mock;
    };
    user: {
      findMany: jest.Mock;
      findUnique: jest.Mock;
      upsert: jest.Mock;
    };
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
  };
  let mediaService: {
    createListingImageAssetFromDataUrl: jest.Mock;
    getOwnedListingImageAsset: jest.Mock;
    attachImagesToListing: jest.Mock;
  };
  let notifications: {
    notifyListingStatusChanged: jest.Mock;
  };
  let paymentsService: {
    completeListingFeePaymentForActor: jest.Mock;
  };
  let sellerProfilesService: {
    assertApprovedSeller: jest.Mock;
    getSellerListingPolicy: jest.Mock;
  };

  const category = {
    id: 'category-1',
    slug: 'electronics',
    name: 'Electronics',
    isActive: true,
    listingExpiryDays: 30,
    schemaDefinition: null,
  };

  const listing = {
    id: 'listing-1',
    sellerId: 'user-1',
    categoryId: 'category-1',
    status: ListingStatus.PENDING,
    listingPaymentMode: ListingPaymentMode.FREE,
    attributes: null,
    category,
  };

  beforeEach(() => {
    prisma = {
      category: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'category-1',
            slug: 'electronics',
            parentId: null,
          },
        ]),
        findUnique: jest.fn().mockResolvedValue(category),
      },
      listing: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockImplementation(({ data }) => ({
          id: 'listing-1',
          ...data,
        })),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn(),
        findUnique: jest.fn().mockResolvedValue(listing),
        update: jest.fn().mockImplementation(({ data }) => ({
          ...listing,
          ...data,
        })),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateManyAndReturn: jest.fn().mockResolvedValue([]),
      },
      marketplaceSetting: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn(),
      },
      sellerRating: {
        groupBy: jest.fn().mockResolvedValue([]),
      },
      transaction: {
        create: jest.fn().mockImplementation(({ data }) => ({
          id: 'transaction-1',
          ...data,
        })),
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        update: jest.fn().mockImplementation(({ data }) => ({
          id: 'transaction-1',
          ...data,
        })),
      },
      walletAccount: {
        upsert: jest.fn().mockResolvedValue({
          id: 'wallet-1',
          userId: 'user-1',
          balance: new Prisma.Decimal(200),
          currency: 'AED',
        }),
        update: jest.fn().mockResolvedValue({
          id: 'wallet-1',
          userId: 'user-1',
          balance: new Prisma.Decimal(175),
          currency: 'AED',
        }),
      },
      walletLedger: {
        create: jest.fn().mockResolvedValue({ id: 'wallet-ledger-1' }),
      },
      user: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        upsert: jest.fn(),
      },
      $transaction: jest.fn((callback) => callback(prisma)),
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    mediaService = {
      createListingImageAssetFromDataUrl: jest
        .fn()
        .mockImplementation(
          (_userId: string, _dataUrl: string, index?: string) => ({
            id:
              index ??
              `asset-${mediaService.createListingImageAssetFromDataUrl.mock.calls.length}`,
            url: `http://127.0.0.1:3001/uploads/listing-images/${mediaService.createListingImageAssetFromDataUrl.mock.calls.length}.jpg`,
            uploadedById: 'user-1',
            type: 'IMAGE',
            mimeType: 'image/jpeg',
            byteSize: 100,
          }),
        ),
      getOwnedListingImageAsset: jest.fn(),
      attachImagesToListing: jest.fn(),
    };
    notifications = {
      notifyListingStatusChanged: jest.fn(),
    };
    paymentsService = {
      completeListingFeePaymentForActor: jest.fn(),
    };
    sellerProfilesService = {
      assertApprovedSeller: jest.fn().mockResolvedValue(undefined),
      getSellerListingPolicy: jest.fn().mockResolvedValue({
        monthlyFreeListingLimit: 3,
        paidListingFee: 25,
        currency: 'AED',
        activeListingLimit: null,
        pendingListingLimit: null,
      }),
    };

    service = new ListingsService(
      prisma as never,
      mediaService as never,
      notifications as never,
      paymentsService as never,
      sellerProfilesService as never,
    );
  });

  it('A04 treats a zero fee as free even with no free allowance', async () => {
    sellerProfilesService.getSellerListingPolicy.mockResolvedValue({ monthlyFreeListingLimit: 0, paidListingFee: 0, currency: 'AED', activeListingLimit: null, pendingListingLimit: null });
    const result = await service.create({ id: 'user-1', role: 'USER' }, { categorySlug: 'electronics', title: 'Zero fee', description: 'A zero fee listing', price: 100, location: 'Test' });
    expect(result.listingPaymentMode).toBe(ListingPaymentMode.FREE);
    expect(prisma.walletAccount.update).not.toHaveBeenCalled();
    expect(prisma.transaction.create).not.toHaveBeenCalled();
  });

  it('A04 enforces an explicit zero pending cap', async () => {
    sellerProfilesService.getSellerListingPolicy.mockResolvedValue({ monthlyFreeListingLimit: 3, paidListingFee: 25, currency: 'AED', activeListingLimit: null, pendingListingLimit: 0 });
    await expect(service.create({ id: 'user-1', role: 'USER' }, { categorySlug: 'electronics', title: 'Blocked', description: 'Pending cap is zero', price: 100, location: 'Test' })).rejects.toThrow('pending listing limit');
    expect(prisma.listing.create).not.toHaveBeenCalled();
  });

  it('A04 returns an idempotent submission even when its pending slot is now occupied', async () => {
    prisma.listing.findUnique.mockResolvedValue(listing);
    const result = await service.create({ id: 'user-1', role: 'USER' }, { categorySlug: 'electronics', clientDraftKey: 'same-request', title: 'Same', description: 'Same submission', price: 100, location: 'Test' });
    expect(result.id).toBe(listing.id);
    expect(sellerProfilesService.getSellerListingPolicy).not.toHaveBeenCalled();
    expect(prisma.listing.create).not.toHaveBeenCalled();
  });

  it('A03 blocks admin activation when the seller is suspended', async () => {
    prisma.listing.findUnique.mockResolvedValue(listing);
    sellerProfilesService.assertApprovedSeller.mockRejectedValue(new ForbiddenException('Seller suspended'));
    await expect(service.moderate({ id: 'admin' }, 'listing-1', { status: ListingStatus.ACTIVE })).rejects.toThrow('Seller suspended');
    expect(prisma.listing.update).not.toHaveBeenCalled();
  });

  it('A03 blocks listing edits that would resubmit a suspended seller', async () => {
    prisma.listing.findUnique.mockResolvedValue({ ...listing, images: [] });
    sellerProfilesService.assertApprovedSeller.mockRejectedValue(new ForbiddenException('Seller suspended'));
    await expect(service.update({ id: 'user-1', role: 'USER' }, 'listing-1', { title: 'Changed title' })).rejects.toThrow('Seller suspended');
    expect(prisma.listing.update).not.toHaveBeenCalled();
  });

  it('shares one expiry sweep and removes only the expired IDs from search', async () => {
    const deleteListing = jest.fn().mockResolvedValue(undefined);
    const listings = new ListingsService(
      prisma as never,
      mediaService as never,
      notifications as never,
      paymentsService as never,
      sellerProfilesService as never,
      { deleteListing } as never,
    );
    prisma.listing.updateManyAndReturn.mockResolvedValue([{ id: 'expired' }]);
    prisma.listing.findMany.mockResolvedValue([]);
    await Promise.all([listings.findAll({}), listings.findAll({})]);
    await listings.findAll({});
    expect(prisma.listing.updateManyAndReturn).toHaveBeenCalledTimes(1);
    expect(prisma.listing.updateManyAndReturn).toHaveBeenCalledWith({
      where: { status: ListingStatus.ACTIVE, expiresAt: { lte: expect.any(Date) } },
      data: { status: ListingStatus.EXPIRED },
      select: { id: true, sellerId: true, title: true, updatedAt: true },
    });
    expect(deleteListing).toHaveBeenCalledTimes(1);
    expect(deleteListing).toHaveBeenCalledWith('expired');
  });

  it('lets regular users create listings without a seller role and forces moderation', async () => {
    await service.create(
      { id: 'user-1', role: 'USER' },
      {
        categorySlug: 'electronics',
        title: 'Clean phone',
        description: 'Barely used phone with box',
        price: 350,
        location: 'Dubai Marina',
        status: ListingStatus.ACTIVE,
      },
    );

    expect(prisma.listing.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sellerId: 'user-1',
          status: ListingStatus.PENDING,
        }),
      }),
    );
    expect(prisma.listing.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          listingPaymentMode: ListingPaymentMode.FREE,
        }),
      }),
    );
  });

  it('records paid mode without a debit or fee request before approval', async () => {
    prisma.listing.count.mockResolvedValue(3);

    await service.create(
      { id: 'user-1', role: 'USER' },
      {
        categorySlug: 'electronics',
        title: 'Paid fallback phone',
        description: 'Phone after using all free listing quota',
        price: 350,
        location: 'Dubai Marina',
      },
    );

    expect(prisma.listing.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          listingPaymentMode: ListingPaymentMode.PAID,
          status: ListingStatus.PENDING,
        }),
      }),
    );
    expect(prisma.transaction.create).not.toHaveBeenCalled();
    expect(prisma.walletLedger.create).not.toHaveBeenCalled();
    expect(prisma.walletAccount.update).not.toHaveBeenCalled();
  });

  describe('monthly free listing quota', () => {
    beforeEach(() => {
      jest.useFakeTimers({ now: new Date('2026-05-20T12:00:00.000Z') });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('returns the seller-policy quota instead of legacy global settings', async () => {
      prisma.marketplaceSetting.findUnique.mockResolvedValue({
        key: 'seller_listing_quota',
        value: {
          freeListingAllowance: 5,
          listingFeeAmount: 35,
          listingFeeCurrency: 'AED',
        },
      });
      prisma.listing.count.mockResolvedValue(2);

      await expect(service.getMyListingQuota('user-1')).resolves.toMatchObject({
        freeListingAllowance: 3,
        freeListingUsed: 2,
        freeListingRemaining: 1,
        listingFeeAmount: '25.00',
        listingFeeCurrency: 'AED',
        paidListingFallbackEnabled: true,
      });
      expect(sellerProfilesService.getSellerListingPolicy).toHaveBeenCalledWith(
        'user-1',
        undefined,
      );
      expect(prisma.marketplaceSetting.findUnique).not.toHaveBeenCalled();
      expect(prisma.listing.count).toHaveBeenCalledWith({
        where: {
          sellerId: 'user-1',
          listingPaymentMode: ListingPaymentMode.FREE,
          OR: [
            { submittedAt: { gte: new Date('2026-05-01T00:00:00.000Z') } },
            { submittedAt: null, createdAt: { gte: new Date('2026-05-01T00:00:00.000Z') } },
          ],
          status: {
            notIn: [
              ListingStatus.DRAFT,
              ListingStatus.DELETED,
              ListingStatus.REMOVED,
              ListingStatus.REJECTED,
            ],
          },
        },
      });
    });

    it.each([
      ['2026-05-31T23:59:59.999Z', '2026-05-01T00:00:00.000Z'],
      ['2026-06-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z'],
      ['2027-01-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z'],
    ])(
      'counts quota from the UTC month boundary at %s',
      async (now, monthStart) => {
        jest.setSystemTime(new Date(now));

        await service.getMyListingQuota('user-1');

        expect(prisma.listing.count).toHaveBeenCalledTimes(3);
        expect(prisma.listing.count).toHaveBeenCalledWith({
          where: {
            sellerId: 'user-1',
            listingPaymentMode: ListingPaymentMode.FREE,
            OR: [
              { submittedAt: { gte: new Date(monthStart) } },
              { submittedAt: null, createdAt: { gte: new Date(monthStart) } },
            ],
            status: {
              notIn: [
                ListingStatus.DRAFT,
                ListingStatus.DELETED,
                ListingStatus.REMOVED,
                ListingStatus.REJECTED,
              ],
            },
          },
        });
      },
    );

    it('uses updated seller limits and fees without changing the global defaults', async () => {
      sellerProfilesService.getSellerListingPolicy.mockResolvedValue({
        monthlyFreeListingLimit: 10,
        paidListingFee: 35,
        currency: 'AED',
        activeListingLimit: null,
        pendingListingLimit: null,
      });
      prisma.listing.count.mockResolvedValue(4);

      await expect(service.getMyListingQuota('user-1')).resolves.toMatchObject({
        freeListingAllowance: 10,
        freeListingUsed: 4,
        freeListingRemaining: 6,
        listingFeeAmount: '35.00',
      });
    });
  });

  it('allows admins to create immediately active listings when needed', async () => {
    await service.create(
      { id: 'admin-1', role: 'ADMIN' },
      {
        categorySlug: 'electronics',
        title: 'Admin seeded item',
        description: 'Approved inventory listing',
        price: 100,
        location: 'Dubai',
      },
    );

    expect(prisma.listing.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sellerId: 'admin-1',
          status: ListingStatus.ACTIVE,
        }),
      }),
    );
  });

  it('stores submitted data URL images and normalizes the primary image', async () => {
    await service.create(
      { id: 'user-1', role: 'USER' },
      {
        categorySlug: 'electronics',
        title: 'Clean phone',
        description: 'Barely used phone with box',
        price: 350,
        location: 'Dubai Marina',
        images: [
          {
            url: 'data:image/jpeg;base64,first',
            altText: 'Front',
          },
          {
            url: 'data:image/jpeg;base64,second',
            altText: 'Back',
            isPrimary: true,
          },
        ],
      },
    );

    const createCall = prisma.listing.create.mock.calls[0][0];
    const imageCreates = createCall.data.images.create;

    expect(
      mediaService.createListingImageAssetFromDataUrl,
    ).toHaveBeenCalledTimes(2);
    expect(imageCreates).toMatchObject([
      {
        altText: 'Front',
        sortOrder: 0,
        isPrimary: false,
        mediaAsset: { connect: { id: 'asset-1' } },
      },
      {
        altText: 'Back',
        sortOrder: 1,
        isPrimary: true,
        mediaAsset: { connect: { id: 'asset-2' } },
      },
    ]);
    expect(mediaService.attachImagesToListing).toHaveBeenCalledWith(
      'listing-1',
      ['asset-1', 'asset-2'],
    );
  });

  it('connects owned media assets to listing images', async () => {
    mediaService.getOwnedListingImageAsset.mockResolvedValue({
      id: 'asset-owned',
      url: 'http://127.0.0.1:3001/uploads/listing-images/owned.jpg',
      uploadedById: 'user-1',
      listingId: null,
      type: 'IMAGE',
      mimeType: 'image/jpeg',
      byteSize: 100,
    });

    await service.create(
      { id: 'user-1', role: 'USER' },
      {
        categorySlug: 'electronics',
        title: 'Clean phone',
        description: 'Barely used phone with box',
        price: 350,
        location: 'Dubai Marina',
        images: [{ assetId: 'asset-owned', altText: 'Front' }],
      },
    );

    const createCall = prisma.listing.create.mock.calls[0][0];

    expect(mediaService.getOwnedListingImageAsset).toHaveBeenCalledWith(
      'user-1',
      'asset-owned',
    );
    expect(createCall.data.images.create).toMatchObject([
      {
        url: 'http://127.0.0.1:3001/uploads/listing-images/owned.jpg',
        altText: 'Front',
        sortOrder: 0,
        isPrimary: true,
        mediaAsset: { connect: { id: 'asset-owned' } },
      },
    ]);
    expect(mediaService.attachImagesToListing).toHaveBeenCalledWith(
      'listing-1',
      ['asset-owned'],
    );
  });

  it('resaves a draft in drag order without uploading its photos again', async () => {
    prisma.listing.findUnique.mockResolvedValue({
      id: 'listing-1',
      sellerId: 'user-1',
      status: ListingStatus.DRAFT,
      images: [],
    });
    mediaService.getOwnedListingImageAsset.mockImplementation(
      (_user: string, id: string) => ({ id, url: '/uploads/' + id }),
    );
    for (const order of [['first', 'second'], ['second', 'first']]) {
      await service.saveDraft(
        { id: 'user-1', role: 'USER' },
        {
          clientDraftKey: 'photo-draft',
          categorySlug: 'electronics',
          images: order.map((assetId) => ({ assetId })),
        },
      );
      expect(prisma.listing.update.mock.calls.at(-1)?.[0]).toMatchObject({
        data: {
          images: {
            deleteMany: {},
            create: order.map((id, index) => ({
              sortOrder: index,
              isPrimary: index === 0,
              mediaAsset: { connect: { id } },
            })),
          },
        },
      });
    }
    expect(mediaService.createListingImageAssetFromDataUrl).not.toHaveBeenCalled();
  });

  it('rejects duplicate photo assets before creating a listing', async () => {
    await expect(
      service.create(
        { id: 'user-1', role: 'USER' },
        {
          categorySlug: 'electronics',
          title: 'Clean phone',
          description: 'Barely used phone with box',
          price: 350,
          location: 'Dubai Marina',
          images: [{ assetId: 'same' }, { assetId: 'same' }],
        },
      ),
    ).rejects.toThrow('Each uploaded photo can only appear once');
    expect(prisma.listing.create).not.toHaveBeenCalled();
  });

  it('rejects attaching media assets not uploaded by the current user', async () => {
    mediaService.getOwnedListingImageAsset.mockRejectedValue(
      new ForbiddenException('You can only use images you uploaded'),
    );

    await expect(
      service.create(
        { id: 'user-1', role: 'USER' },
        {
          categorySlug: 'electronics',
          title: 'Clean phone',
          description: 'Barely used phone with box',
          price: 350,
          location: 'Dubai Marina',
          images: [{ assetId: 'asset-other-user' }],
        },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(prisma.listing.create).not.toHaveBeenCalled();
  });

  it('keeps exactly one primary image when multiple inputs are marked primary', async () => {
    await service.create(
      { id: 'user-1', role: 'USER' },
      {
        categorySlug: 'electronics',
        title: 'Clean phone',
        description: 'Barely used phone with box',
        price: 350,
        location: 'Dubai Marina',
        images: [
          {
            url: 'data:image/jpeg;base64,first',
            isPrimary: true,
          },
          {
            url: 'data:image/jpeg;base64,second',
            isPrimary: true,
          },
        ],
      },
    );

    const createCall = prisma.listing.create.mock.calls[0][0];
    const imageCreates = createCall.data.images.create;

    expect(imageCreates).toMatchObject([
      { isPrimary: true, sortOrder: 0 },
      { isPrimary: false, sortOrder: 1 },
    ]);
    expect(imageCreates.filter((image) => image.isPrimary)).toHaveLength(1);
  });

  it('rejects listings with too many images', async () => {
    await expect(
      service.create(
        { id: 'user-1', role: 'USER' },
        {
          categorySlug: 'electronics',
          title: 'Clean phone',
          description: 'Barely used phone with box',
          price: 350,
          location: 'Dubai Marina',
          images: Array.from(
            { length: MAX_LISTING_IMAGES + 1 },
            (_, index) => ({
              url: `data:image/jpeg;base64,${index}`,
            }),
          ),
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.listing.create).not.toHaveBeenCalled();
  });

  it('includes child categories when searching by a parent category', async () => {
    prisma.listing.findMany.mockResolvedValue([]);

    await service.findAll({ categorySlug: 'motors' });

    expect(prisma.listing.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          category: { slug: { in: ['motors'] } },
          status: ListingStatus.ACTIVE,
        }),
      }),
    );
  });

  it('includes priority score factors in admin listing results', async () => {
    const adminListing = {
      id: 'admin-ranked-listing',
      attributes: null,
      categoryId: 'electronics-category',
      category: { parentId: null },
      boosts: [{ placement: BoostPlacement.TOP_LISTING }],
      transactions: [{ id: 'listing-fee-transaction' }],
      seller: {
        sellerPriorityTier: 'NONE',
        emailVerified: false,
        phoneVerified: false,
        reputationScore: 20,
      },
    };
    prisma.listing.findMany.mockResolvedValue([adminListing]);

    await expect(service.findAll({ take: 1 }, true)).resolves.toMatchObject([
      {
        id: 'admin-ranked-listing',
        priorityRanking: {
          score: 1527,
          overrideApplied: false,
          factors: [
            { key: 'boosted_listing', label: 'Boosted listing', score: 1000 },
            { key: 'paid_listing', label: 'Paid listing', score: 500 },
            {
              key: 'seller_rating',
              label: 'Seller rating',
              score: 20,
              detail: '20 x 1',
            },
            { key: 'boost_placement', label: 'Boost placement', score: 7 },
          ],
        },
      },
    ]);
  });

  it('sorts actively boosted listings above normal search results', async () => {
    const now = Date.now();
    const boostedListing = {
      id: 'boosted-listing',
      attributes: null,
      boosts: [
        {
          placement: BoostPlacement.TOP_LISTING,
          status: BoostStatus.ACTIVE,
          startsAt: new Date(now - 60_000),
          endsAt: new Date(now + 60_000),
        },
      ],
      transactions: [],
    };
    const normalListing = {
      id: 'normal-listing',
      attributes: null,
      boosts: [],
      transactions: [],
    };
    prisma.listing.findMany.mockImplementation(
      (() => {
        let callCount = 0;

        return () => {
          callCount += 1;

          if (callCount === 1) {
            return Promise.resolve([boostedListing]);
          }

          if (callCount === 11) {
            return Promise.resolve([normalListing]);
          }

          return Promise.resolve([]);
        };
      })(),
    );

    await expect(service.findAll({ take: 2 })).resolves.toMatchObject([
      { id: 'boosted-listing' },
      { id: 'normal-listing' },
    ]);

    expect(prisma.listing.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({
          boosts: {
            some: expect.objectContaining({
              status: BoostStatus.ACTIVE,
              startsAt: expect.objectContaining({ lte: expect.any(Date) }),
              endsAt: expect.objectContaining({ gt: expect.any(Date) }),
            }),
          },
        }),
      }),
    );
  });

  it('honors price low to high before priority score', async () => {
    const boostedListing = {
      id: 'expensive-boosted-listing',
      price: 500,
      createdAt: new Date('2026-05-24T00:00:00Z'),
      attributes: null,
      boosts: [{ placement: BoostPlacement.TOP_LISTING }],
      transactions: [],
    };
    const cheaperListing = {
      id: 'cheaper-normal-listing',
      price: 50,
      createdAt: new Date('2026-05-23T00:00:00Z'),
      attributes: null,
      boosts: [],
      transactions: [],
    };

    prisma.listing.findMany.mockResolvedValue([boostedListing, cheaperListing]);

    await expect(
      service.findAll({ take: 2, sort: 'price_asc' }),
    ).resolves.toMatchObject([
      { id: 'cheaper-normal-listing' },
      { id: 'expensive-boosted-listing' },
    ]);
  });

  it('honors newest sort before priority score', async () => {
    const olderBoostedListing = {
      id: 'older-boosted-listing',
      createdAt: new Date('2026-05-20T00:00:00Z'),
      attributes: null,
      boosts: [{ placement: BoostPlacement.TOP_LISTING }],
      transactions: [],
    };
    const newerListing = {
      id: 'newer-normal-listing',
      createdAt: new Date('2026-05-24T00:00:00Z'),
      attributes: null,
      boosts: [],
      transactions: [],
    };

    prisma.listing.findMany.mockResolvedValue([
      olderBoostedListing,
      newerListing,
    ]);

    await expect(
      service.findAll({ take: 2, sort: 'newest' }),
    ).resolves.toMatchObject([
      { id: 'newer-normal-listing' },
      { id: 'older-boosted-listing' },
    ]);
  });

  it('applies all customer filters before recommending boosted over VIP listings', async () => {
    const filteredBoostedListing = {
      id: 'filtered-boosted-listing',
      price: 450,
      createdAt: new Date('2026-05-20T00:00:00Z'),
      attributes: null,
      boosts: [{ placement: BoostPlacement.TOP_LISTING }],
      transactions: [],
    };
    const filteredVipListing = {
      id: 'filtered-vip-listing',
      price: 450,
      createdAt: new Date('2026-05-24T00:00:00Z'),
      attributes: null,
      boosts: [],
      transactions: [],
      seller: {
        sellerPriorityTier: 'VIP',
        emailVerified: false,
        phoneVerified: false,
        reputationScore: 0,
      },
    };

    prisma.listing.findMany.mockResolvedValue([
      filteredVipListing,
      filteredBoostedListing,
    ]);

    await expect(
      service.findAll({
        search: 'phone',
        categorySlug: 'electronics',
        location: 'Colombo',
        minPrice: 100,
        maxPrice: 600,
        sort: 'recommended',
        take: 2,
      }),
    ).resolves.toMatchObject([
      { id: 'filtered-boosted-listing' },
      { id: 'filtered-vip-listing' },
    ]);

    const sharedFilteredWhere = {
      status: ListingStatus.ACTIVE,
      category: { slug: { in: ['electronics'] } },
      location: { contains: 'Colombo', mode: 'insensitive' },
      price: {
        gte: new Prisma.Decimal(100),
        lte: new Prisma.Decimal(600),
      },
      OR: [
        { title: { contains: 'phone', mode: 'insensitive' } },
        { description: { contains: 'phone', mode: 'insensitive' } },
        { location: { contains: 'phone', mode: 'insensitive' } },
      ],
    };

    expect(prisma.listing.findMany).toHaveBeenCalledTimes(1);
    const [request] = prisma.listing.findMany.mock.calls[0] as [unknown];
    expect(request).toMatchObject({
      where: sharedFilteredWhere,
      include: { boosts: { where: { status: BoostStatus.ACTIVE } } },
    });
    expect(request).toHaveProperty(
      'include.boosts.where.startsAt.lte',
      expect.any(Date),
    );
    expect(request).toHaveProperty(
      'include.boosts.where.endsAt.gt',
      expect.any(Date),
    );
  });

  it.each([
    ['newest', 'filtered-vip-listing'],
    ['price_asc', 'filtered-vip-listing'],
    ['price_desc', 'filtered-boosted-listing'],
  ] as const)(
    'honors filtered %s ordering before boosted and VIP priority',
    async (sort, expectedFirstId) => {
      const filteredBoostedListing = {
        id: 'filtered-boosted-listing',
        price: 900,
        createdAt: new Date('2026-05-20T00:00:00Z'),
        attributes: null,
        boosts: [{ placement: BoostPlacement.TOP_LISTING }],
        transactions: [],
      };
      const filteredVipListing = {
        id: 'filtered-vip-listing',
        price: 100,
        createdAt: new Date('2026-05-24T00:00:00Z'),
        attributes: null,
        boosts: [],
        transactions: [],
        seller: {
          sellerPriorityTier: 'VIP',
          emailVerified: false,
          phoneVerified: false,
          reputationScore: 0,
        },
      };

      prisma.listing.findMany.mockResolvedValue([
        filteredBoostedListing,
        filteredVipListing,
      ]);

      const results = await service.findAll({
        search: 'phone',
        categorySlug: 'electronics',
        location: 'Colombo',
        minPrice: 50,
        maxPrice: 1000,
        sort,
        take: 2,
      });

      expect(results).toHaveLength(2);
      expect(results[0]).toMatchObject({ id: expectedFirstId });
      expect(results[0]).not.toHaveProperty('transactions');
    },
  );

  it.each(['newest', 'price_asc', 'price_desc'] as const)(
    'uses priority to break filtered %s ties between boosted and VIP listings',
    async (sort) => {
      const createdAt = new Date('2026-05-24T00:00:00Z');
      const boostedListing = {
        id: 'tied-boosted-listing',
        price: 450,
        createdAt,
        attributes: null,
        boosts: [{ placement: BoostPlacement.TOP_LISTING }],
        transactions: [],
      };
      const vipListing = {
        id: 'tied-vip-listing',
        price: 450,
        createdAt,
        attributes: null,
        boosts: [],
        transactions: [],
        seller: {
          sellerPriorityTier: 'VIP',
          emailVerified: false,
          phoneVerified: false,
          reputationScore: 0,
        },
      };

      prisma.listing.findMany.mockResolvedValue([vipListing, boostedListing]);

      await expect(
        service.findAll({
          location: 'Colombo',
          minPrice: 100,
          maxPrice: 600,
          sort,
          take: 2,
        }),
      ).resolves.toMatchObject([
        { id: 'tied-boosted-listing' },
        { id: 'tied-vip-listing' },
      ]);
    },
  );

  it('filters radius and attributes before ranking a one-item page', async () => {
    const local = {
      latitude: 6.93,
      longitude: 79.85,
      createdAt: new Date('2026-05-24T00:00:00Z'),
      attributes: { brand: 'Dell' },
      boosts: [{ placement: BoostPlacement.TOP_LISTING }],
      transactions: [],
    };
    const candidates = [
      { ...local, id: 'far', latitude: 7.3 },
      { ...local, id: 'wrong-brand', attributes: { brand: 'Lenovo' } },
      { ...local, id: 'ordinary', boosts: [] },
      { ...local, id: 'promoted' },
    ];
    prisma.listing.findMany.mockImplementation(({ take }: { take: number }) =>
      Promise.resolve(candidates.slice(0, take)),
    );

    await expect(
      service.findAll({
        centerLatitude: local.latitude,
        centerLongitude: local.longitude,
        radiusKilometers: 5,
        attributeFilters: JSON.stringify({ brand: 'Dell' }),
        sort: 'recommended',
        take: 1,
      }),
    ).resolves.toMatchObject([{ id: 'promoted' }]);
  });

  it.each(['recommended', 'newest', 'price_asc', 'price_desc'] as const)(
    'resolves %s ties across batches after filtering and ignores expired pins',
    async (sort) => {
      const base = {
        price: 100,
        createdAt: new Date('2026-01-01'),
        attributes: { brand: 'Dell' },
        boosts: [],
        transactions: [],
      };
      const batchSize = sort === 'recommended' ? 150 : 32;
      prisma.listing.findMany
        .mockResolvedValueOnce(
          Array.from({ length: batchSize }, (_, index) => ({
            ...base,
            id: String(index).padStart(3, '0'),
          })),
        )
        .mockResolvedValueOnce([
          {
            ...base,
            id: 'a',
            adminPriorityPinned: true,
            attributes: { brand: 'HP' },
          },
          {
            ...base,
            id: 'b',
            adminPriorityPinned: true,
            adminPriorityExpiresAt: new Date(0),
          },
          { ...base, id: 'c', adminPriorityPinned: true },
        ]);

      const results = await service.findAll({
        sort,
        attributeFilters: JSON.stringify(base.attributes),
        take: 3,
      });
      expect(results.map((item) => item.id)).toEqual(['c', '000', '001']);
      expect(prisma.listing.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          cursor: { id: String(batchSize - 1).padStart(3, '0') },
          skip: 1,
        }),
      );
    },
  );

  it.each([1, 5, 250, 500])(
    'includes the exact %i km boundary but excludes missing and outside pins',
    async (radiusKilometers) => {
      const pin = {
        latitude: 0,
        longitude: (radiusKilometers * 180) / (Math.PI * 6371),
        boosts: [],
        transactions: [],
        createdAt: new Date(),
      };
      prisma.listing.findMany.mockResolvedValue([
        {
          ...pin,
          id: 'outside',
          longitude: pin.longitude + 0.000001,
          adminPriorityPinned: true,
        },
        { ...pin, id: 'missing', latitude: null },
        { ...pin, id: 'boundary' },
        { ...pin, id: 'center', longitude: 0 },
      ]);
      const results = await service.findAll({
        centerLatitude: 0,
        centerLongitude: 0,
        radiusKilometers,
      });
      expect(results.map((item) => item.id)).toEqual(['boundary', 'center']);
    },
  );

  it('keeps VIP priority without loading seller rating summaries for cards', async () => {
    const listing = {
      id: 'ordinary',
      sellerId: 'seller',
      createdAt: new Date(),
      boosts: [],
      transactions: [],
    };
    prisma.listing.findMany.mockResolvedValue([
      listing,
      {
        ...listing,
        id: 'vip',
        sellerId: 'priority-seller',
        seller: { sellerPriorityTier: 'VIP' },
      },
    ]);
    const results = await service.findAll({
      sort: 'recommended',
      includeSellerRatings: false,
      includeAnalytics: false,
    });
    expect(results.map((item) => item.id)).toEqual(['vip', 'ordinary']);
    expect(prisma.sellerRating.groupBy).not.toHaveBeenCalled();
    expect(prisma.listing.findMany).toHaveBeenCalledTimes(1);
  });

  it('rejects a radius without both coordinates', async () => {
    await expect(
      service.findAll({ radiusKilometers: 5, centerLatitude: 0 }),
    ).rejects.toThrow('A radius requires both center coordinates');
  });

  it('requires a valid active boost date range before a listing can affect ranking', async () => {
    const normalListing = {
      id: 'normal-listing',
      attributes: null,
      boosts: [],
      transactions: [],
    };
    prisma.listing.findMany.mockImplementation(() =>
      Promise.resolve(
        prisma.listing.findMany.mock.calls.length === 11 ? [normalListing] : [],
      ),
    );

    await expect(service.findAll({ take: 1 })).resolves.toMatchObject([
      { id: 'normal-listing' },
    ]);

    const boostedSearchCalls = prisma.listing.findMany.mock.calls.slice(0, 8);

    for (const [query] of boostedSearchCalls) {
      expect(query.where.boosts.some).toEqual(
        expect.objectContaining({
          status: BoostStatus.ACTIVE,
          startsAt: expect.objectContaining({ lte: expect.any(Date) }),
          endsAt: expect.objectContaining({ gt: expect.any(Date) }),
        }),
      );
    }
  });

  it('allows a package-specific boost rule to outrank an earlier boost placement', async () => {
    const prioritizedPrisma = prisma as typeof prisma & {
      listingPriorityRule: {
        findMany: jest.Mock;
      };
    };
    prioritizedPrisma.listingPriorityRule = {
      findMany: jest.fn().mockResolvedValue([
        {
          target: ListingPriorityRuleTarget.BOOST_PACKAGE,
          boostPackageId: 'standard-package',
          weight: 200,
        },
        {
          target: ListingPriorityRuleTarget.BOOST_PACKAGE,
          boostPackageId: 'platinum-package',
          weight: 1500,
        },
      ]),
    };
    service = new ListingsService(
      prioritizedPrisma as never,
      mediaService as never,
      notifications as never,
    );

    const standardListing = {
      id: 'standard-listing',
      attributes: null,
      boosts: [
        {
          packageId: 'standard-package',
          placement: BoostPlacement.HOMEPAGE_PROMOTION,
        },
      ],
      transactions: [],
    };
    const platinumListing = {
      id: 'platinum-listing',
      attributes: null,
      boosts: [
        {
          packageId: 'platinum-package',
          placement: BoostPlacement.HIGHLIGHTED_LISTING,
        },
      ],
      transactions: [],
    };

    prisma.listing.findMany.mockImplementation(
      ({
        where,
      }: {
        where: { boosts?: { some?: { placement?: BoostPlacement } } };
      }) => {
        const placement = where.boosts?.some?.placement;

        if (placement === BoostPlacement.HOMEPAGE_PROMOTION) {
          return Promise.resolve([standardListing]);
        }

        if (placement === BoostPlacement.HIGHLIGHTED_LISTING) {
          return Promise.resolve([platinumListing]);
        }

        return Promise.resolve([]);
      },
    );

    await expect(service.findAll({ take: 1 })).resolves.toMatchObject([
      { id: 'platinum-listing' },
    ]);
  });

  it('combines active boost and package-specific ranking scores', async () => {
    const prioritizedPrisma = prisma as typeof prisma & {
      listingPriorityRule: {
        findMany: jest.Mock;
      };
    };
    prioritizedPrisma.listingPriorityRule = {
      findMany: jest.fn().mockResolvedValue([
        {
          target: ListingPriorityRuleTarget.BOOSTED_LISTING,
          weight: 1000,
        },
        {
          target: ListingPriorityRuleTarget.BOOST_PACKAGE,
          boostPackageId: 'premium-package',
          weight: 300,
        },
      ]),
    };
    service = new ListingsService(
      prioritizedPrisma as never,
      mediaService as never,
      notifications as never,
    );
    prisma.listing.findMany.mockResolvedValue([
      {
        id: 'premium-listing',
        attributes: null,
        boosts: [
          {
            packageId: 'premium-package',
            placement: BoostPlacement.TOP_LISTING,
          },
        ],
        transactions: [],
      },
    ]);

    await expect(service.findAll({ take: 1 }, true)).resolves.toMatchObject([
      {
        id: 'premium-listing',
        priorityRanking: {
          score: 1307,
          factors: [
            { key: 'boosted_listing', score: 1000 },
            { key: 'boost_package', score: 300 },
            { key: 'boost_placement', score: 7 },
          ],
        },
      },
    ]);
  });

  it('ranks a listing with persisted paid priority above unpaid results', async () => {
    const prioritizedPrisma = prisma as typeof prisma & {
      listingPriorityRule: {
        findMany: jest.Mock;
      };
    };
    prioritizedPrisma.listingPriorityRule = {
      findMany: jest.fn().mockResolvedValue([
        {
          target: ListingPriorityRuleTarget.PAID_LISTING,
          boostPackageId: null,
          weight: 500,
        },
      ]),
    };
    service = new ListingsService(
      prioritizedPrisma as never,
      mediaService as never,
      notifications as never,
    );

    const paidListing = {
      id: 'paid-listing',
      attributes: null,
      boosts: [],
      paidPriorityEnabled: true,
      transactions: [],
    };
    const unpaidListing = {
      id: 'unpaid-listing',
      attributes: null,
      boosts: [],
      transactions: [],
    };

    prisma.listing.findMany.mockImplementation(
      ({
        where,
        orderBy,
      }: {
        where: {
          boosts?: { some?: { placement?: BoostPlacement } };
          AND?: unknown;
        };
        orderBy?: unknown;
      }) => {
        if (JSON.stringify(where.AND ?? []).includes('paidPriorityEnabled')) {
          return Promise.resolve([paidListing]);
        }

        if (Array.isArray(orderBy)) {
          return Promise.resolve([]);
        }

        if (!where.boosts && !hasPriorityBranch(where.AND)) {
          return Promise.resolve([unpaidListing]);
        }

        return Promise.resolve([]);
      },
    );

    const results = await service.findAll({ take: 1 });

    expect(results).toMatchObject([{ id: 'paid-listing' }]);
    expect(results[0]).not.toHaveProperty('transactions');
  });

  it('orders VIP sellers above verified and authorized sellers', async () => {
    const prioritizedPrisma = prisma as typeof prisma & {
      listingPriorityRule: {
        findMany: jest.Mock;
      };
    };
    prioritizedPrisma.listingPriorityRule = {
      findMany: jest.fn().mockResolvedValue([
        {
          target: ListingPriorityRuleTarget.AUTHORIZED_SELLER,
          weight: 100,
        },
        {
          target: ListingPriorityRuleTarget.VERIFIED_SELLER,
          weight: 200,
        },
        {
          target: ListingPriorityRuleTarget.VIP_SELLER,
          weight: 300,
        },
      ]),
    };
    service = new ListingsService(
      prioritizedPrisma as never,
      mediaService as never,
      notifications as never,
    );

    const authorizedListing = {
      id: 'authorized-listing',
      attributes: null,
      boosts: [],
      transactions: [],
      seller: {
        sellerPriorityTier: 'AUTHORIZED',
        emailVerified: false,
        phoneVerified: false,
        reputationScore: 0,
      },
    };
    const verifiedListing = {
      id: 'verified-listing',
      attributes: null,
      boosts: [],
      transactions: [],
      seller: {
        sellerPriorityTier: 'VERIFIED',
        emailVerified: false,
        phoneVerified: false,
        reputationScore: 0,
      },
    };
    const vipListing = {
      id: 'vip-listing',
      attributes: null,
      boosts: [],
      transactions: [],
      seller: {
        sellerPriorityTier: 'VIP',
        emailVerified: false,
        phoneVerified: false,
        reputationScore: 0,
      },
    };

    prisma.listing.findMany.mockImplementation(
      ({
        where,
        orderBy,
      }: {
        where: { boosts?: unknown; transactions?: unknown; AND?: unknown };
        orderBy?: unknown;
      }) => {
        if (where.boosts || where.transactions || hasPriorityBranch(where.AND)) {
          return Promise.resolve([]);
        }

        if (Array.isArray(orderBy)) {
          return Promise.resolve([
            authorizedListing,
            verifiedListing,
            vipListing,
          ]);
        }

        return Promise.resolve([]);
      },
    );

    await expect(service.findAll({ take: 3 })).resolves.toMatchObject([
      { id: 'vip-listing' },
      { id: 'verified-listing' },
      { id: 'authorized-listing' },
    ]);
  });

  it('ignores disabled rules by loading only active priority rules', async () => {
    const prioritizedPrisma = prisma as typeof prisma & {
      listingPriorityRule: {
        findMany: jest.Mock;
      };
    };
    prioritizedPrisma.listingPriorityRule = {
      findMany: jest.fn().mockResolvedValue([
        {
          target: ListingPriorityRuleTarget.VERIFIED_SELLER,
          weight: 200,
        },
      ]),
    };
    service = new ListingsService(
      prioritizedPrisma as never,
      mediaService as never,
      notifications as never,
    );

    const vipListing = {
      id: 'vip-listing',
      attributes: null,
      boosts: [],
      transactions: [],
      seller: {
        sellerPriorityTier: 'VIP',
        emailVerified: false,
        phoneVerified: false,
        reputationScore: 0,
      },
    };
    const verifiedListing = {
      id: 'verified-listing',
      attributes: null,
      boosts: [],
      transactions: [],
      seller: {
        sellerPriorityTier: 'VERIFIED',
        emailVerified: false,
        phoneVerified: false,
        reputationScore: 0,
      },
    };

    prisma.listing.findMany.mockImplementation(
      ({
        where,
        orderBy,
      }: {
        where: { boosts?: unknown; transactions?: unknown; AND?: unknown };
        orderBy?: unknown;
      }) => {
        if (where.boosts || where.transactions || hasPriorityBranch(where.AND)) {
          return Promise.resolve([]);
        }

        if (Array.isArray(orderBy)) {
          return Promise.resolve([vipListing, verifiedListing]);
        }

        return Promise.resolve([]);
      },
    );

    await expect(service.findAll({ take: 2 })).resolves.toMatchObject([
      { id: 'verified-listing' },
      { id: 'vip-listing' },
    ]);
    expect(prioritizedPrisma.listingPriorityRule.findMany).toHaveBeenCalledWith(
      {
        where: { isActive: true },
        orderBy: [{ sortOrder: 'asc' }],
      },
    );
  });

  it('ranks listings from higher-reputation sellers above lower-rated sellers', async () => {
    const highlyRatedListing = {
      id: 'highly-rated-listing',
      attributes: null,
      boosts: [],
      transactions: [],
      seller: {
        sellerPriorityTier: 'NONE',
        emailVerified: false,
        phoneVerified: false,
        reputationScore: 95,
      },
    };
    const lowRatedListing = {
      id: 'low-rated-listing',
      attributes: null,
      boosts: [],
      transactions: [],
      seller: {
        sellerPriorityTier: 'NONE',
        emailVerified: false,
        phoneVerified: false,
        reputationScore: 5,
      },
    };

    prisma.listing.findMany.mockImplementation(
      ({
        where,
        orderBy,
      }: {
        where: { boosts?: unknown; transactions?: unknown; AND?: unknown };
        orderBy?: unknown;
      }) => {
        if (where.boosts || where.transactions) {
          return Promise.resolve([]);
        }

        if (hasPriorityBranch(where.AND)) {
          return Promise.resolve([]);
        }

        if (Array.isArray(orderBy)) {
          return Promise.resolve([highlyRatedListing]);
        }

        return Promise.resolve([lowRatedListing]);
      },
    );

    await expect(service.findAll({ take: 1 })).resolves.toMatchObject([
      { id: 'highly-rated-listing' },
    ]);
  });

  it('applies a configured seller rating multiplier rule', async () => {
    const prioritizedPrisma = prisma as typeof prisma & {
      listingPriorityRule: {
        findMany: jest.Mock;
      };
    };
    prioritizedPrisma.listingPriorityRule = {
      findMany: jest.fn().mockResolvedValue([
        {
          target: ListingPriorityRuleTarget.PAID_LISTING,
          weight: 500,
        },
        {
          target: ListingPriorityRuleTarget.SELLER_RATING,
          weight: 10,
        },
      ]),
    };
    service = new ListingsService(
      prioritizedPrisma as never,
      mediaService as never,
      notifications as never,
    );

    const paidListing = {
      id: 'paid-listing',
      attributes: null,
      boosts: [],
      transactions: [{ id: 'listing-fee-transaction' }],
      seller: { reputationScore: 0 },
    };
    const ratedListing = {
      id: 'rated-listing',
      attributes: null,
      boosts: [],
      transactions: [],
      seller: { reputationScore: 60 },
    };

    prisma.listing.findMany.mockImplementation(
      ({
        where,
        orderBy,
      }: {
        where: { boosts?: unknown; transactions?: unknown; AND?: unknown };
        orderBy?: unknown;
      }) => {
        if (where.boosts) {
          return Promise.resolve([]);
        }

        if (where.transactions) {
          return Promise.resolve([paidListing]);
        }

        if (hasPriorityBranch(where.AND)) {
          return Promise.resolve([]);
        }

        if (Array.isArray(orderBy)) {
          return Promise.resolve([ratedListing]);
        }

        return Promise.resolve([]);
      },
    );

    await expect(service.findAll({ take: 1 })).resolves.toMatchObject([
      { id: 'rated-listing' },
    ]);
  });

  it('uses an active manual admin score instead of automated ranking', async () => {
    const now = Date.now();
    const boostedListing = {
      id: 'boosted-listing',
      attributes: null,
      boosts: [{ placement: BoostPlacement.TOP_LISTING }],
      transactions: [],
    };
    const manuallyPrioritizedListing = {
      id: 'manually-prioritized-listing',
      attributes: null,
      adminPriorityPinned: false,
      adminPriorityScore: 5000,
      adminPriorityStartsAt: new Date(now - 60_000),
      adminPriorityExpiresAt: new Date(now + 60_000),
      boosts: [],
      transactions: [],
    };

    prisma.listing.findMany.mockImplementation(
      ({
        where,
        orderBy,
      }: {
        where: {
          boosts?: { some?: { placement?: BoostPlacement } };
          transactions?: unknown;
          AND?: unknown;
        };
        orderBy?: unknown;
      }) => {
        if (where.boosts?.some?.placement === BoostPlacement.TOP_LISTING) {
          return Promise.resolve([boostedListing]);
        }

        if (JSON.stringify(where.AND ?? []).includes('paidPriorityEnabled')) {
          return Promise.resolve([]);
        }

        if (where.transactions) {
          return Promise.resolve([]);
        }

        if (hasPriorityBranch(where.AND)) {
          return Promise.resolve([manuallyPrioritizedListing]);
        }

        if (Array.isArray(orderBy)) {
          return Promise.resolve([]);
        }

        return Promise.resolve([]);
      },
    );

    await expect(service.findAll({ take: 1 })).resolves.toMatchObject([
      { id: 'manually-prioritized-listing' },
    ]);
  });

  it('does not apply a scheduled manual admin score before its start date', async () => {
    prisma.listing.findMany.mockResolvedValue([
      {
        id: 'scheduled-priority-listing',
        attributes: null,
        adminPriorityPromoted: true,
        adminPriorityPinned: false,
        adminPriorityScore: 5000,
        adminPriorityStartsAt: new Date(Date.now() + 60_000),
        adminPriorityExpiresAt: new Date(Date.now() + 120_000),
        boosts: [],
        transactions: [],
      },
    ]);

    await expect(service.findAll({ take: 1 }, true)).resolves.toMatchObject([
      {
        id: 'scheduled-priority-listing',
        priorityRanking: {
          score: 0,
          overrideApplied: false,
        },
      },
    ]);
  });

  it('uses the manual admin priority rule for promoted listings', async () => {
    const prioritizedPrisma = prisma as typeof prisma & {
      listingPriorityRule: {
        findMany: jest.Mock;
      };
    };
    prioritizedPrisma.listingPriorityRule = {
      findMany: jest.fn().mockResolvedValue([
        {
          target: ListingPriorityRuleTarget.MANUAL_ADMIN_PRIORITY,
          weight: 2200,
        },
        {
          target: ListingPriorityRuleTarget.BOOSTED_LISTING,
          weight: 1000,
        },
      ]),
    };
    service = new ListingsService(
      prioritizedPrisma as never,
      mediaService as never,
      notifications as never,
    );

    const boostedListing = {
      id: 'boosted-listing',
      attributes: null,
      boosts: [{ placement: BoostPlacement.TOP_LISTING }],
      transactions: [],
    };
    const promotedListing = {
      id: 'promoted-listing',
      attributes: null,
      adminPriorityPromoted: true,
      adminPriorityPinned: false,
      adminPriorityScore: null,
      adminPriorityStartsAt: new Date(Date.now() - 60_000),
      adminPriorityExpiresAt: new Date(Date.now() + 60_000),
      boosts: [],
      transactions: [],
    };

    prisma.listing.findMany.mockImplementation(
      ({
        where,
        orderBy,
      }: {
        where: {
          boosts?: { some?: { placement?: BoostPlacement } };
          transactions?: unknown;
          AND?: unknown;
        };
        orderBy?: unknown;
      }) => {
        if (where.boosts?.some?.placement === BoostPlacement.TOP_LISTING) {
          return Promise.resolve([boostedListing]);
        }

        if (JSON.stringify(where.AND ?? []).includes('paidPriorityEnabled')) {
          return Promise.resolve([]);
        }

        if (where.transactions) {
          return Promise.resolve([]);
        }

        if (hasPriorityBranch(where.AND)) {
          return Promise.resolve([promotedListing]);
        }

        if (Array.isArray(orderBy)) {
          return Promise.resolve([]);
        }

        return Promise.resolve([]);
      },
    );

    await expect(service.findAll({ take: 1 })).resolves.toMatchObject([
      { id: 'promoted-listing' },
    ]);
  });

  it('ranks child-category listings using a parent category priority rule', async () => {
    const prioritizedPrisma = prisma as typeof prisma & {
      listingPriorityRule: {
        findMany: jest.Mock;
      };
    };
    prioritizedPrisma.listingPriorityRule = {
      findMany: jest.fn().mockResolvedValue([
        {
          target: ListingPriorityRuleTarget.CATEGORY_PRIORITY,
          categoryId: 'property-category',
          weight: 750,
        },
      ]),
    };
    service = new ListingsService(
      prioritizedPrisma as never,
      mediaService as never,
      notifications as never,
    );

    const propertyListing = {
      id: 'apartment-listing',
      categoryId: 'apartments-category',
      category: { parentId: 'property-category' },
      attributes: null,
      boosts: [],
      transactions: [],
    };
    const generalListing = {
      id: 'general-listing',
      categoryId: 'electronics-category',
      category: { parentId: null },
      attributes: null,
      boosts: [],
      transactions: [],
    };

    prisma.listing.findMany.mockImplementation(
      ({
        where,
        orderBy,
      }: {
        where: { boosts?: unknown; transactions?: unknown; AND?: unknown };
        orderBy?: unknown;
      }) => {
        if (where.boosts || where.transactions) {
          return Promise.resolve([]);
        }

        if (JSON.stringify(where.AND ?? []).includes('paidPriorityEnabled')) {
          return Promise.resolve([]);
        }

        if (JSON.stringify(where.AND ?? []).includes('adminPriorityPinned')) {
          return Promise.resolve([]);
        }

        if (hasPriorityBranch(where.AND)) {
          return Promise.resolve([propertyListing]);
        }

        if (Array.isArray(orderBy)) {
          return Promise.resolve([]);
        }

        return Promise.resolve([generalListing]);
      },
    );

    await expect(service.findAll({ take: 1 })).resolves.toMatchObject([
      { id: 'apartment-listing' },
    ]);
  });

  it('can rank listings by a specific active boost placement', async () => {
    prisma.listing.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    await service.findAll({ boostPlacement: BoostPlacement.CATEGORY_PRIORITY });

    expect(prisma.listing.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({
          boosts: {
            some: expect.objectContaining({
              placement: BoostPlacement.CATEGORY_PRIORITY,
            }),
          },
        }),
      }),
    );
  });

  it('does not expose pending listings through public lookup', async () => {
    await expect(service.findOne('listing-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('includes seller average rating details in listing responses', async () => {
    prisma.listing.findUnique.mockResolvedValue({
      ...listing,
      status: ListingStatus.ACTIVE,
      seller: {
        id: 'user-1',
        displayName: 'Seller One',
        reputationScore: 93,
      },
    });
    prisma.sellerRating.groupBy.mockResolvedValueOnce([{ sellerId: 'user-1', _avg: { stars: 4.666 }, _count: { _all: 3, review: 2 } }]);

    await expect(service.findOne('listing-1')).resolves.toMatchObject({
      seller: {
        averageRating: 4.7,
        ratingCount: 3,
        reviewCount: 2,
      },
    });
    expect(prisma.sellerRating.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.sellerRating.groupBy).toHaveBeenCalledWith({ by: ['sellerId'], where: { sellerId: { in: ['user-1'] }, reviewStatus: SellerReviewStatus.APPROVED }, _avg: { stars: true }, _count: { _all: true, review: true } });
  });

  it('lets the owner retrieve their pending listing for editing', async () => {
    await expect(
      service.findOneForUser({ id: 'user-1', role: 'USER' }, 'listing-1'),
    ).resolves.toMatchObject({
      id: 'listing-1',
      status: ListingStatus.PENDING,
    });
  });

  it('blocks other regular users from viewing a private listing edit record', async () => {
    await expect(
      service.findOneForUser({ id: 'user-2', role: 'USER' }, 'listing-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('returns regular-user edits to moderation and ignores submitted status', async () => {
    prisma.listing.findUnique.mockResolvedValue({
      ...listing,
      status: ListingStatus.ACTIVE,
    });

    await service.update({ id: 'user-1', role: 'USER' }, 'listing-1', {
      title: 'Updated title',
      status: ListingStatus.ACTIVE,
    });

    expect(prisma.listing.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          title: 'Updated title',
          status: ListingStatus.PENDING,
        }),
      }),
    );
  });

  it('keeps existing listing images during update without re-uploading them', async () => {
    prisma.listing.findUnique.mockResolvedValue({
      ...listing,
      status: ListingStatus.ACTIVE,
      images: [
        {
          url: 'http://127.0.0.1:3001/uploads/listing-images/existing.jpg',
          mediaAssetId: 'asset-existing',
        },
      ],
    });

    await service.update({ id: 'user-1', role: 'USER' }, 'listing-1', {
      images: [
        {
          url: 'http://127.0.0.1:3001/uploads/listing-images/existing.jpg',
        },
      ],
    });

    const updateCall = prisma.listing.update.mock.calls[0][0];

    expect(
      mediaService.createListingImageAssetFromDataUrl,
    ).not.toHaveBeenCalled();
    expect(updateCall.data.images.create).toMatchObject([
      {
        url: 'http://127.0.0.1:3001/uploads/listing-images/existing.jpg',
        sortOrder: 0,
        isPrimary: true,
        mediaAsset: { connect: { id: 'asset-existing' } },
      },
    ]);
  });

  it('preserves existing listing images when update omits images', async () => {
    prisma.listing.findUnique.mockResolvedValue({
      ...listing,
      status: ListingStatus.ACTIVE,
      images: [
        {
          url: 'http://127.0.0.1:3001/uploads/listing-images/existing.jpg',
          mediaAssetId: 'asset-existing',
        },
      ],
    });

    await service.update({ id: 'user-1', role: 'USER' }, 'listing-1', {
      title: 'Updated title',
    });

    const updateCall = prisma.listing.update.mock.calls[0][0];

    expect(updateCall.data.images).toBeUndefined();
    expect(mediaService.attachImagesToListing).not.toHaveBeenCalled();
  });

  it('notifies the seller when admin moderation changes listing status', async () => {
    prisma.listing.findUnique.mockResolvedValue({
      ...listing,
      title: 'Clean phone',
      status: ListingStatus.PENDING,
      sellerId: 'seller-1',
    });
    prisma.listing.update.mockResolvedValue({
      ...listing,
      id: 'listing-1',
      title: 'Clean phone',
      status: ListingStatus.ACTIVE,
      sellerId: 'seller-1',
    });

    await service.moderate({ id: 'admin-1' }, 'listing-1', {
      status: ListingStatus.ACTIVE,
    });

    expect(notifications.notifyListingStatusChanged).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'seller-1',
      actorId: 'admin-1',
      listingId: 'listing-1',
      listingTitle: 'Clean phone',
      status: ListingStatus.ACTIVE,
    }));
  });

  it('publishes a free approval once without requesting payment', async () => {
    const active = { ...listing, status: ListingStatus.ACTIVE };
    prisma.listing.findUnique
      .mockResolvedValueOnce(listing)
      .mockResolvedValue(active);
    for (let i = 0; i < 2; i++) {
      await service.moderate({ id: 'admin' }, listing.id, {
        status: ListingStatus.ACTIVE,
      });
    }
    expect(prisma.listing.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.listing.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: ListingStatus.PENDING }),
        data: expect.objectContaining({
          status: ListingStatus.ACTIVE,
          publishedAt: expect.any(Date),
          expiresAt: expect.any(Date),
        }),
      }),
    );
    expect(prisma.transaction.create).not.toHaveBeenCalled();
    expect(notifications.notifyListingStatusChanged).toHaveBeenCalledTimes(1);
  });

  it('does not repeat side effects when another reviewer publishes first', async () => {
    prisma.listing.findUnique.mockResolvedValueOnce(listing).mockResolvedValue({
      ...listing,
      status: ListingStatus.ACTIVE,
    });
    prisma.listing.updateMany.mockResolvedValueOnce({ count: 0 });
    await service.moderate({ id: 'admin' }, listing.id, {
      status: ListingStatus.ACTIVE,
    });
    expect(notifications.notifyListingStatusChanged).not.toHaveBeenCalled();
    expect(prisma.transaction.create).not.toHaveBeenCalled();
  });

  it.each([
    ListingStatus.DRAFT,
    ListingStatus.SOLD,
    ListingStatus.EXPIRED,
    ListingStatus.REMOVED,
  ])('prevents direct publication from %s', async (status) => {
    prisma.listing.findUnique.mockResolvedValue({ ...listing, status });
    await expect(
      service.moderate({ id: 'admin' }, listing.id, {
        status: ListingStatus.ACTIVE,
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.listing.updateMany).not.toHaveBeenCalled();
  });

  it('creates one private fee request on repeated paid approval', async () => {
    const paid = { ...listing, listingPaymentMode: ListingPaymentMode.PAID };
    const unpaid = { ...paid, status: ListingStatus.APPROVED_UNPAID };
    prisma.listing.findUnique
      .mockResolvedValueOnce(paid)
      .mockResolvedValue(unpaid);
    for (let i = 0; i < 2; i++) {
      await expect(
        service.moderate({ id: 'admin' }, listing.id, {
          status: ListingStatus.ACTIVE,
        }),
      ).resolves.toMatchObject({ status: ListingStatus.APPROVED_UNPAID });
    }
    expect(prisma.listing.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: ListingStatus.APPROVED_UNPAID,
          publishedAt: null,
          expiresAt: null,
        }),
      }),
    );
    expect(prisma.transaction.create).toHaveBeenCalledTimes(1);
    expect(prisma.transaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: TransactionType.LISTING_FEE,
          status: TransactionStatus.PENDING,
          currency: 'AED',
          amount: new Prisma.Decimal(25),
        }),
      }),
    );
    expect(prisma.walletLedger.create).not.toHaveBeenCalled();
    await expect(service.findOne(listing.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it.each([ListingStatus.PENDING, ListingStatus.APPROVED_UNPAID])(
    'recognizes existing approved fees in %s without creating another charge',
    async (status) => {
      prisma.listing.findUnique.mockResolvedValue({
        ...listing,
        status,
        approvedAt: new Date(),
        listingPaymentMode: ListingPaymentMode.PAID,
      });
      prisma.transaction.findFirst.mockResolvedValue({
        id: 'fee',
        userId: listing.sellerId,
        status: TransactionStatus.PENDING,
        amount: new Prisma.Decimal(25),
        currency: 'AED',
        metadata:
          status === ListingStatus.PENDING
            ? { billingVersion: 'approval-v1' }
            : { reason: 'listing_approved' },
      });
      const result = await service.moderate({ id: 'admin' }, listing.id, {
        status: ListingStatus.ACTIVE,
      });
      expect(result.feeDecision).toMatchObject({
        requiresCheckout: true,
        transactionId: 'fee',
        availableMethods: ['WALLET'],
      });
      expect(prisma.transaction.create).not.toHaveBeenCalled();
      expect(prisma.listing.updateMany).not.toHaveBeenCalled();
    },
  );

  it('cancels an unpaid approval on rejection without a debit', async () => {
    prisma.listing.findUnique.mockResolvedValueOnce({
      ...listing,
      status: ListingStatus.APPROVED_UNPAID,
    });
    await service.moderate({ id: 'admin' }, listing.id, {
      status: ListingStatus.REJECTED,
      reason: 'Wrong category',
    });
    expect(prisma.transaction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: TransactionStatus.CANCELLED },
      }),
    );
    expect(prisma.walletAccount.update).not.toHaveBeenCalled();
  });

  it('excludes expired results and details between expiry sweeps', async () => {
    prisma.listing.findMany.mockResolvedValue([]);
    await service.findAll({ sort: 'newest' });
    expect(prisma.listing.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            {
              OR: [
                { expiresAt: null },
                { expiresAt: { gt: expect.any(Date) } },
              ],
            },
          ]),
        }),
      }),
    );
    prisma.listing.findUnique.mockResolvedValue({
      ...listing,
      status: ListingStatus.ACTIVE,
      expiresAt: new Date(0),
    });
    await expect(service.findOne(listing.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.listing.updateManyAndReturn).toHaveBeenCalledTimes(1);
  });

  it('bulk imports new listings as admin-approved active records', async () => {
    prisma.user.findMany.mockResolvedValue([
      {
        id: 'seller-1',
        email: 'seller@example.com',
        phone: '+971500000000',
      },
    ]);
    prisma.category.findMany.mockResolvedValue([
      {
        id: 'category-1',
        slug: 'electronics',
        name: 'Electronics',
        listingExpiryDays: 30,
        schemaDefinition: {
          fields: [
            { key: 'brand', label: 'Brand', type: 'text', required: true },
            {
              key: 'condition',
              label: 'Condition',
              type: 'select',
              options: ['New', 'Used'],
            },
          ],
        },
        parentId: null,
        isActive: true,
      },
    ]);
    prisma.listing.findMany.mockResolvedValue([]);

    await service.bulkImport(
      { id: 'admin-1', role: 'ADMIN' },
      {
        rows: [
          {
            sellerEmail: 'seller@example.com',
            title: 'Bulk imported phone',
            description: 'Imported by admin spreadsheet',
            price: 1800,
            currency: 'AED',
            location: 'Dubai Marina',
            categorySlug: 'electronics',
            attributes: {
              brand: 'Apple',
              condition: 'Used',
            },
            images: [
              {
                url: 'https://cdn.example.com/listings/phone-front.jpg',
                isPrimary: true,
              },
            ],
          },
        ],
      },
    );

    expect(prisma.listing.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sellerId: 'seller-1',
          status: ListingStatus.ACTIVE,
          reviewedById: 'admin-1',
          images: {
            create: [
              expect.objectContaining({
                url: 'https://cdn.example.com/listings/phone-front.jpg',
                isPrimary: true,
              }),
            ],
          },
        }),
      }),
    );
  });

  it('sends material bulk edits to review without losing photos', async () => {
    prisma.user.findMany.mockResolvedValue([
      {
        id: 'seller-1',
        email: 'seller@example.com',
        phone: null,
      },
    ]);
    prisma.category.findMany.mockResolvedValue([
      {
        id: 'category-1',
        slug: 'electronics',
        name: 'Electronics',
        listingExpiryDays: 30,
        schemaDefinition: null,
        parentId: null,
        isActive: true,
      },
    ]);

    const updatedAt = new Date();
    const current = {
      ...listing,
      status: ListingStatus.ACTIVE,
      sellerId: 'seller-1',
      updatedAt,
      images: [{ url: 'https://cdn.example.com/listings/old.jpg' }],
    };
    prisma.listing.findMany.mockResolvedValue([current]);
    prisma.listing.findUnique.mockResolvedValue(current);
    const result = await service.bulkImport(
      { id: 'admin-1', role: 'ADMIN' },
      {
        updateExisting: true,
        rows: [
          {
            listingId: 'listing-1',
            title: 'Updated title',
            description: 'Updated description',
            price: 999,
            location: 'Abu Dhabi',
            categorySlug: 'electronics',
            sellerId: 'seller-1',
          },
        ],
      },
    );

    expect(prisma.listing.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'listing-1', status: ListingStatus.ACTIVE, updatedAt },
        data: expect.objectContaining({
          title: 'Updated title',
          status: ListingStatus.PENDING,
          reviewedById: null,
          images: undefined,
        }),
      }),
    );
    expect(result.updated).toBe(1);
  });

  it('lets admins set and clear a manual listing priority override', async () => {
    const startsAt = new Date(Date.now() - 60_000);
    const expiresAt = new Date(Date.now() + 60_000);

    await service.updatePriorityOverride('listing-1', {
      paid: true,
      promoted: true,
      pinned: true,
      score: 4500,
      startsAt,
      expiresAt,
    });

    expect(prisma.listing.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: 'listing-1' },
        data: {
          paidPriorityEnabled: true,
          adminPriorityPromoted: true,
          adminPriorityPinned: true,
          adminPriorityScore: 4500,
          adminPriorityStartsAt: startsAt,
          adminPriorityExpiresAt: expiresAt,
        },
      }),
    );

    await service.updatePriorityOverride('listing-1', {
      paid: false,
      promoted: false,
      pinned: false,
      score: null,
      startsAt: null,
      expiresAt: null,
    });

    expect(prisma.listing.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: {
          paidPriorityEnabled: false,
          adminPriorityPromoted: false,
          adminPriorityPinned: false,
          adminPriorityScore: null,
          adminPriorityStartsAt: null,
          adminPriorityExpiresAt: null,
        },
      }),
    );
  });
});
