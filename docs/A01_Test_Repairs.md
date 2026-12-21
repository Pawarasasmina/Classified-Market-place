# A01 — Pilot test repairs

Implemented on `Neth-classified`, based on `3e4fe0c`.

## Requirements checked

- `Classified_Marketplace_TRD (2).docx`, section 16.2: strict TypeScript and service/integration testing. Email and reporting requirements provide the context for the existing service checks.
- `Marketplace_Meeting_Addons_Summary.pdf`, items 4–7, 16, 28 and 39: seller privileges, quotas and prices are admin-controlled. Items 34–35 require reports and seller balances; item 37 covers seller decision notifications.

Neither document specifies the current UTC month boundary or which historical listing statuses consume quota. This task preserves the existing policy and repairs its stale fixture; it does not introduce a new quota or payment policy. Category-specific quota enforcement and approve-before-payment implementation are separate work.

## Repairs

- Mail: align the missing-host assertion with the current error; reset transport mocks between tests. Cover explicit disable with credentials, automatic SMTP-alias configuration, missing credentials and placeholders. Configuration comes from an in-memory ConfigService mock; no live email is sent.
- Admin users: provide listing, conversation-participant and message statistics mocks. Check returned statistics, password exclusion, one notification for a tier change, no notice for unchanged/unrelated edits and rejection of unknown users.
- Reports: declare existing `listing.count`, `listing.findMany` and `listing.groupBy` mocks in the fixture type. This resolves all seven original report diagnostics plus the excess-property diagnostic revealed after declaring the first two methods.
- Monthly quota: freeze the clock locally and restore real timers afterward. Assert the existing monthly UTC/status query, seller-policy precedence over legacy settings, month/year boundaries and updated configured allowances/fees.

Only four test files changed; production services, schema, environment values and customer data are unchanged. All fixtures are synthetic and service dependencies are mocked. No database connections or resets are required by these tests.

## Verification

Commands run from `apps/api`:

```powershell
node node_modules/jest/bin/jest.js --runInBand --silent --runTestsByPath src/mail/mail.service.spec.ts src/users/users.service.spec.ts src/reports/reports.service.spec.ts
node node_modules/jest/bin/jest.js --runInBand --silent --runTestsByPath src/listings/listings.service.spec.ts --testNamePattern="monthly free listing quota"
.\node_modules\.bin\tsc.cmd --noEmit --incremental false
.\node_modules\.bin\tsc.cmd -p tsconfig.build.json --noEmit --incremental false
```

- Mail, user and report suites: **34 tests pass**.
- Monthly quota group: **5 tests pass**; the name-filtered run excludes other listing cases. The subsequent full run exercises them.
- Full API run: **242 pass, 10 fail**, compared with 227 pass / 14 fail before A01. Eleven meaningful regression cases were added. Remaining failures are the same nine ranking cases and one boost lifecycle fixture, outside A01.
- Full API TypeScript: report diagnostics resolved; **three pre-existing messaging spec diagnostics remain** (decrypt mock signature and optional message assertions).
- Production API TypeScript: pass. Formatting check on all four modified files: pass. `git diff --check`: pass.

Machine-readable full-suite evidence: `docs/A01-test-results.json`.

A01 acceptance criteria are met. The full repository is not yet green; ranking, boost setup and messaging type repairs still require their own follow-up work. No commit or push was performed.
