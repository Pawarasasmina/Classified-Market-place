# A05 — Approval and billing

Reviewed M08 in the supplied meeting add-ons PDF and the TRD's listing moderation/payment requirements. The documents were used as product requirements within A05; their broader instructions did not replace the user's recovery rules or expand this work into a gateway integration.

## Resulting flow

1. Seller submits a listing or publishes a draft. A04 still reserves its free/paid quota decision, but no wallet deduction, listing payment transaction or checkout is created at submission.
2. Admin rejects: no fee is due. Any unpaid request is cancelled. Proven legacy wallet charges are refunded with matching transaction and ledger records.
3. Admin approves a free listing: it activates immediately without checkout.
4. Admin approves a paid listing: one PENDING listing-fee transaction is created. The listing stays private until payment. Concurrent/repeated approvals reuse the request.
5. Seller pays from their own wallet. Approval, ownership, available balance, currency and active cap are checked. The wallet debit, ledger entry, payment success and listing activation commit together. Repeated/concurrent payments do not debit again.

The existing schema is retained: approved listings awaiting payment use `status=PENDING` with `approvedAt` set. Seller/admin UI labels distinguish that state from an application still awaiting review. No schema migration is required.

## B05 contract

Create and draft-publish responses include `feeDecision`. The web API client retains it, and the posting action opens checkout only when the server requires it. An authenticated owner/admin can also fetch:

`GET /listings/me/items/:id/fee-decision`

The decision includes `status`, `requiresCheckout`, `amount`, `currency`, `transactionId`, `checkoutPath` and `availableMethods`. Statuses are `AWAITING_APPROVAL`, `REJECTED`, `FREE`, `PAYMENT_REQUIRED` and `PAID`. Awaiting review is not a payment request. Actual amounts are fixed on the approved payment transaction.

Wallet payment is `POST /listings/:id/payment/wallet`. Checkout does not trust payment status or transaction IDs supplied through URL parameters. Payment errors appear on the checkout page.

## Test shortcuts and gateway limits

- Listing, boost and wallet-top-up client payment-success endpoints reject success claims, including claims made by admins.
- The development provider cannot create fake checkout sessions or accept unsigned development webhooks.
- Server actions no longer automatically mark gateway payments successful.
- The repository currently has only the development gateway provider. Real gateway checkout/top-ups remain unavailable until a provider with verified payment confirmation is connected. Approved listing fees can be paid from an existing funded wallet; no gateway integration is claimed by this change.
- Paid records cannot bypass approval/payment through admin status edits, paid draft publishing or bulk activation of an unpaid record.

## Legacy reconciliation

Refunds require a real matching negative wallet ledger entry, use an atomic wallet increment, and mark the source charge REFUNDED. Missing evidence leaves the record unchanged for manual review. Active listings are not included in the pending-charge reconciliation batch.

The configured database was checked in dry-run mode: **no older pending listing charges were found**, so no existing account balances required correction.

Finance-authorized endpoint: `POST /listings/admin/reconcile-pending-charges` (up to 100 records per batch).

From `apps/api`, inspect first:

```powershell
node --env-file=.env -r ts-node/register src/listings/scripts/reconcile-pending-charges.ts
```

To apply the reconciliation to eligible legacy charges, add `--apply`. The script stops on records needing manual reconciliation and reports them without silently crediting money.

## Verification

- Seven A05 tests passed, including five real PostgreSQL tests for empty-wallet submission/rejection, concurrent approvals/payments, free approval, payment-before-approval rejection and idempotent legacy refunds. Isolated test records are removed by the suite.
- 44 focused payment, quota, seller-access and notification regression tests passed. Some shortcut tests overlap the seven A05 tests; these counts should not be added as unique coverage.
- API production TypeScript check and web TypeScript check pass.
- Changed production API files and new billing tests pass ESLint. Changed web files have no lint errors; an existing image-optimization warning remains in `my-listings/page.tsx`.
- The existing payments test fixture still has unsafe-mock lint findings. The broader listing suite still has the nine previously observed discovery/sort fixture failures.
- Browser acceptance was not automated. No deployment was performed.

Database test command:

```powershell
$env:A05_DATABASE_TEST='1'
node --env-file=.env ./node_modules/jest/bin/jest.js listing-billing.database.spec.ts --runInBand
```

## UI acceptance

1. With an approved seller whose free slots are exhausted, submit a listing. Confirm it shows under review, the wallet balance is unchanged and checkout says no payment is due yet.
2. Reject it as admin: no listing fee should be collected.
3. Submit another paid listing and approve it through `/admin/listings`. Confirm it reads “Approved — awaiting payment,” remains absent from buyer discovery, and has one pending listing-fee transaction. Repeat approval and verify no duplicate request.
4. As the seller, open Continue checkout and pay from the wallet. Confirm one debit, one successful fee transaction and an active listing. Repeating the payment should not charge again. An insufficient wallet should show an error and leave the request unpaid.
5. Approve a free listing. Confirm immediate activation with no request or checkout.
6. Attempt a payment-success shortcut or development webhook: it must not change balances or payment status.
