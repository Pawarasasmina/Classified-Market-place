# B09 · Listing boosts

The API uses the existing Boost, BoostPackage, BoostPackageCategory, Transaction, WalletLedger and MarketplaceSetting tables. No schema migration is required.

## Operating rules

- Configure packages and ranking weights under /admin/boost-packages. Use a distinct slug per package. For equal placement and duration, a listing's direct category takes precedence over its parent, then global availability. Admin prices support two decimal places. One day is 24 hours.
- Top listing, category top and category priority share a pool per listing category. The initial limit is three. Change it under /admin/boosts. Reducing capacity leaves existing campaigns intact. Other placements run without a slot limit.
- Pending gateway orders reserve no slot. Only a successful BOOST_PURCHASE qualifies for placement. SCHEDULED with a successful payment means a future start or queue. The scheduler processes eligible orders by start time, creation time and ID. Each gets its full purchased window at activation. The default sweep interval is 60 seconds. Manual expiry also runs the queue immediately. Ending early does not refund the payment.
- Wallet purchases use an atomic balance update, successful transaction and debit. The configured gateway in this repository is DevPaymentProvider. Test checkout and its success/failure controls are development only. Production gateway use depends on a verified A08/A14 provider. Leave development transactions out of production data.
- /admin/reports/boost-revenue uses the transaction creation date, currency (AED by default) and current status. Wallet reconciliation compares successful wallet purchases with their signed BOOST_PURCHASE debits. The latest rows limit does not truncate package or placement totals. Expiry preserves revenue. Failed, cancelled, pending and refunded amounts do not count toward successful sales.
- Listing queries check paid status and the active window. Search index updates are best effort after commit. Use the B06 reindex procedure if Elasticsearch is unavailable during a transition.

## Manual check

1. Use a local test database with an approved seller, a funded AED wallet and three active listings in one category. Sign in as an admin in a separate browser profile.
2. Create a global Top listing package for one day and a second Top listing package for the same duration restricted to the category at AED 12.34. Set its category limit to one.
3. In My listings, open **Promote ad** and verify the category package replaces the global price. Choose Gateway, continue to checkout and simulate failure. Check purchase history and public search. The ad should have no promotion or wallet debit.
4. Purchase the same package for two listings using the wallet. Verify the balance preview before confirming each payment. Check a single live placement and one paid waiting campaign in both dashboards. Refresh. Each purchase has one debit. The first listing should appear promoted in recommended results.
5. In Promotion manager, choose End early and confirm. The waiting listing should take the slot immediately with a full day remaining. The original ad should lose its badge. Check a successful development checkout on the third ad and let the next active window expire to verify automatic release.
6. For this isolated run the AED report should show AED 24.68 in wallet debits, AED 12.34 in test gateway revenue, AED 37.02 total and zero ledger difference. Check a different currency separately. Repeat with Highlighted listing to check the card outline.

## Automated check

From apps/api run `npm test -- boosts payments.service reports.service listings.service --runInBand`. For the real database scenario set DATABASE_URL and B09_TEST_DATABASE_URL to the same **disposable loopback PostgreSQL database** with the current Prisma schema. Run `node -r ts-node/register test/b09-live.ts`. The test creates fixtures and advances the scheduler across the whole test database. Never run it against shared data.
