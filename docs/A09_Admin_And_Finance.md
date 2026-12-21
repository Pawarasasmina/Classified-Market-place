# A09 — Revenue admin and finance (M26, M34)

Reviewed the exact attachments `D:\Downloads\Classified_Marketplace_TRD (2).docx` (Admin Panel §6.7 and RBAC requirements) and `D:\Downloads\Marketplace_Meeting_Addons_Summary.pdf` (M26 on page 2 and M34 on page 3), together with the existing report, boost, wallet, role and audit implementations. The documents are product requirements, not instructions overriding the user's request or recovery rules. Their later-phase revenue scope does not authorize activating paid features. Existing routes, role grants, financial records and report screens are preserved. No migration or deployment is required by these changes.

## Access and audit

- `requireSessionContext` now checks admin paths against the same permission map used by navigation, before page code loads its data. This covers seller configuration pages that previously rendered to restricted staff and relied on downstream API rejection. The most specific matching route determines permission; nested user pages inherit user access.
- API role guards remain authoritative. Reconciliation requires `TRANSACTIONS_READ`: ADMIN, FINANCE_MANAGER and ANALYST. Support, moderator, catalog, ordinary and unknown roles are denied. Existing `REPORTS_READ` access to the other report screens is retained; this change does not redefine the business role policy.
- Report email remains restricted to `REPORTS_EMAIL` (ADMIN and FINANCE_MANAGER). The audit interceptor now records report GETs, and the role guard records denied attempts before interceptors run. The existing audit service is shared through its global module so guard records persist. Query secrets and request bodies are not copied into denial records.
- Persisted report email summaries retain report type and delivery-enabled/accepted/rejected counts. A skipped email is distinguishable from a delivery attempt. Report rows are not copied into audit summaries. The existing audit writer remains best effort, with write failures logged.

## Financial corrections

- Monitoring and seller revenue count succeeded listing fees, boost purchases and seller upgrades. Wallet top-ups, refunds and administrative credits/debits/adjustments are not sales revenue. Seller upgrade revenue is retained separately in reconciliation.
- Existing report screens format summary money as AED; their monetary transaction/wallet queries now explicitly select AED instead of adding different currencies together. The reconciliation view is the place to compare all currencies independently. Listing item prices retain their own currency.
- Paid listing row payments use the same transaction date range as their summary. Boost financial breakdowns include linked payments in range even if the boost was created earlier. Package/placement/listing revenue is computed before applying the preview limit and each transaction contributes once even if legacy data has duplicate boost links.
- Decimal addition removes accumulated floating-point differences in existing listing/category/boost/wallet money sums. Report pages retain cents instead of rounding to whole currency units.
- Wallet row credits, debits, net movement and entry count now include every ledger entry in the selected range. Only the detailed preview is limited to ten entries. Previously the preview limit also truncated the financial totals. Revenue deltas, seller revenue sums and gateway splits also use decimal addition/subtraction.
- Boost reports expose attributed and unattributed revenue separately. An on-page notice identifies successful transaction revenue that lacks matching boost attribution. The successful transaction total is retained rather than silently reduced to fit linked boosts.
- Email forms pass the displayed report's explicit from/to bounds. They no longer move the time window when a user sends an email later. Email regenerates current status data in that fixed range; it is not an immutable historical snapshot.
- CSV exports preserve numeric values without display thousands separators and escape formula-like text. Negative decimal amounts remain numeric.
- Report email success requires acceptance of every requested recipient, with no rejection. Empty, partial or unrelated SMTP acceptance produces a failed request and failed audit result. The web message describes provider acceptance rather than promising final inbox delivery. Disabled delivery remains explicitly skipped.

## Reconciliation entry point

Web: `/admin/reports/reconciliation` (linked in admin navigation).

API: `GET /admin/reports/reconciliation?from=<ISO>&to=<ISO>`; default last 30 days, maximum 365-day range. Email uses the existing `POST /admin/reports/reconciliation/email` pattern.

The report reads transactions and wallet evidence in one PostgreSQL repeatable-read snapshot. It includes all matching transaction rows, exact two-decimal totals by currency, and seller/listing/category/provider revenue dimensions. Each dimension reconciles independently to its currency total. Missing listing attribution uses an explicit unattributed bucket. Account-level seller upgrades use a not-applicable listing/category bucket.

Checks flag missing or duplicate successful boost links, missing listing/category attribution for listing income, wallet net movements inconsistent with payment status, and ledger owner/currency mismatches. A separate wallet table compares current balances to all-time ledger sums, including manual adjustments, and shows any foreign-currency ledger evidence. No balances or transactions are repaired automatically.

The JSON download contains exactly the displayed report and its transaction evidence. A transaction CSV download now exports the same displayed evidence, including all records rather than a preview. Email JSON and CSV attachments use the existing service/builder; both web and email exports preserve transaction IDs, currency and exact decimal values. CSV column labels/order can differ, while the evidence values agree. PDF and email-body tables remain labeled previews; the JSON/CSV evidence contains the full reconciliation data. Refunded original charges are shown separately and contribute zero current succeeded revenue; refund transaction records are not counted as new income. These are transaction-creation-date reports using current status, not settlement-date accounting statements.

## Verification

- API production and web TypeScript checks pass.
- 77 focused report, reconciliation, role guard, audit, email DTO and Resend adapter tests pass. They cover exact decimals, currencies, refund/pending/failed handling, seller upgrade revenue, more than 200 records, duplicate/unattributed boost links, role denial, audit redaction, complete wallet totals, recipient acceptance and email attachment evidence.
- Eleven web source/component checks pass: every configured role's navigation/direct-path consistency, denial before page data access, CSV precision/escaping and complete snapshot downloads containing 301 transaction records.
- Four real PostgreSQL tests pass using 236 isolated transactions and a wallet containing 29 ledger entries: complete reconciliation and wallet evidence, category/listing/boost agreement, full wallet totals versus the ten-entry preview, and emailed attachment agreement with persisted records. All generated records are removed by the suite. Email delivery is mocked; no real email is sent.
- Changed production API files, new reconciliation tests and changed report web files pass ESLint. Existing controller/service test fixtures retain their prior loose-mock lint warnings; functional tests pass.
- Browser visual acceptance, live SMTP delivery, deployment and production-scale export/load testing were not performed. Reconciliation currently materializes the requested transaction evidence and all wallet balances; use bounded ranges for large datasets.

Run the database suite from `apps/api`:

```powershell
$env:A09_DATABASE_TEST='1'
node --env-file=.env node_modules/jest/bin/jest.js finance-reconciliation.database.spec.ts --runInBand
```

Manual acceptance: compare ADMIN/FINANCE_MANAGER/ANALYST versus SUPPORT on the reconciliation URL; try finance access to seller form and audit logs; verify denied API attempts in audit logs as ADMIN. Download a displayed reconciliation, email the same range using a test mailbox, and compare per-currency amounts and transaction IDs. Changing transaction status after displaying a report should be reflected when the email is regenerated. Confirm no manual adjustment or top-up is counted as revenue.

Web checks from `apps/web`: `node --test scripts/test-finance-exports.cjs scripts/test-account-session.cjs`.

API regression checks from `apps/api`: `node node_modules/jest/bin/jest.js reports.service.spec.ts finance-reconciliation.spec.ts reports.controller.spec.ts roles.guard.spec.ts audit-logs.interceptor.spec.ts send-admin-report-email.dto.spec.ts resend-delivery.spec.ts --runInBand`.
