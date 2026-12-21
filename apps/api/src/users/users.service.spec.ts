import { NotFoundException } from '@nestjs/common';
import { ListingStatus, SellerPriorityTier } from '@prisma/client';
import { UsersService } from './users.service';

const baseUser = {
  id: 'seller-1',
  email: 'seller@example.com',
  displayName: 'Seller One',
  passwordHash: 'secret',
  googleId: null,
  avatarUrl: null,
  bio: null,
  location: null,
  role: 'USER',
  sellerPriorityTier: SellerPriorityTier.NONE,
  phone: null,
  phoneVerified: false,
  emailVerified: false,
  reputationScore: 0,
  createdAt: new Date('2026-05-01T00:00:00.000Z'),
  updatedAt: new Date('2026-05-01T00:00:00.000Z'),
};

describe('UsersService', () => {
  let prisma: {
    user: {
      findUnique: jest.Mock;
      update: jest.Mock;
    };
    listing: { count: jest.Mock };
    conversationParticipant: { count: jest.Mock };
    message: { count: jest.Mock };
  };
  let notifications: {
    notifySellerAccountDecision: jest.Mock;
  };
  let service: UsersService;

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(baseUser),
        update: jest.fn().mockImplementation(({ data }) => ({
          ...baseUser,
          ...data,
        })),
      },
      listing: {
        count: jest.fn().mockImplementation(({ where }) => {
          const counts: Partial<Record<ListingStatus, number>> = {
            ACTIVE: 2,
            PENDING: 1,
            PAUSED: 0,
            REJECTED: 1,
            DELETED: 1,
          };
          return Promise.resolve(
            where.status ? counts[where.status as ListingStatus] : 5,
          );
        }),
      },
      conversationParticipant: {
        count: jest.fn().mockResolvedValue(2),
      },
      message: {
        count: jest.fn().mockResolvedValue(3),
      },
    };
    notifications = {
      notifySellerAccountDecision: jest.fn().mockResolvedValue({
        id: 'notification-1',
      }),
    };
    service = new UsersService(prisma as never, notifications as never);
  });

  it('restricts profile listings to public ads with valid expiry and payment', async () => {
    await service.getProfile(baseUser.id);
    const where =
      prisma.user.findUnique.mock.calls[0][0].include.listings.where;
    expect(where.status).toBe('ACTIVE');
    expect(where.AND).toEqual([
      { OR: [{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }] },
      {
        OR: [
          { listingPaymentMode: 'FREE' },
          {
            transactions: {
              some: expect.objectContaining({
                type: 'LISTING_FEE',
                status: 'SUCCEEDED',
              }),
            },
          },
        ],
      },
    ]);
  });

  it('notifies a seller when an admin approves their account tier', async () => {
    const result = await service.adminUpdateUser(
      'seller-1',
      { sellerPriorityTier: SellerPriorityTier.AUTHORIZED },
      'admin-1',
    );

    expect(notifications.notifySellerAccountDecision).toHaveBeenCalledWith({
      userId: 'seller-1',
      actorId: 'admin-1',
      version: expect.any(Date),
      previousTier: SellerPriorityTier.NONE,
      nextTier: SellerPriorityTier.AUTHORIZED,
    });
    expect(notifications.notifySellerAccountDecision).toHaveBeenCalledTimes(1);
    expect(result.adminStats).toEqual({
      totalListings: 5,
      activeListings: 2,
      pendingListings: 1,
      pausedListings: 0,
      rejectedListings: 1,
      deletedListings: 1,
      bookingCount: 2,
      offerCount: 3,
    });
    expect(result).not.toHaveProperty('passwordHash');
    expect(prisma.listing.count).toHaveBeenCalledWith({
      where: { sellerId: 'seller-1', status: ListingStatus.ACTIVE },
    });
    expect(prisma.conversationParticipant.count).toHaveBeenCalledWith({
      where: { userId: 'seller-1' },
    });
  });

  it('does not notify when an admin saves unrelated user fields', async () => {
    await service.adminUpdateUser('seller-1', { name: 'Seller Renamed' });

    expect(notifications.notifySellerAccountDecision).not.toHaveBeenCalled();
  });

  it('does not notify when the seller tier is unchanged', async () => {
    await service.adminUpdateUser('seller-1', {
      sellerPriorityTier: SellerPriorityTier.NONE,
    });

    expect(notifications.notifySellerAccountDecision).not.toHaveBeenCalled();
  });

  it('rejects an unknown user without updating or notifying', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(
      service.adminUpdateUser('missing-seller', {
        sellerPriorityTier: SellerPriorityTier.AUTHORIZED,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.listing.count).not.toHaveBeenCalled();
    expect(notifications.notifySellerAccountDecision).not.toHaveBeenCalled();
  });
});
