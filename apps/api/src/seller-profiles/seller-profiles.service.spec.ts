import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { SellerProfilesService } from './seller-profiles.service';

describe('A03 seller access', () => {
  function setup(status = 'APPROVED') {
    const profile = {
      id: 'profile',
      userId: 'seller',
      status,
      verifiedSellerStatus: 'VERIFIED',
      user: { id: 'seller' },
      privilegeTier: null,
      badgeAssignments: [],
      documentRequests: [],
      documentSubmissions: [],
    };
    const prisma = {
      sellerProfile: {
        findUnique: jest.fn().mockResolvedValue(profile),
        update: jest.fn().mockResolvedValue(profile),
      },
      sellerDocumentRequest: { findUnique: jest.fn() },
      sellerDocumentSubmission: { create: jest.fn() },
      sellerBadgeAssignment: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'badge',
          sellerProfileId: 'profile',
          badgeType: { slug: 'verified-seller' },
        }),
        delete: jest.fn(),
        deleteMany: jest.fn(),
      },
      user: { update: jest.fn() },
      listing: { count: jest.fn().mockResolvedValue(0) },
      conversation: { count: jest.fn().mockResolvedValue(0) },
      offer: { count: jest.fn().mockResolvedValue(0) },
      message: { count: jest.fn().mockResolvedValue(0) },
    };
    const service = new SellerProfilesService(prisma as never, {} as never);
    return { service, prisma, profile };
  }

  it.each(['DRAFT', 'PENDING', 'REJECTED', 'SUSPENDED'])(
    'blocks posting for %s sellers',
    async (status) => {
      const { service } = setup(status);
      await expect(
        service.assertApprovedSeller('seller'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    },
  );

  it('allows approved sellers to post', async () => {
    const { service } = setup();
    await expect(service.assertApprovedSeller('seller')).resolves.toMatchObject(
      { status: 'APPROVED' },
    );
  });

  it('allows requesting documents after approval without changing seller status', async () => {
    const { service, prisma, profile } = setup('APPROVED');
    const create = jest.fn().mockResolvedValue({ id: 'request-1' });
    Object.assign(prisma, { sellerDocumentRequest: { create } });
    await service.createSellerDocumentRequest('profile', { label: 'Updated business registration', isRequired: true });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ sellerProfileId: 'profile', label: 'Updated business registration', isRequired: true }) }));
    expect(profile.status).toBe('APPROVED');
    expect(prisma.sellerProfile.update).not.toHaveBeenCalled();
  });

  it('does not let a suspended seller resubmit and erase the suspension', async () => {
    const { service, prisma } = setup('SUSPENDED');
    await expect(
      service.submitMySellerProfile('seller', {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.sellerProfile.update).not.toHaveBeenCalled();
  });

  it('rejects empty documents', async () => {
    const { service, prisma } = setup();
    await expect(
      service.submitSellerDocument('seller', {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.sellerDocumentSubmission.create).not.toHaveBeenCalled();
  });

  it('rejects document requests belonging to another seller', async () => {
    const { service, prisma } = setup();
    prisma.sellerDocumentRequest.findUnique.mockResolvedValue({
      sellerProfileId: 'other',
    });
    await expect(
      service.submitSellerDocument('seller', {
        requestId: 'other',
        files: [{}],
      }),
    ).rejects.toThrow('Document request not found');
  });

  it('cannot verify an unapproved seller', async () => {
    const { service, prisma } = setup('PENDING');
    await expect(
      service.reviewVerifiedSeller('profile', 'admin', { status: 'VERIFIED' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.sellerProfile.update).not.toHaveBeenCalled();
  });

  it('keeps private admin notes out of public profiles', async () => {
    const { service, profile } = setup();
    Object.assign(profile, {
      reviewNotes: 'Private document review',
      formAnswers: {},
    });
    const result = await service.getPublicSellerProfile('seller');
    expect(result).not.toHaveProperty('reviewNotes');
  });

  it('excludes expired, hidden and inactive badges from public profiles', async () => {
    const { service, profile } = setup();
    const badge = { id: 'visible', expiresAt: null, badgeType: { isActive: true, isHidden: false } };
    Object.assign(profile, { badgeAssignments: [
      badge,
      { ...badge, id: 'expired', expiresAt: new Date(0) },
      { ...badge, id: 'hidden', badgeType: { isActive: true, isHidden: true } },
      { ...badge, id: 'inactive', badgeType: { isActive: false, isHidden: false } },
    ] });
    const result = await service.getPublicSellerProfile('seller');
    expect(result.badges.map((item) => item.id)).toEqual(['visible']);
    profile.status = 'SUSPENDED';
    expect((await service.getPublicSellerProfile('seller')).badges).toEqual([]);
  });

  it('removes verification when the verified badge is revoked', async () => {
    const { service, prisma } = setup();
    await service.removeSellerBadge('profile', 'badge');
    expect(prisma.sellerProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { verifiedSellerStatus: 'NOT_REQUESTED' },
      }),
    );
  });
});
