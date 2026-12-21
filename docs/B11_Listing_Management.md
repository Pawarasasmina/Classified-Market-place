# B11 pilot listing management

This follows the TRD listing lifecycle, the meeting add-ons on category rules and payment after approval, and the A04, A07 and B05 project notes.

## Deployment

Apply pending Prisma migrations in order, including `20261221120000_b08_seller_alerts` and `20261221130000_b11_listing_renewal`, before starting the updated API. Regenerate the Prisma client and rebuild the API and web app. The nullable `Listing.feeCycleStartedAt` column keeps existing receipts intact. No WhatsApp configuration is needed for these checks.

## Rules

- The owner and staff with `LISTINGS_MODERATE` can edit submitted listings. Read access and priority management alone do not grant editing rights.
- Submitting any listing content for review includes title, description, price, currency, location, coordinates, category, attributes or photos. The API treats a supplied content field as a review submission even if the value is unchanged. This applies to seller, staff and CSV edits.
- Pause hides an active ad. The seller can resubmit a paused ad or renew an expired one using the same listing ID. Staff can still resume an unexpired paused ad with its existing expiry through moderation.
- Renewal and category changes start a new fee cycle. Previous payments cannot satisfy a new cycle. The seller's current A04 limits and free allowance apply, excluding the same listing from counts. Approval publishes a free ad. A paid ad waits for payment after approval. The current category duration starts at publication.
- Sold and removed ads stay closed. Delete marks an ad deleted and hides it from My listings while preserving its history.
- Bulk moderation processes up to 50 selected IDs independently. Approval and rejection target pending ads. Pause targets active ads. A changed status or quota failure skips that row. CSV edits retain ownership and omitted photos. Eligible new free CSV rows keep the existing staff-approved publication path. New paid rows enter review.

## Manual pilot checks

Use a sandbox with two approved sellers, a moderator, a read-only staff account and a category with a known expiry period. Use sandbox wallet funds only.

1. Publish a free ad for seller A and check its expiry against the category duration. In My listings, pause it. Verify its public link is unavailable to seller B. Resubmit it and confirm it stays pending until approval.
2. Edit the price and photos as seller A. Verify the public ad disappears. Reject it with a reason, then use **Edit and resubmit**. Confirm the reason clears and the revised ad only appears after approval.
3. Open the same edit URL as seller B and read-only staff. Both should be denied. Edit as a moderator from Admin listings and verify the ad returns to pending under seller A.
4. Use an expired sandbox ad. Change the category duration and choose **Renew for review**. Retry from a stale tab. Verify one pending submission, the same ID, and a new expiry based on the current duration once published.
5. Repeat with no free allowance and a previously paid expired ad. Check that renewal makes no immediate debit. Approval should show an unpaid request. Pay from the sandbox wallet and check one new debit and publication. The old receipt should remain intact.
6. Select a mix of active and pending ads in Admin listings. Try **Approve pending** and **Pause active**. Check the result count and refresh the page. Try a seller at the active cap and ensure other eligible rows still succeed.
7. Import an existing ad by ID without photos. Check its photos remain and it returns to review. Try a different owner, a deleted ID and a seller at the pending limit. Check the row errors and verify the originals remain unchanged.
8. Mark a test ad sold. Check that editing and renewal are unavailable. Confirm deletion and verify it disappears from My listings and remains inaccessible publicly.

## Automated checks

From `apps/api`, point `DATABASE_URL` at a disposable, migrated PostgreSQL database on `127.0.0.1`. The B11 spec uses real database transactions and a controlled seller policy fixture. Enable the separate A04 suite for its quota coverage.

```powershell
$env:B11_DATABASE_TEST = '1'
$env:A04_DATABASE_TEST = '1'
node node_modules/jest/bin/jest.js --runInBand
node node_modules/jest/bin/jest.js --runInBand --config test/jest-e2e.json listings.e2e-spec.ts
```
