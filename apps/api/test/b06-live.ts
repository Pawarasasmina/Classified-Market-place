import assert from 'node:assert/strict';
import { Client } from '@elastic/elasticsearch';
import { ListingStatus } from '@prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import { ListingsService } from '../src/listings/listings.service';
import { ElasticsearchService } from '../src/search/elasticsearch.service';
import { ListingsIndexer } from '../src/search/indexers/listings.indexer';
import { UsersIndexer } from '../src/search/indexers/users.indexer';
import { ReindexListingsJob } from '../src/search/jobs/reindex-listings.job';
import { ReindexUsersJob } from '../src/search/jobs/reindex-users.job';
import { SearchService } from '../src/search/search.service';
import { AutocompleteType } from '../src/search/dto/autocomplete-query.dto';
import { SearchListingsSortBy } from '../src/search/dto/search-listings.dto';
import { IndexRelease, targets } from '../src/search/index-release';

async function main() {
  // This test creates records and moves aliases. Use disposable services only.
  assert.equal(
    process.env.DATABASE_URL,
    'postgresql://postgres@127.0.0.1:55461/b06_test',
  );
  assert.equal(process.env.ELASTICSEARCH_NODE, 'http://127.0.0.1:9216');
  const db = new PrismaService();
  const client = new Client({ node: process.env.ELASTICSEARCH_NODE });
  const es = new ElasticsearchService(client);
  const search = new SearchService(es, db);
  const indexer = new ListingsIndexer(es, db);
  const users = new UsersIndexer(es, db);
  const listings = () =>
    new ListingsService(
      db,
      undefined,
      undefined,
      undefined,
      undefined,
      indexer,
    );
  const pg = listings();
  const release = new IndexRelease(
    client,
    new ReindexListingsJob(db, indexer),
    new ReindexUsersJob(db, users),
  );
  const ids = (rows: { id?: string }[]) => rows.map((row) => row.id);
  try {
    if (process.argv[2] === 'seed') {
      assert.equal(await db.user.count(), 0);
      assert.equal(await db.listing.count(), 0);
      const category = await db.category.create({
        data: { name: 'Outdoors', slug: 'b06-bikes' },
      });
      const seller = await db.user.create({
        data: {
          email: 'private-marker@example.invalid',
          displayName: 'Test Cycles',
          phone: 'private-marker',
          passwordHash: 'private-marker',
          sellerProfile: {
            create: {
              status: 'APPROVED',
              formAnswers: { city: 'private-marker' },
              requestMetadata: { area: 'private-marker' },
            },
          },
        },
      });
      await db.user.createMany({
        data: [
          {
            displayName: 'Test Admin',
            role: 'ADMIN',
            email: 'admin@example.invalid',
          },
          {
            displayName: 'Test Closed',
            deactivatedAt: new Date(),
            email: 'closed@example.invalid',
          },
        ],
      });
      const base = {
        sellerId: seller.id,
        categoryId: category.id,
        title: 'Test Bicycle',
        price: 200,
        location: 'Dubai',
        description: 'Compact frame',
        attributes: {
          brand: 'Test',
          email: 'private-marker',
          phone: 'private-marker',
          internalNote: 'private-marker',
        },
        status: ListingStatus.ACTIVE,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      };
      await db.listing.createMany({
        data: [
          { ...base, id: 'a', title: 'Test Bicycle Red' },
          { ...base, id: 'b', title: 'Test Bicycle Green' },
          {
            ...base,
            id: 'c',
            title: 'Test Bicycle Blue',
            price: 100,
            createdAt: new Date('2026-02-01T00:00:00Z'),
          },
          { ...base, id: 'past', expiresAt: new Date(0) },
          { ...base, id: 'unpaid', listingPaymentMode: 'PAID' },
          ...Object.values(ListingStatus)
            .filter((s) => s !== 'ACTIVE')
            .map((status) => ({
              ...base,
              id: status,
              status,
              title: 'private-marker',
            })),
        ],
      });
      console.log('Seeded isolated PostgreSQL fixtures');
      return;
    }
    const info = await client.info();
    assert.equal(info.cluster_name, 'b06-local');
    assert.equal(info.version.number, '8.19.1');
    async function check(version: string) {
      for (const { index, alias } of targets(version)) {
        assert.deepEqual(
          Object.keys(await client.indices.getAlias({ name: alias })),
          [index],
        );
        const docs = await client.search({ index: alias, size: 100 });
        assert(!JSON.stringify(docs.hits.hits).includes('private-marker'));
      }
      for (const [sort, sortBy] of [
        ['newest', SearchListingsSortBy.NEWEST],
        ['price_asc', SearchListingsSortBy.PRICE_LOW],
        ['price_desc', SearchListingsSortBy.PRICE_HIGH],
      ] as const) {
        const sql = await pg.findAll({
          search: 'Bicycle',
          sort,
          minPrice: 100,
          maxPrice: 200,
          includeAnalytics: false,
          includeSellerRatings: false,
        });
        const result = await search.searchListings({
          q: 'Bicycle',
          sortBy,
          minPrice: 100,
          maxPrice: 200,
        });
        assert.equal(sql.length, 3);
        assert.deepEqual(ids(result.data), ids(sql));
        console.log(version, sort, ids(sql));
      }
      const sql = await pg.findAll({ search: 'Bicy', sort: 'newest' });
      const suggestions = await search.autocomplete({
        q: 'Bicy',
        type: AutocompleteType.LISTINGS,
      });
      assert.deepEqual(ids(suggestions.data).sort(), ids(sql).sort());
      const people = await db.user.findMany({
        where: {
          deactivatedAt: null,
          role: 'USER',
          displayName: { startsWith: 'Test' },
        },
      });
      assert.deepEqual(
        ids((await search.searchUsers({ q: 'Test' })).data),
        ids(people),
      );
      assert.deepEqual(
        ids(
          (
            await search.autocomplete({
              q: 'Tes',
              type: AutocompleteType.USERS,
            })
          ).data,
        ),
        ids(people),
      );
      console.log(
        version,
        'public sources, aliases, listing and user autocomplete passed',
      );
    }
    await release.verify('v1');
    await check('v1');
    await release.prepare('v2');
    await release.switch('v1', 'v2');
    await check('v2');
    await release.switch('v2', 'v1');
    await check('v1');
    console.log('Rollback passed');
    const seller = await db.user.findFirstOrThrow({
      where: { role: 'USER', deactivatedAt: null },
    });
    await pg.update({ id: seller.id, role: 'ADMIN' }, 'a', {
      title: 'Orchid frame',
    });
    const suggest = async (q: string) =>
      ids(
        (await search.autocomplete({ q, type: AutocompleteType.LISTINGS }))
          .data,
      ).sort();
    assert.deepEqual(await suggest('Orch'), ['a']);
    assert.deepEqual(await suggest('Bicy'), ['b', 'c']);
    assert.deepEqual(ids((await search.searchListings({ q: 'Orchid' })).data), [
      'a',
    ]);
    await assert.rejects(release.switch('v1', 'v2'), /stale document/);
    await pg.remove(seller, 'b');
    assert.equal(
      await client.exists({ index: 'listings_current', id: 'b' }),
      false,
    );
    await db.listing.update({
      where: { id: 'c' },
      data: { expiresAt: new Date(0) },
    });
    assert.deepEqual(await suggest('Bicy'), []);
    await listings().findAll({ sort: 'newest' });
    assert.equal(
      await client.exists({ index: 'listings_current', id: 'c' }),
      false,
    );
    assert.deepEqual(
      ids((await search.searchListings({ q: 'Bicycle' })).data),
      [],
    );
    await db.user.update({
      where: { id: seller.id },
      data: { deactivatedAt: new Date() },
    });
    assert.deepEqual((await search.searchUsers({ q: 'Test' })).data, []);
    assert.deepEqual(
      (await search.autocomplete({ q: 'Tes', type: AutocompleteType.USERS }))
        .data,
      [],
    );
    await users.indexUser(seller);
    assert.equal(
      await client.exists({ index: 'users_current', id: seller.id }),
      false,
    );
    console.log(
      'PASS edits, stale target refusal, removal, expiry and deactivation',
    );
  } finally {
    await client.close();
    await db.$disconnect();
  }
}
void main().catch((error: Error) => {
  console.error(error);
  process.exitCode = 1;
});
