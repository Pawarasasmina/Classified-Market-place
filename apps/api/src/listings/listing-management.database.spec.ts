import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ListingsService } from './listings.service';

const sandbox =
  process.env.B11_DATABASE_TEST === '1' &&
  /^postgres(ql)?:\/\/[^/]+@127\.0\.0\.1:/.test(process.env.DATABASE_URL ?? '')
    ? describe
    : describe.skip;
sandbox('B11 listing management with A04 seller locks', () => {
  const db = new PrismaService();
  const owner = { id: randomUUID(), role: 'USER' };
  const moderator = { id: randomUUID(), role: 'MODERATOR' };
  const categoryId = randomUUID();
  const slug = 'b11-' + categoryId;
  const caps = {
    monthlyFreeListingLimit: 2,
    activeListingLimit: 3,
    pendingListingLimit: 2,
    paidListingFee: new Prisma.Decimal(25),
    currency: 'AED',
    freeQuotaCategoryIds: [categoryId],
    activeQuotaCategoryIds: [categoryId],
    pendingQuotaCategoryIds: [categoryId],
  };
  const sellers = {
    assertApprovedSeller: jest.fn(),
    getSellerListingPolicy: jest.fn().mockResolvedValue(caps),
  };
  const service = new ListingsService(
    db,
    undefined,
    undefined,
    undefined,
    sellers as never,
  );
  const row = {
    sellerId: owner.id,
    categorySlug: slug,
    title: 'Sandbox phone',
    description: 'B11 test description',
    price: 100,
    location: 'Test',
  };
  const read = (id: string) => db.listing.findUniqueOrThrow({ where: { id } });
  const create = async () => service.create(owner, row);
  const approve = (id: string) =>
    service.moderate(moderator, id, { status: 'ACTIVE' });
  beforeAll(async () => {
    await db.user.createMany({
      data: [owner, moderator].map(({ id }) => ({
        id,
        email: id + '@example.invalid',
        displayName: 'Sandbox',
      })),
    });
    await db.category.create({
      data: { id: categoryId, slug, name: 'B11 test', listingExpiryDays: 9 },
    });
    await db.walletAccount.create({
      data: { userId: owner.id, balance: 100, currency: 'AED' },
    });
  });
  async function clean() {
    await db.walletLedger.deleteMany({
      where: { wallet: { userId: owner.id } },
    });
    await db.transaction.deleteMany({ where: { userId: owner.id } });
    await db.listing.deleteMany({ where: { sellerId: owner.id } });
  }
  beforeEach(async () => {
    await clean();
    Object.assign(caps, {
      monthlyFreeListingLimit: 2,
      activeListingLimit: 3,
      pendingListingLimit: 2,
    });
    await db.category.update({
      where: { id: categoryId },
      data: { listingExpiryDays: 9, isActive: true },
    });
  });
  afterAll(async () => {
    await clean();
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.user.deleteMany({
      where: { id: { in: [owner.id, moderator.id] } },
    });
    await db.$disconnect();
  });

  it('renews once, requires approval and starts the current category lifetime at publication', async () => {
    const { id } = await create();
    await approve(id);
    const first = await read(id);
    expect(first.expiresAt!.getTime() - first.publishedAt!.getTime()).toBe(
      9 * 86400000,
    );
    await expect(
      service.update(owner, id, { reviewAction: 'RENEW' }),
    ).rejects.toThrow(BadRequestException);
    await db.listing.update({
      where: { id },
      data: { expiresAt: new Date(0) },
    });
    await db.category.update({
      where: { id: categoryId },
      data: { listingExpiryDays: 17 },
    });
    const renew = () => service.update(owner, id, { reviewAction: 'RENEW' });
    const attempts = await Promise.allSettled([renew(), renew()]);
    expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
    expect(await read(id)).toMatchObject({
      status: 'PENDING',
      approvedAt: null,
      publishedAt: null,
      expiresAt: null,
    });
    await expect(service.findOne(id)).rejects.toThrow(NotFoundException);
    await approve(id);
    const renewed = await read(id);
    expect(renewed.expiresAt!.getTime() - renewed.publishedAt!.getTime()).toBe(
      17 * 86400000,
    );
  });

  it('keeps a prior paid term separate from approval, rejection and payment of the next term', async () => {
    caps.monthlyFreeListingLimit = 0;
    const { id } = await create();
    await approve(id);
    await service.payListingFeeFromWallet(owner, id);
    await db.listing.update({
      where: { id },
      data: { status: 'EXPIRED', expiresAt: new Date(0) },
    });
    await service.update(owner, id, { reviewAction: 'RENEW' });
    expect((await service.getListingFeeDecision(id)).status).toBe(
      'AWAITING_APPROVAL',
    );
    await approve(id);
    expect((await read(id)).status).toBe('APPROVED_UNPAID');
    await service.moderate(moderator, id, {
      status: 'REJECTED',
      reason: 'Fix details',
    });
    expect(
      await db.transaction.count({
        where: { listingId: id, status: 'CANCELLED' },
      }),
    ).toBe(1);
    expect(
      await db.transaction.count({
        where: { listingId: id, status: 'SUCCEEDED' },
      }),
    ).toBe(1);
    await service.update(owner, id, { title: 'Corrected phone' });
    expect(await read(id)).toMatchObject({
      status: 'PENDING',
      rejectionReason: null,
    });
    await approve(id);
    await service.payListingFeeFromWallet(owner, id);
    expect(
      (
        await db.walletAccount.findUniqueOrThrow({
          where: { userId: owner.id },
        })
      ).balance.toString(),
    ).toBe('50');
  });

  it('enforces permission, owner quota and moderation for direct staff edits', async () => {
    const { id } = await create();
    await approve(id);
    for (const role of [
      'USER',
      'SUPPORT',
      'CATALOG_MANAGER',
      'FINANCE_MANAGER',
      'ANALYST',
    ]) {
      const outsider = { id: moderator.id, role };
      await expect(service.findOneForUser(outsider, id)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        service.update(outsider, id, { title: 'No' }),
      ).rejects.toThrow(ForbiddenException);
      await expect(service.remove(outsider, id)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        service.bulkImport(outsider, { rows: [row] }),
      ).rejects.toThrow(ForbiddenException);
    }
    caps.pendingListingLimit = 0;
    await expect(service.update(moderator, id, { price: 90 })).rejects.toThrow(
      'pending listing limit',
    );
    expect((await read(id)).status).toBe('ACTIVE');
    caps.pendingListingLimit = 1;
    for (const role of ['MODERATOR', 'ADMIN']) {
      await service.update({ ...moderator, role }, id, {
        title: role + ' change',
      });
      expect(sellers.getSellerListingPolicy).toHaveBeenLastCalledWith(
        owner.id,
        categoryId,
      );
      expect((await read(id)).status).toBe('PENDING');
      await approve(id);
    }
  });

  it('handles pause, review, sale and soft deletion without reopening closed listings', async () => {
    const { id } = await create();
    await approve(id);
    await service.update(owner, id, { status: 'PAUSED' });
    await expect(service.findOne(id)).rejects.toThrow(NotFoundException);
    await expect(
      service.update(owner, id, { status: 'ACTIVE' }),
    ).rejects.toThrow(BadRequestException);
    await service.update(owner, id, { reviewAction: 'RESUBMIT' });
    expect((await read(id)).status).toBe('PENDING');
    await approve(id);
    await service.update(owner, id, { status: 'SOLD' });
    expect((await read(id)).soldAt).toBeInstanceOf(Date);
    await expect(service.update(owner, id, { title: 'No' })).rejects.toThrow(
      BadRequestException,
    );
    await expect(approve(id)).rejects.toThrow(BadRequestException);
    await service.remove(owner, id);
    expect((await read(id)).status).toBe('DELETED');
    expect(await service.findMine(owner.id)).toHaveLength(0);
    await expect(service.update(owner, id, { title: 'No' })).rejects.toThrow(
      NotFoundException,
    );
  });

  it('checks the draft owner quota when an admin publishes on their behalf', async () => {
    const { id } = await create();
    await db.listing.update({
      where: { id },
      data: {
        status: 'DRAFT',
        images: { create: { url: 'https://example.invalid/draft.jpg' } },
      },
    });
    const admin = { ...moderator, role: 'ADMIN' };
    caps.pendingListingLimit = 0;
    await expect(service.publishDraft(admin, id, row)).rejects.toThrow(
      'pending listing limit',
    );
    caps.pendingListingLimit = 1;
    await service.publishDraft(admin, id, row);
    expect(await read(id)).toMatchObject({
      status: 'PENDING',
      sellerId: owner.id,
    });
    expect(await db.listingImage.count({ where: { listingId: id } })).toBe(1);
  });

  it('applies category limits to mixed imports and preserves images on edits', async () => {
    caps.monthlyFreeListingLimit = 1;
    caps.pendingListingLimit = 1;
    const first = {
      ...row,
      images: [{ url: 'https://example.invalid/phone.jpg' }],
    };
    const result = await service.bulkImport(moderator, {
      rows: [first, { ...row, title: 'Paid' }, { ...row, title: 'Over cap' }],
    });
    expect(result).toMatchObject({ created: 2, failed: 1 });
    const active = await db.listing.findFirstOrThrow({
      where: { sellerId: owner.id, status: 'ACTIVE' },
    });
    expect(active.expiresAt!.getTime() - active.publishedAt!.getTime()).toBe(
      9 * 86400000,
    );
    const paid = await db.listing.findFirstOrThrow({
      where: { sellerId: owner.id, status: 'PENDING' },
    });
    expect(paid.listingPaymentMode).toBe('PAID');
    expect(await db.transaction.count({ where: { userId: owner.id } })).toBe(0);
    const change = { ...row, listingId: active.id, title: 'Edited' };
    expect(
      await service.bulkImport(moderator, {
        updateExisting: true,
        rows: [change],
      }),
    ).toMatchObject({ failed: 1 });
    await service.remove(owner, paid.id);
    const edits = await service.bulkImport(moderator, {
      updateExisting: true,
      rows: [
        { ...change, sellerId: moderator.id },
        change,
        { ...row, listingId: paid.id },
      ],
    });
    expect(edits).toMatchObject({ updated: 1, failed: 2 });
    expect(await read(active.id)).toMatchObject({
      status: 'PENDING',
      sellerId: owner.id,
      title: 'Edited',
    });
    expect(
      await db.listingImage.count({ where: { listingId: active.id } }),
    ).toBe(1);
    await expect(
      service.moderate(moderator, active.id, {
        status: 'PAUSED',
        expectedStatus: 'ACTIVE',
      }),
    ).rejects.toThrow('status changed');
    caps.activeListingLimit = 0;
    await expect(approve(active.id)).rejects.toThrow('active listing limit');
  });
});
