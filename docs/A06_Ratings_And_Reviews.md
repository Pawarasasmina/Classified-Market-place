# A06 — Ratings and reviews

Reviewed M22, M23, M24, M25 and M33 in the supplied meeting add-ons PDF and the TRD reputation/moderation requirements. The documents supplied product requirements for A06; they did not replace the user's recovery rules or authorize unrelated architecture changes.

## Eligibility and one-rating rule

- A buyer must have a qualifying B07 conversation for the exact listing, containing both buyer and seller as participants.
- Evidence is either a buyer offer accepted by the seller, or a non-deleted buyer message and seller reply in that conversation. System messages, views, saved items, empty conversations and one-sided messages alone do not qualify.
- Self-ratings and staff ratings remain blocked. The backend checks eligibility on writes, and the listing UI requests the same eligibility decision.
- The existing database unique key is retained: one row per buyer/listing. Repeated submissions and edits reuse it. Concurrent mutations and summary updates are serialized by seller using the existing database lock.
- The app has no goods-purchase/order record model. Platform listing fees, boost purchases and wallet transactions are never treated as proof of purchasing an item. This pilot supports the B07 interaction path; a future purchase integration must supply trustworthy buyer/listing/seller purchase evidence.

## Editing, withdrawal and moderation

- New written reviews are pending. New eligible star-only ratings retain the existing automatic-approval behavior.
- Changes to an existing rating's stars or review return it to pending moderation. An unchanged resubmission preserves its status.
- A buyer withdrawal clears the text and hides the existing row. It does not free the unique key for a replacement rating. Explicit resubmission of withdrawn feedback returns to pending.
- Admin removal clears the text and hides the retained rating. Hidden/rejected feedback cannot become automatically approved by removing its text.
- Admin moderation now supports star-only rows as well as written reviews. Approval rechecks interaction evidence.
- The existing admin review form submits the revision it displayed. If the review changed meanwhile, moderation rejects the stale decision and asks for a reload.

## Privacy and totals

- Only APPROVED rows contribute stars, average rating, rating count, written-review count and the existing reputation calculation. Pending, hidden and rejected rows contribute nothing.
- Rating writes, moderation, withdrawals and reputation updates commit in the same transaction.
- Seller summaries and listing-card summaries derive averages and both counts from one approved-only aggregate. Reports and user reindexing also filter out unapproved ratings.
- Public and seller-received review endpoints explicitly project public fields; internal moderation notes and moderator IDs are excluded. Authors retain access to their own feedback.
- Seller notifications contain a generic feedback update rather than review text or stars. Previously stored rating notifications are also redacted when read or marked read, so later moderation cannot leave content exposed through old notification metadata.
- User search responses load current approved-only rating totals from PostgreSQL instead of trusting stale Elasticsearch totals. The web review component also filters for approved content.

## Existing-data audit

The read-only audit found **0 existing ratings**, so no legacy rows needed hiding or reputation repair. An audit/reconciliation script is available for other environments:

```powershell
# Run from apps/api. Default is read-only.
node --env-file=.env -r ts-node/register src/ratings/scripts/reconcile-ratings.ts

# Hide approved rows without qualifying evidence and refresh seller summaries.
node --env-file=.env -r ts-node/register src/ratings/scripts/reconcile-ratings.ts --apply
```

Reconciliation retains the original rows for admin review and records its system origin. No schema migration is needed.

## Verification

- Five real PostgreSQL tests pass: eligibility/self/staff/one-sided prevention; accepted offers versus platform fees; concurrent submissions and summary totals; moderation/notification privacy; edits, withdrawal and stale moderation.
- 58 focused service/controller, notification, listing-summary, report and privacy regressions pass.
- API production and web TypeScript checks pass. Rating, eligibility, notification, listing and search sources plus new tests pass lint. The reports file retains existing unsafe-typing lint errors in unrelated export/formatting helpers; the approved-only aggregation changes pass the report regression tests.
- Browser acceptance was not automated. The previously observed unrelated discovery/sort fixture failures are outside this focused test run.

Database test command:

```powershell
$env:A06_DATABASE_TEST='1'
node --env-file=.env ./node_modules/jest/bin/jest.js ratings.database.spec.ts --runInBand
```

## UI acceptance

1. Sign in as an unrelated buyer and open an active listing. The page should explain that an interaction is required. A view, save or buyer-only message must not unlock rating.
2. Exchange listing messages with the seller, or submit an offer and have the seller accept it. Reload the listing: the rating form should now be available. Seller and staff accounts must not be able to rate it.
3. Submit a written review. The buyer should see pending status; another buyer, the seller review feed and public totals must not expose it yet.
4. Open `/admin/reviews` and approve it. Confirm the review and stars appear, and seller/listing summaries agree.
5. Hide or reject it. Confirm the text disappears from buyer and seller views, the rating/review totals and reputation decrease, and notifications contain no review text or stars.
6. Edit an approved review or its stars. It should return to pending. Removing the text from rejected feedback must not make its stars public.
7. Withdraw and resubmit feedback. It must reuse the same record and return to moderation. Try simultaneous submissions: there must still be one buyer/listing row.
8. Leave an admin review page open, edit the buyer's feedback elsewhere, then approve from the old admin page. It should ask the admin to reload.
