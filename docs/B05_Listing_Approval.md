# B05 pilot verification

Use an approved, phone-verified test seller, a separate admin session, and a signed-out browser. Use unique titles and test data. Check public visibility in search, on the seller profile and at `/listings/<id>`. A private listing should return HTTP 404 from the public API at `GET /listings/<id>`. Owners can still use My listings.

| Check | Steps | Expected result |
| --- | --- | --- |
| Draft and review | Save a draft, reopen it, then submit. | Draft and Pending stay private. Submission leaves the wallet unchanged. |
| Free approval | Use a seller with a free slot. Open the pending ad in two admin tabs at `/admin/listings`. Approve in both. | One publication, one approval notification, unchanged publication and expiry times on retry, and no listing fee. |
| Rejection | Reject a pending ad with a reason, then edit and submit as the seller. | The seller sees the reason. The edited listing requires another review. |
| Paid approval | Submit with the free allowance exhausted. Approve twice. | My listings shows Approved unpaid with one fee request. The ad stays private. Changing the checkout URL cannot publish it. |
| Withdrawal | Remove an approved unpaid ad, or reject it as admin. | Its pending request is cancelled. Late confirmation cannot publish it. |
| Verified payment | With A14 configured in a test environment, settle the approved request and replay the signed event. | One publication. The category lifetime starts at confirmation. A mismatched amount, currency or reference cannot publish. |
| Sold and removed | Mark an active test ad sold. Remove another. | Both disappear publicly and cannot be directly reactivated through approval. |
| Expiry | Use an isolated test fixture whose expiry time has just passed. Refresh public search and open the saved link immediately. | The ad is hidden even before the next expiry sweep. |

## Integration limits

A05 supplies the fee decision through the existing seller and category policy. Existing successful wallet receipts remain recognized. This change does not reconcile historical transactions.

A14 must supply a configured payment adapter. It must use the transaction ID for idempotent checkout creation, verify the signed event and return the verified provider reference, amount and currency. The development provider cannot settle listing fees. The automated payment tests use a simulated adapter.

## Automated checks

Run from `apps/api` after generating Prisma Client with the new status.

```powershell
node node_modules/jest/bin/jest.js --runInBand --testPathPatterns='listings.service.spec|payments.service.spec|listings-query.builder.spec|notifications.service.spec|users.service.spec'
node node_modules/jest/bin/jest.js --config test/jest-e2e.json --runInBand listings.e2e-spec.ts
node node_modules/jest/bin/jest.js --runInBand --testRegex='search.e2e-spec.ts$'
```
