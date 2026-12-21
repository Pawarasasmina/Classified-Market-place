import { Prisma } from '@prisma/client';
import { SellerProfilesService } from './seller-profiles.service';

describe('A04 effective category rules', () => {
  function setup() {
    const tier = {
      id: 'tier',
      code: 'FREE',
      name: 'Free',
      isActive: true,
      currency: 'AED',
      monthlyFreeListingLimit: 3,
      activeListingLimit: 10,
      pendingListingLimit: 5,
      paidListingFee: new Prisma.Decimal(25),
      categoryQuotas: [
        {
          categoryId: 'motors',
          monthlyFreeListingLimit: 1,
          activeListingLimit: null,
          pendingListingLimit: 2,
          paidListingFee: new Prisma.Decimal(50),
        },
        {
          categoryId: 'cars',
          monthlyFreeListingLimit: null,
          activeListingLimit: 0,
          pendingListingLimit: null,
          paidListingFee: new Prisma.Decimal(0),
        },
      ],
    };
    const prisma = {
      sellerProfile: {
        findUnique: jest.fn().mockResolvedValue({ privilegeTier: tier }),
      },
      category: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'general', parentId: null },
          { id: 'motors', parentId: null },
          { id: 'cars', parentId: 'motors' },
          { id: 'sedans', parentId: 'cars' },
        ]),
      },
    };
    const service = new SellerProfilesService(prisma as never, {} as never);
    Object.assign(service, { defaultsEnsured: true });
    return { service, tier };
  }

  it('inherits each field through all ancestors and preserves zero overrides', async () => {
    const { service } = setup();
    const rule = await service.getSellerListingPolicy('seller', 'sedans');
    expect(rule).toMatchObject({
      monthlyFreeListingLimit: 1,
      activeListingLimit: 0,
      pendingListingLimit: 2,
    });
    expect(rule.paidListingFee.toString()).toBe('0');
    expect(rule.ruleSources).toEqual({
      monthlyFreeListingLimit: 'motors',
      activeListingLimit: 'cars',
      pendingListingLimit: 'motors',
      paidListingFee: 'cars',
    });
    expect(rule.freeQuotaCategoryIds).toEqual(['motors', 'cars', 'sedans']);
  });

  it('keeps independent category pools out of the default free quota', async () => {
    const { service } = setup();
    const rule = await service.getSellerListingPolicy('seller', 'general');
    expect(rule.monthlyFreeListingLimit).toBe(3);
    expect(rule.freeQuotaCategoryIds).toEqual(['general']);
  });

  it('uses the closest non-null override and creates a separate child pool', async () => {
    const { service, tier } = setup();
    tier.categoryQuotas[1].monthlyFreeListingLimit = 0;
    const rule = await service.getSellerListingPolicy('seller', 'sedans');
    expect(rule.monthlyFreeListingLimit).toBe(0);
    expect(rule.freeQuotaCategoryIds).toEqual(['cars', 'sedans']);
    expect(
      (await service.getSellerListingPolicy('seller', 'motors'))
        .freeQuotaCategoryIds,
    ).toEqual(['motors']);
  });

  it('does not use inactive tiers', async () => {
    const { service, tier } = setup();
    tier.isActive = false;
    await expect(
      service.getSellerListingPolicy('seller', 'general'),
    ).rejects.toThrow('inactive');
  });
});

describe('A04 seller upgrade fees', () => {
  function setup(fee: number) {
    const current = { id: 'free', code: 'FREE', sortOrder: 10 };
    const target = {
      id: 'premium',
      code: 'PREMIUM',
      isActive: true,
      sortOrder: 20,
      currency: 'AED',
      sellerLevelUpgradeFee: new Prisma.Decimal(fee),
    };
    const profile = {
      id: 'profile',
      userId: 'seller',
      privilegeTierId: 'free',
      status: 'APPROVED',
      user: {},
      badgeAssignments: [],
      documentRequests: [],
      documentSubmissions: [],
      privilegeTier: current,
    };
    const prisma = {
      sellerProfile: {
        findUnique: jest.fn().mockResolvedValue(profile),
        update: jest
          .fn()
          .mockResolvedValue({ ...profile, privilegeTierId: target.id }),
      },
      sellerPrivilegeTier: {
        findUnique: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve(where.id === target.id ? target : current),
        ),
      },
      walletAccount: {
        upsert: jest.fn().mockResolvedValue({
          id: 'wallet',
          currency: 'AED',
          balance: new Prisma.Decimal(100),
        }),
        updateManyAndReturn: jest
          .fn()
          .mockResolvedValue([{ balance: new Prisma.Decimal(75) }]),
      },
      transaction: { create: jest.fn().mockResolvedValue({ id: 'payment' }) },
      walletLedger: { create: jest.fn() },
      user: { update: jest.fn() },
      $queryRaw: jest.fn(),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((work: (tx: unknown) => unknown) =>
      work(prisma),
    );
    const service = new SellerProfilesService(
      prisma as never,
      { createNotification: jest.fn() } as never,
    );
    Object.assign(service, {
      defaultsEnsured: true,
      getSellerActivityStats: jest.fn().mockResolvedValue({}),
    });
    return { service, prisma };
  }

  it('upgrades a zero-fee tier without touching the wallet', async () => {
    const { service, prisma } = setup(0);
    await service.upgradeMySellerPrivilege('seller', 'premium');
    expect(prisma.sellerProfile.update).toHaveBeenCalled();
    expect(prisma.walletAccount.upsert).not.toHaveBeenCalled();
    expect(prisma.transaction.create).not.toHaveBeenCalled();
  });

  it('charges the configured upgrade fee using a conditional balance decrement', async () => {
    const { service, prisma } = setup(25);
    await service.upgradeMySellerPrivilege('seller', 'premium');
    expect(prisma.walletAccount.updateManyAndReturn).toHaveBeenCalledWith({
      where: {
        id: 'wallet',
        currency: 'AED',
        balance: { gte: new Prisma.Decimal(25) },
      },
      data: { balance: { decrement: new Prisma.Decimal(25) } },
    });
    expect(prisma.transaction.create).toHaveBeenCalledTimes(1);
    expect(prisma.walletLedger.create).toHaveBeenCalledTimes(1);
  });

  it('rejects a concurrent upgrade when the tier changed after the initial read', async () => {
    const { service, prisma } = setup(25);
    prisma.sellerProfile.findUnique
      .mockResolvedValueOnce({
        id: 'profile',
        userId: 'seller',
        privilegeTierId: 'free',
        status: 'APPROVED',
      })
      .mockResolvedValueOnce({
        privilegeTierId: 'premium',
        status: 'APPROVED',
      });
    await expect(
      service.upgradeMySellerPrivilege('seller', 'premium'),
    ).rejects.toThrow('changed');
    expect(prisma.walletAccount.upsert).not.toHaveBeenCalled();
  });
});
