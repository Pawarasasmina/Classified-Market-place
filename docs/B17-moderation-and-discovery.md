# Listing review and discovery

## Deployment

Use the existing project database with the B16 schema. From apps/api run `npm run db:deploy` and `npm run db:generate` before starting the updated API. The migration adds ListingReviewEvent and indexes. It leaves existing listings and decisions in place. A fresh database requires the project baseline because the earliest historical migration references a pre-existing Listing table.

No new provider credentials or background services are needed. Existing media upload restrictions still apply. New listing photos receive an exact hash and a 64-bit difference hash after image cleaning. For previous local uploads, mount the original directory and run `npm run media:fingerprint` to preview eligible files, then `npm run media:fingerprint -- --apply` to add missing fingerprints. The script skips unavailable or nonstandard files and preserves other metadata. It never downloads remote URLs. Images without a fingerprint match by URL only.

## Moderator workflow

Open Admin → Listings → Risk review & appeals. Pending ads are assessed on demand and again before approval or rejection. The queue handles 12 at a time, oldest submissions first and higher scores first within the page. Existing direct staff publication and import permissions remain unchanged. The duplicate check reads eligible listings in batches of 250. Benchmark the queue on large catalogs before rollout.

Admins can configure restricted phrases and signal weights. A weight of zero disables a rule. The initial thresholds are 30 for flagged and 80 for urgent. Both require a recorded reason and the current listing version. A flag does not establish wrongdoing. Shared photos and common templates can match legitimate ads. These rules do not classify the subject of a photograph.

Use the optional decision label only when confident. The false alert percentage uses explicitly labeled decisions. The most recent 20 events appear in the sidebar. Approval uses the existing seller, capacity, payment and notification paths. Rejected sellers can appeal once per submission from My listings. An appeal returns the ad to private review and rechecks seller limits. A material edit creates a new submission.

## Prices and discovery

The Sell price step compares AED asking prices against up to 500 recent public listings in the category, excluding the seller. Available identity fields, title similarity, mileage and location narrow the comparison. The range is the middle 50% after outlier trimming. At least eight ads from four other sellers are required. The estimate is hidden when the upper quartile exceeds three times the lower quartile.

Signed-in listing views now retain the viewer ID in ListingView. Recent views, favorites and saved search matches inform recommendations. Trending uses seven days of views and saves among up to 400 recent public ads. Local popularity uses a previously viewed or saved location. A detail page can show lower prices, other items from the seller and co-viewed listings. Co-viewing requires five distinct signed-in viewers in 30 days. Public visibility is checked again when fetching cards.

Run `npm test -- listing-signals --runInBand` in apps/api for the signal tests.

## Local acceptance checks

Tested on isolated PostgreSQL with the pre-change Prisma schema and the review migration. Prisma reported no schema difference afterward. The API ran with email and Elasticsearch disabled. The synthetic test data was separate from the application database.

- A payment request and unusual price produced 55 points. Approval without an explicit review and approval against an outdated listing version both failed. A buyer could neither open the pending listing nor read the staff queue.
- Chrome at 390 px completed rejection, seller appeal and approval. The ad became publicly accessible after approval. Separate requests verified that another seller could not appeal and a second appeal of the same submission failed.
- Two synthetic local photos at different resolutions were fingerprinted and matched across sellers. This verifies the matching path on a small sample.
- Ten comparable ads produced a median of AED 965. The Sell wizard showed a price of AED 1,000 as 4% above that median. The home page showed personalized, trending and recent items. The detail page showed lower prices and co-viewed items.

Before using the default weights for operational decisions, label a representative sample and review false alerts. No production accuracy or large-catalog latency measurement was performed.
