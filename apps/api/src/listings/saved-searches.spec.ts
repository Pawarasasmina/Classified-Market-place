import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ListingsService } from './listings.service';
import { SavedSearchesService, savedCriteria } from './saved-searches.service';

describe('Saved criteria', () => {
  it('preserves zero prices, typed attributes and sort while excluding private search flags', () => {
    expect(
      savedCriteria({
        minPrice: 0,
        sort: 'price_asc',
        status: 'DRAFT',
        attributeFilters: '{"year":2020,"new":false}',
      }),
    ).toEqual({
      minPrice: 0,
      sort: 'price_asc',
      attributeFilters: '{"new":false,"year":2020}',
    });
  });
  it('rejects empty, malformed and incomplete searches', () => {
    for (const input of [
      {},
      { minPrice: 20, maxPrice: 1 },
      { radiusKilometers: 4 },
      { attributeFilters: 'bad' },
      { attributeFilters: '{"year":[]}' },
    ])
      expect(() => savedCriteria(input)).toThrow('valid search filters');
  });
});

const local =
  process.env.B15_DATABASE_TEST === '1' &&
  /^postgres(ql)?:\/\/[^/]+@127\.0\.0\.1:/.test(process.env.DATABASE_URL ?? '')
    ? describe
    : describe.skip;
local('B15 isolated saved searches', () => {
  const db = new PrismaService();
  const buyer = randomUUID(),
    seller = randomUUID(),
    categoryId = randomUUID(),
    slug = 'test-' + categoryId;
  const mail = {
    sendMail: jest
      .fn()
      .mockResolvedValue({ enabled: true, accepted: ['ok'], rejected: [] }),
  };
  const service = () =>
    new SavedSearchesService(
      db,
      new ListingsService(db),
      new NotificationsService(db),
      mail as never,
    );
  const worker = service();
  const query = {
    categorySlug: slug,
    search: 'phone',
    maxPrice: 200,
    centerLatitude: 25,
    centerLongitude: 55,
    radiusKilometers: 2,
    attributeFilters: '{"year":2020}',
  };
  const sample = {
    title: 'Blue phone',
    description: 'Test listing',
    categoryId,
    sellerId: seller,
    status: 'ACTIVE' as const,
    price: 120,
    location: 'Dubai',
    latitude: 25,
    longitude: 55,
    attributes: { year: 2020 },
  };
  const count = () => db.notification.count({ where: { userId: buyer } });
  beforeAll(async () => {
    await db.user.createMany({
      data: [buyer, seller].map((id) => ({
        id,
        email: id + '@example.invalid',
        emailVerified: true,
      })),
    });
    await db.category.create({
      data: { id: categoryId, name: 'Sandbox', slug },
    });
  });
  afterAll(async () => {
    await db.listing.deleteMany({
      where: { sellerId: { in: [seller, buyer] } },
    });
    await db.user.deleteMany({ where: { id: { in: [seller, buyer] } } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.$disconnect();
  });
  it('restores filters across sessions, matches once across workers and stops on unsubscribe', async () => {
    await db.listing.create({ data: sample });
    const first = await worker.save(buyer, query);
    expect(await service().list(buyer)).toEqual([first]);
    expect((await worker.save(buyer, query)).id).toBe(first.id);
    expect(await worker.list(seller)).toEqual([]);
    const channels = { inApp: true, email: true, priceDrops: true };
    await expect(worker.update(seller, first.id, channels)).rejects.toThrow(
      NotFoundException,
    );
    await expect(worker.remove(seller, first.id)).rejects.toThrow(
      NotFoundException,
    );
    await worker.update(buyer, first.id, channels);
    await db.listing.createMany({
      data: [
        { ...sample, status: 'DRAFT' },
        { ...sample, price: 500 },
        { ...sample, latitude: 50 },
        { ...sample, attributes: { year: 2000 } },
        { ...sample, sellerId: buyer },
        { ...sample, expiresAt: new Date(0) },
      ],
    });
    await worker.sweep();
    expect(await count()).toBe(0);
    const item = await db.listing.create({ data: sample });
    await Promise.all([worker.sweep(), service().sweep()]);
    await worker.sweep();
    expect(await count()).toBe(1);
    expect(mail.sendMail).toHaveBeenCalledTimes(1);
    const price = async (value: number) =>
      db.listing.update({ where: { id: item.id }, data: { price: value } });
    await price(100);
    await worker.sweep();
    await worker.sweep();
    expect(await count()).toBe(2);
    expect(mail.sendMail).toHaveBeenCalledTimes(2);
    await worker.update(buyer, first.id, {
      ...channels,
      inApp: false,
      email: false,
    });
    await price(80);
    await db.listing.create({ data: sample });
    await worker.sweep();
    expect(await count()).toBe(2);
    expect(mail.sendMail).toHaveBeenCalledTimes(2);
    await worker.update(buyer, first.id, channels);
    await worker.sweep();
    expect(await count()).toBe(2);
    await worker.remove(buyer, first.id);
    expect(await worker.list(buyer)).toEqual([]);
  });
  it('deduplicates overlapping filters and respects the account price preference', async () => {
    mail.sendMail.mockClear();
    const term = 'Overlap ' + categoryId;
    const filters = await Promise.all([
      worker.save(buyer, { search: term }),
      worker.save(buyer, { search: term, maxPrice: 300 }),
    ]);
    for (const filter of filters)
      await worker.update(buyer, filter.id, {
        inApp: true,
        email: true,
        priceDrops: true,
      });
    const item = await db.listing.create({ data: { ...sample, title: term } });
    await worker.sweep();
    await db.alertPreferences.create({
      data: { userId: buyer, priceDrops: false },
    });
    await db.listing.update({ where: { id: item.id }, data: { price: 90 } });
    await worker.sweep();
    expect(mail.sendMail).toHaveBeenCalledTimes(1);
    expect(await db.notification.count({ where: { listingId: item.id } })).toBe(
      1,
    );
    for (const filter of filters) await worker.remove(buyer, filter.id);
  });
  it('retries failed email without replaying the in-app notification', async () => {
    mail.sendMail.mockClear();
    const search = await worker.save(buyer, {
      search: 'fresh test ' + categoryId,
    });
    await worker.update(buyer, search.id, {
      email: true,
      inApp: true,
      priceDrops: true,
    });
    const item = await db.listing.create({
      data: { ...sample, title: 'fresh test ' + categoryId },
    });
    mail.sendMail.mockResolvedValueOnce({
      enabled: false,
      accepted: [],
      rejected: [],
    });
    await worker.sweep();
    await worker.sweep();
    await worker.sweep();
    expect(mail.sendMail).toHaveBeenCalledTimes(2);
    expect(await db.notification.count({ where: { listingId: item.id } })).toBe(
      1,
    );
  });
});
