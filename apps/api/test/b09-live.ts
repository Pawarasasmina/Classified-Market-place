import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { BoostsService } from '../src/boosts/boosts.service';
import { BoostExpirationService } from '../src/boosts/boost-expiration.service';
import { PaymentsService } from '../src/payments/payments.service';
import { DevPaymentProvider } from '../src/payments/dev-payment.provider';
import { ReportsService } from '../src/reports/reports.service';

const datasourceUrl = process.env.B09_TEST_DATABASE_URL;
if (!datasourceUrl || new URL(datasourceUrl).hostname !== '127.0.0.1')
  throw Error('Use a disposable local B09_TEST_DATABASE_URL');
const db = new PrismaClient({ datasourceUrl });
async function run() {
  const payments = new PaymentsService(db as never, new DevPaymentProvider());
  const expiry = new BoostExpirationService(db as never);
  const boosts = new BoostsService(
    db as never,
    payments,
    undefined,
    { assertApprovedSeller: async () => {} } as never,
    expiry,
  );
  const reports = new ReportsService(db as never, {} as never);
  const updatedAt = new Date();
  const seller = await db.user.create({
    data: { email: randomUUID() + '@example.test', updatedAt },
  });
  const cat = await db.category.create({
    data: { name: 'Test', slug: randomUUID(), updatedAt },
  });
  await boosts.setSlots(cat.id, 1);
  const pkg = {
    name: 'Top',
    durationDays: 1,
    price: 99,
    placement: 'TOP_LISTING' as const,
  };
  const generic = await boosts.createPackage({ ...pkg, slug: randomUUID() });
  const local = await boosts.createPackage({
    ...pkg,
    slug: randomUUID(),
    categoryIds: [cat.id],
    price: 12.34,
  });
  await db.walletAccount.create({
    data: { userId: seller.id, balance: 25, currency: 'AED' },
  });
  const listings = await Promise.all(
    [1, 2, 3, 4].map((i) =>
      db.listing.create({
        data: {
          sellerId: seller.id,
          categoryId: cat.id,
          updatedAt,
          title: 'Test ' + i,
          description: 'fixture',
          location: 'Dubai',
          price: 100,
          status: 'ACTIVE',
        },
      }),
    ),
  );
  const requestId = randomUUID();
  const buy = (
    i: number,
    paymentMethod: 'WALLET' | 'GATEWAY' = 'WALLET',
    packageId = local.id,
  ) =>
    boosts.createForListing(seller, listings[i].id, {
      requestId: i === 0 ? requestId : undefined,
      paymentMethod,
      packageId,
    });
  await assert.rejects(buy(0, 'WALLET', generic.id));
  await assert.rejects(
    boosts.createForListing(seller, listings[0].id, {
      paymentMethod: 'WALLET',
      packageId: local.id,
      expectedPrice: 11,
    }),
    /Price changed/,
  );
  const pair = await Promise.all([buy(0), buy(1), buy(0)]);
  assert.equal(pair[0].id, pair[2].id);
  assert.equal(
    await db.walletLedger.count({
      where: { transactionId: pair[0].transactionId },
    }),
    1,
  );
  const active = pair.find((row) => row.status === 'ACTIVE')!;
  const waiting = pair.find((row) => row.status === 'SCHEDULED')!;
  assert(active && waiting);
  await assert.rejects(buy(2), /Insufficient/);
  const failed = await buy(2, 'GATEWAY');
  await boosts.simulateFailure(seller.id, failed.id);
  await assert.rejects(boosts.markPaymentSucceeded(seller, failed.id, {}));
  assert.equal((await boosts.listActiveForListing(listings[2].id)).length, 0);
  await boosts.expireEndedBoosts(active.id);
  const promoted = await db.boost.findUniqueOrThrow({
    where: { id: waiting.id },
  });
  assert.equal(promoted.status, 'ACTIVE');
  assert.equal(+promoted.endsAt - +promoted.startsAt, 86400000);
  const pending = await buy(2, 'GATEWAY');
  await assert.rejects(
    boosts.markPaymentSucceeded(seller, pending.id, { durationDays: 90 }),
  );
  const paid = await boosts.markPaymentSucceeded(seller, pending.id, {});
  assert.equal(paid.status, 'SCHEDULED');
  await expiry.expireEndedBoosts(promoted.endsAt);
  const last = await db.boost.findUniqueOrThrow({ where: { id: paid.id } });
  assert.equal(last.status, 'ACTIVE');
  assert.equal(+last.endsAt - +last.startsAt, 86400000);
  await expiry.expireEndedBoosts(last.endsAt);
  assert.equal(
    (await db.listing.findUniqueOrThrow({ where: { id: last.listingId } }))
      .boostedUntil,
    null,
  );
  const report = await reports.getBoostRevenueReport({ take: 1 });
  assert.equal(report.commerce.ledgerDifference, 0);
  assert.equal(report.packages.find((p) => p.id === local.id)?.revenue, 37.02);
  assert.equal(report.rows.length, 1);
  console.log('B09 passed', report.commerce);
}
run().finally(() => db.$disconnect());
