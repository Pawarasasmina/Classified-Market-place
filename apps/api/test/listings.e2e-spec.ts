import {
  ExecutionContext,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ListingStatus } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types';
import { JwtAuthGuard } from '../src/auth/guards/jwt-auth.guard';
import { defaultCategories } from '../src/categories/categories.seed';
import { RolesGuard } from '../src/common/guards/roles.guard';
import { ListingsController } from '../src/listings/listings.controller';
import { ListingsService } from '../src/listings/listings.service';
import { MediaService } from '../src/media/media.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { PaymentsService } from '../src/payments/payments.service';
import { ListingsIndexer } from '../src/search/indexers/listings.indexer';
import { SellerProfilesService } from '../src/seller-profiles/seller-profiles.service';
import { PrismaService } from '../src/prisma/prisma.service';

type ListingCreateArgs = {
  data: {
    attributes?: unknown;
    categoryId: string;
    sellerId: string;
    status: ListingStatus;
    [key: string]: unknown;
  };
};

describe('Listings normal-user posting (e2e)', () => {
  let app: INestApplication<App>;
  const assertApprovedSeller = jest.fn();
  const indexListing = jest.fn();
  const getSellerListingPolicy = jest.fn();
  let prisma: {
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
    transaction: { updateMany: jest.Mock };
    marketplaceSetting: { upsert: jest.Mock };
    sellerRating: { groupBy: jest.Mock };
    category: {
      count: jest.Mock;
      findUnique: jest.Mock;
    };
    listing: {
      count: jest.Mock;
      create: jest.Mock<unknown, [ListingCreateArgs]>;
      findFirst: jest.Mock;
      findMany: jest.Mock;
      findUnique: jest.Mock;
      update: jest.Mock;
    };
  };

  const regularUser = {
    id: 'user-1',
    email: 'poster@example.com',
    displayName: 'Normal Poster',
    role: 'USER',
    phoneVerified: true,
  };

  beforeEach(async () => {
    assertApprovedSeller.mockReset().mockResolvedValue(undefined);
    getSellerListingPolicy.mockReset();
    indexListing.mockReset().mockResolvedValue(undefined);
    prisma = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn((work: (tx: unknown) => Promise<unknown>) =>
        work(prisma),
      ),
      transaction: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      marketplaceSetting: { upsert: jest.fn() },
      sellerRating: { groupBy: jest.fn().mockResolvedValue([]) },
      category: {
        count: jest.fn().mockResolvedValue(0),
        findUnique: jest.fn().mockResolvedValue({
          id: 'category-1',
          slug: 'electronics',
          name: 'Electronics',
          isActive: true,
          listingExpiryDays: 30,
          schemaDefinition: [],
        }),
      },
      listing: {
        count: jest.fn().mockResolvedValue(1),
        create: jest
          .fn<unknown, [ListingCreateArgs]>()
          .mockImplementation(({ data }: ListingCreateArgs) => ({
            id: 'listing-1',
            ...data,
            category: { id: data.categoryId, slug: 'electronics' },
            seller: regularUser,
            images: [],
            attributes: data.attributes ?? null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          })),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [ListingsController],
      providers: [
        ListingsService,
        { provide: PaymentsService, useValue: {} },
        { provide: ListingsIndexer, useValue: { indexListing } },
        {
          provide: SellerProfilesService,
          useValue: {
            assertApprovedSeller,
            getSellerListingPolicy: getSellerListingPolicy.mockResolvedValue({
              monthlyFreeListingLimit: 3,
              paidListingFee: 25,
              currency: 'AED',
              activeListingLimit: null,
              pendingListingLimit: null,
            }),
          },
        },
        {
          provide: PrismaService,
          useValue: prisma,
        },
        {
          provide: MediaService,
          useValue: {
            attachImagesToListing: jest.fn(),
          },
        },
        {
          provide: NotificationsService,
          useValue: {
            notifyListingStatusChanged: jest.fn(),
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const requestContext = context
            .switchToHttp()
            .getRequest<{ user?: typeof regularUser }>();
          requestContext.user = regularUser;
          return true;
        },
      })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });

  const posting = {
    title: 'A valid listing',
    description: 'Test listing with category specific details.',
    location: 'Dubai Marina',
    price: 1500,
    currency: 'AED',
  };

  function selectCategory(slug: string) {
    const category = defaultCategories.find((item) => item.slug === slug);
    if (!category) throw new Error(slug);
    prisma.category.findUnique.mockResolvedValue({
      ...category,
      id: 'leaf-id',
      parentId: 'root-id',
      isActive: true,
    });
  }

  describe.each([
    [
      'cars',
      { make: 'BMW', model: '001', year: 2021 },
      [
        { make: '  ' },
        { year: '2021' },
        { condition: 'Old' },
        { mileage: 'far' },
        { salary: 100 },
      ],
    ],
    [
      'apartments',
      { propertyType: 'Villa', bedrooms: 2, furnished: false },
      [
        { propertyType: 'House' },
        { propertyType: null },
        { area: 'large' },
        { furnished: 'false' },
      ],
    ],
    [
      'jobs',
      { jobType: 'Full-time', experience: 'Mid', salary: 0 },
      [
        { jobType: 'Invalid' },
        { experience: 'Other' },
        { salary: 'negotiable' },
      ],
    ],
  ] as [string, Record<string, unknown>, Record<string, unknown>[]][])(
    '%s category',
    (slug, valid, invalid) => {
      it('uses the selected leaf ID for quotas and persistence', async () => {
        selectCategory(slug);
        await request(app.getHttpServer())
          .post('/listings')
          .send({ ...posting, categorySlug: slug, attributes: valid })
          .expect(201);
        expect(getSellerListingPolicy).toHaveBeenCalledWith(
          regularUser.id,
          'leaf-id',
        );
        expect(prisma.listing.create.mock.calls[0][0].data).toMatchObject({
          categoryId: 'leaf-id',
          attributes: valid,
        });
      });
      it.each(invalid)(
        'rejects %j before quota checks or writes',
        async (patch) => {
          selectCategory(slug);
          await request(app.getHttpServer())
            .post('/listings')
            .send({
              ...posting,
              categorySlug: slug,
              attributes: { ...valid, ...patch },
            })
            .expect(400);
          expect(prisma.listing.create).not.toHaveBeenCalled();
          expect(getSellerListingPolicy).not.toHaveBeenCalled();
        },
      );
    },
  );

  it('requires an active leaf even if the parent has fields', async () => {
    selectCategory('jobs');
    prisma.category.count.mockResolvedValue(1);
    await request(app.getHttpServer())
      .post('/listings')
      .send({ ...posting, categorySlug: 'jobs' })
      .expect(400);
    prisma.category.findUnique.mockResolvedValue({ isActive: false });
    await request(app.getHttpServer())
      .post('/listings')
      .send({ ...posting, categorySlug: 'jobs' })
      .expect(404);
    expect(prisma.listing.create).not.toHaveBeenCalled();
  });

  it('requires correction of a retired option and retains retired keys on edit', async () => {
    selectCategory('jobs');
    const oldAd = {
      id: 'ad-1',
      sellerId: regularUser.id,
      categoryId: 'leaf-id',
      status: ListingStatus.ACTIVE,
      attributes: { jobType: 'Retired', legacyCode: '043' },
      images: [],
    };
    prisma.listing.findUnique.mockResolvedValue(oldAd);
    prisma.listing.update.mockResolvedValue({
      ...oldAd,
      seller: regularUser,
      category: { slug: 'jobs' },
    });
    await request(app.getHttpServer())
      .patch('/listings/ad-1')
      .send({ attributes: { jobType: 'Retired' } })
      .expect(400);
    expect(prisma.listing.update).not.toHaveBeenCalled();
    await request(app.getHttpServer())
      .patch('/listings/ad-1')
      .send({ attributes: { jobType: 'Contract' } })
      .expect(200);
    const calls = prisma.listing.update.mock.calls as [unknown][];
    expect(calls[0][0]).toMatchObject({
      data: { attributes: { jobType: 'Contract', legacyCode: '043' } },
    });
  });

  afterEach(async () => {
    await app?.close();
  });

  it('accepts a normal logged-in user listing and keeps it pending for moderation', async () => {
    const response = await request(app.getHttpServer())
      .post('/listings')
      .send({
        categorySlug: 'electronics',
        title: 'Clean iPhone 14',
        description: 'Barely used phone with original box and cable.',
        price: 1800,
        currency: 'AED',
        location: 'Dubai Marina',
        status: ListingStatus.ACTIVE,
      })
      .expect(201);

    const responseBody = response.body as unknown as {
      id: string;
      sellerId: string;
      status: ListingStatus;
    };
    expect(responseBody).toMatchObject({
      id: 'listing-1',
      sellerId: regularUser.id,
      status: ListingStatus.PENDING,
    });
    expect(assertApprovedSeller).toHaveBeenCalledWith(regularUser.id);
    expect(indexListing).not.toHaveBeenCalled();
    const createCall = prisma.listing.create.mock.calls[0]?.[0];
    expect(createCall?.data.sellerId).toBe(regularUser.id);
    expect(createCall?.data.status).toBe(ListingStatus.PENDING);
  });

  it('returns validation errors before posting incomplete normal-user listings', async () => {
    const response = await request(app.getHttpServer())
      .post('/listings')
      .send({
        categorySlug: 'electronics',
        title: '',
        description: 'too short',
        price: -1,
        location: '',
      })
      .expect(400);

    const responseBody = response.body as unknown as { message: string[] };
    expect(responseBody.message).toEqual(
      expect.arrayContaining([
        'title should not be empty',
        'price must not be less than 0',
        'location should not be empty',
      ]),
    );
    expect(prisma.listing.create).not.toHaveBeenCalled();
  });
});
