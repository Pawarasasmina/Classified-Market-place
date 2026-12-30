# Marketplace phases 8–15

## Rollout

From apps/api run `npm run db:deploy` then `npm run db:generate` before rebuilding the API and web app. The PostgreSQL migration 20261229140000_listing_price_history adds a table, index and trigger. It takes a snapshot of eligible live prices at migration time. No earlier dates or edits are reconstructed. A schema push alone omits the trigger.

## Customer and seller checks

- Change the header language to Arabic, Urdu or Hindi. The language cookie persists for a year. Arabic and Urdu set the document direction to RTL. The local dictionary covers core marketplace labels. Some explanatory text, errors, operations pages and dynamic categories remain in English. User content stays as entered.
- Add up to four listings from home, search or a detail page. Open Compare in the header. The list persists in this browser. A shared comparison URL carries public IDs only. Toggle Differences only or remove a column.
- On a listing, open Price history. The graph plots the last 60 published changes in sequence for the current currency. Expand Details for UTC timestamps. Unpublished edits are skipped. Identical consecutive amounts are stored once.
- Open Sell or My listings to see the advisory quality checklist. A title of 15 characters earns 15 points, a description of 80 earns 25, three photos earn 25, a positive asking price earns 15, location earns 10 and category completeness earns 10. This score never blocks submission.
- Under My listings open Listing performance. Choose one ad or all ads and 7, 30 or 90 UTC calendar days. Totals compare with the preceding equal period. Today is partial. Boosted views are a subset of views. Saves are currently retained bookmarks. Inquiries count conversations started, and offers count incoming offer messages still present.

## Moderation and performance

Open Moderation analytics from Risk review. The API checks LISTINGS_MODERATE. Decisions count events and one event can include multiple signals. The account list shows up to 20 sellers with a confirmed violation or at least two open reports during the window. This queue supports manual investigation and imposes no automatic penalties.

Recommendation filters use an ID index for the candidate pool. Moderation groups recent events before joining listings. Price history loads independently of the rest of the listing. Comparison fetches at most four listings concurrently.

## Browser regression

The marketplace-browser workflow runs on pull requests and manual dispatch. It starts disposable PostgreSQL on port 55917, the API on 3817 and production Next.js on 3818. It builds the pre-history schema from the current Prisma schema and applies the price migration. See the workflow for environment settings. Use only an isolated test database. The test creates synthetic sessions, listings and uploads and leaves them in that disposable environment.

With these services running, run `npm ci` then `npm test` in tests/browser with Chrome installed. Browser requests are limited to the local web and API origins. The camera uses Chrome's test device. A failed run writes failure.zip for the Playwright trace viewer. Treat the trace as sensitive because it can contain test session cookies.
