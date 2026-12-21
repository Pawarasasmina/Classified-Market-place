import { Prisma } from '@prisma/client';
import { UsersService } from './users.service';
import { SellerProfilesService } from '../seller-profiles/seller-profiles.service';

const anyValue = (type: Parameters<typeof expect.any>[0]): unknown =>
  expect.any(type);
const matching = (value: Record<string, unknown>): unknown =>
  expect.objectContaining(value);

describe('Account deletion anonymization', () => {
  it('masks historical deleted seller profiles before a data backfill', async () => {
    const db = {
      sellerProfile: {
        findUnique: jest.fn().mockResolvedValue({
          user: {
            id: 'deleted',
            displayName: 'Original Person',
            avatarUrl: '/original.jpg',
            bio: 'Original biography',
            location: 'Original address',
            deactivatedAt: new Date(),
            createdAt: new Date(),
          },
          status: 'APPROVED',
          formAnswers: { businessName: 'Original business' },
          reviewNotes: 'Original review',
          badgeAssignments: [
            { badgeType: { isActive: true, isHidden: false } },
          ],
        }),
      },
      listing: { count: jest.fn().mockResolvedValue(0) },
      conversation: { count: jest.fn().mockResolvedValue(0) },
      message: { count: jest.fn().mockResolvedValue(0) },
    };
    const service = new SellerProfilesService(db as never, {} as never);
    const profile = await service.getPublicSellerProfile('deleted');
    expect(profile).not.toHaveProperty('reviewNotes');
    expect(profile).toMatchObject({
      displayName: 'Account Deleted',
      avatarUrl: null,
      bio: null,
      location: null,
      formAnswers: null,
      badges: [],
    });
    expect(JSON.stringify(profile)).not.toContain('Original');
  });

  it('scrubs identity and recovery material while preserving the account and its relations', async () => {
    const original = {
      id: 'account',
      email: 'original@example.com',
      googleId: 'original-google',
      displayName: 'Original Person',
      passwordHash: 'hash',
      phone: '+15551112222',
      bio: 'Original biography',
      avatarUrl: '/original-avatar.jpg',
      location: 'Original address',
    };
    const db = {
      user: {
        findUnique: jest.fn().mockResolvedValue(original),
        update: jest.fn().mockResolvedValue({}),
      },
      refreshToken: { updateMany: jest.fn() },
      passwordResetToken: { deleteMany: jest.fn() },
      emailVerificationToken: { deleteMany: jest.fn() },
      phoneOtpChallenge: { deleteMany: jest.fn() },
      sellerProfile: { updateMany: jest.fn() },
      sellerDocumentSubmission: { updateMany: jest.fn() },
      authAuditLog: { updateMany: jest.fn(), create: jest.fn() },
      auditLog: { updateMany: jest.fn() },
      notification: { updateMany: jest.fn() },
      listing: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 'ad', seller: { displayName: 'Account Deleted' } },
          ]),
      },
      $transaction: jest.fn((operations: Array<Promise<unknown>>) =>
        Promise.all(operations),
      ),
    };
    const usersIndexer = { deleteUser: jest.fn().mockResolvedValue(undefined) };
    const listingsIndexer = {
      indexListing: jest.fn().mockResolvedValue(undefined),
    };
    const events = { revoke: jest.fn() };
    const service = new UsersService(
      db as never,
      undefined,
      usersIndexer as never,
      events as never,
      listingsIndexer as never,
    );
    await service.deactivateCurrentUser('account');
    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: 'account' },
      data: matching({
        email: 'deleted-account@deleted.invalid',
        googleId: null,
        displayName: 'Account Deleted',
        passwordHash: null,
        phone: null,
        avatarUrl: null,
        bio: null,
        location: null,
        deactivatedAt: anyValue(Date),
        phoneVerified: false,
        emailVerified: false,
      }),
    });
    expect(db.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 'account' },
      data: matching({
        revokedAt: anyValue(Date),
        revokedReason: 'account_deleted',
        deviceName: null,
        userAgent: null,
        ipAddress: null,
      }),
    });
    for (const model of [
      db.passwordResetToken,
      db.emailVerificationToken,
      db.phoneOtpChallenge,
    ])
      expect(model.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'account' },
      });
    expect(db.sellerProfile.updateMany).toHaveBeenCalledWith({
      where: { userId: 'account' },
      data: matching({
        formAnswers: Prisma.DbNull,
        requestMetadata: Prisma.DbNull,
        reviewMetadata: Prisma.DbNull,
        reviewNotes: null,
      }),
    });
    expect(db.sellerDocumentSubmission.updateMany).toHaveBeenCalledWith({
      where: { sellerProfile: { userId: 'account' } },
      data: matching({
        answers: Prisma.DbNull,
        files: Prisma.DbNull,
      }),
    });
    expect(db.authAuditLog.updateMany).toHaveBeenCalledWith(
      matching({
        data: {
          email: null,
          ipAddress: null,
          userAgent: null,
          metadata: Prisma.DbNull,
        },
      }),
    );
    expect(JSON.stringify(db.authAuditLog.create.mock.calls)).not.toContain(
      original.email,
    );
    expect(db.auditLog.updateMany).toHaveBeenCalled();
    expect(db.notification.updateMany).toHaveBeenCalledWith(
      matching({
        where: { actorId: 'account' },
        data: { title: 'Account Deleted', body: null, metadata: Prisma.DbNull },
      }),
    );
    expect(usersIndexer.deleteUser).toHaveBeenCalledWith('account');
    expect(listingsIndexer.indexListing).toHaveBeenCalledWith(
      matching({ seller: { displayName: 'Account Deleted' } }),
    );
    expect(events.revoke).toHaveBeenCalledWith({ userId: 'account' });
  });
});
