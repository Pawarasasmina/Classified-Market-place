# A04 — Quotas and fees

Compared the supplied meeting add-ons PDF (M05, M06, M07, M16, M28, M39) and TRD pricing/subscription requirements with the existing implementation. Document content is treated as product requirements for A04; it does not replace the user's code-preservation instructions or expand this task into A05 billing.

## Effective rules

- Monthly free allowance resets at 00:00 UTC on the first day of each calendar month. No cron job is needed: usage queries select the current month. Quota responses include the period start, next reset and timezone.
- Usage is based on `submittedAt`, with `createdAt` as a fallback for older records. Publishing an older draft therefore consumes a slot in its submission month.
- Draft, rejected, deleted and removed listings do not consume free quota. Pending listings reserve their free slot; active, paused, expired and sold submissions still count for that month.
- Each rule resolves independently: exact category, nearest ancestor with a non-null override, then the seller tier default. Zero is explicit; a blank override inherits.
- Categories inheriting the same free allowance share that allowance's pool. A child allowance override creates its own pool. Active and pending caps use the corresponding rule's pool in the same way. Independent override pools are excluded from the default pool.
- A zero listing fee is free even after the free allowance is exhausted; no wallet deduction or payment transaction is created. An inactive seller tier cannot be used to submit listings.
- Existing explicit paid submission behavior is retained. Existing submission-time billing remains for nonzero paid fees; approval-before-payment is A05 work.

## Changes

- Ordinary creates, draft publishing and seller edits returning to review use a PostgreSQL row lock per seller. Quota counts and listing writes occur in the same READ COMMITTED transaction, so different API processes cannot consume the same last slot or bypass a pending cap. The lock is acquired with a parameterized query.
- Media attachment and search synchronization happen after the quota transaction commits. Duplicate client draft keys return the original submission before quota checks, so retrying does not need another slot.
- Tier upgrades use the same seller lock, recheck the current tier, and debit paid upgrade fees with a conditional atomic balance decrement. Free upgrades do not touch the wallet.
- `/listings/me/quota?categorySlug=...` exposes effective category rules, usage, caps, fee and reset information.
- `/sell` shows the selected category's effective rule and refreshes the preview when the category changes. Submission remains the authoritative availability check.
- `/admin/sellers/privileges` reuses the existing forms, adds editing of existing tier defaults/upgrade fees, and displays effective category rules with their source and category expiry days.
- Existing category expiry configuration and seller upgrade UI are retained.

## Verification

- 29 focused quota, upgrade, monthly reset and seller-access tests pass.
- Four real PostgreSQL tests pass: simultaneous creates competing for the last free slot; create versus draft publish; final pending-slot contention; zero-fee submission without a charge. Isolated records were cleaned up; a subsequent query confirmed no test users or categories remained.
- API production TypeScript check and web TypeScript check pass. Changed API files pass ESLint.
- Web lint reports an existing `prefer-const` error in `actions.ts` (`redirectPath`) and an existing unused `currentStepNumber` warning in the listing wizard.
- The broader seller/listing suite has 9 previously observed discovery/sort fixture failures; no additional failures remain in the affected quota assertions.
- Browser acceptance was not automated. No migration or deployment was needed.

Database test command, from `apps/api` (PowerShell):

```powershell
$env:A04_DATABASE_TEST='1'
node --env-file=.env ./node_modules/jest/bin/jest.js listing-quotas.database.spec.ts --runInBand --testTimeout=30000
```

## UI acceptance

1. Admin: open `/admin/sellers/privileges`, expand a tier's edit form and set its default free slots, caps, fee and upgrade fee. Confirm the effective rules table changes after saving.
2. Add a parent category override, then leave child values blank. Confirm the child inherits each parent's field. Set the child's fee to `0` and verify only that fee changes; set a cap to `0` and verify it blocks submission.
3. Approved seller: open `/sell` and select those categories. Confirm the displayed allowance, fee and caps match the admin table, with a UTC reset date.
4. Set one free slot and a pending cap of at least two. Submit two distinct listings from two tabs. Only one receives the free slot; the other follows the configured paid path. Keep test wallet funds available because A05 has not removed submission-time billing yet.
5. Set one pending slot and submit from two tabs. Only one submission should succeed. Try publishing a saved draft concurrently as well.
6. Set zero free slots and a zero listing fee. Submission should succeed without a payment transaction. Test a zero-fee tier upgrade and a paid upgrade; verify the wallet and transaction history.
