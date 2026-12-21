# Classified Marketplace
## Two-developer development plan and remaining-work register

Prepared 16 December 2026. Reviewed checkout: `nethmi-dev-new`, commit `f3b2e9a`, after the safe fast-forward from `origin/main`.

Release direction: web pilot first, then mobile and advanced features, as selected by the project owner. This changes the release sequence of the original cross-platform MVP; it does not remove Android or iOS from the full roadmap.

This is an implementation plan based on the supplied 13-page handover, the repository requirements documents, current source inspection and local checks. Instructions inside source documents are treated as requirements and historical context, not as permission to modify systems. No application source, production database or deployment was changed for this review.

## 1. Recommendation and current position

The project has substantial web and API functionality. Finish and verify that work before adding more revenue or advanced trust features. The first release should be a controlled, free web pilot with real persistent photos, reliable search, moderated listings and two-account messaging. Keep real charging unavailable until approval, payment and activation follow one tested state machine.

The main gaps are quality failures, durable media storage, search ranking and quota correctness, release infrastructure, production-safe configuration, complete journey testing, and mobile implementation. Several later-roadmap screens already exist, but screens and database models do not establish production readiness.

### What already exists and should be preserved

- Next.js 16 / React 19 / TypeScript web application; NestJS 11 / Prisma 6 / PostgreSQL API; an Expo React Native mobile starter.
- Registration, login, email verification, reset, Google integration path, phone OTP, refresh tokens, session management and role guards.
- Seller applications, configurable profile forms, document requests, approvals, privileges, quotas, category fee overrides, badges and priority administration.
- Category trees and dynamic schemas; listing wizard, drafts, photos, seller inventory, status changes, favourites, public details, location/radius inputs and reporting.
- Conversations, Socket.IO chat, offers, read actions, typing/presence support, block/report controls and an encryption helper.
- Wallet accounts and ledger, transactions, paid listing and boost groundwork, in-app notifications, mail/SMS integration paths, admin reports and audit logs.
- Elasticsearch mappings, query builders, public search endpoints, aliases, reindex scripts and application indexing hooks. Web discovery still calls `/listings`.
- Listing photo fallback. It improves presentation when an image fails; it does not restore the original photo or make external sample URLs reliable.

Preserve the existing modules, folder conventions, APIs, validation and UI patterns. Make focused repairs and additive changes. Do not rewrite the application to match the original architecture diagram before proving a need.

### What this review does not certify

No full browser/device regression, live Elasticsearch cluster test, live SMS/email delivery, real payment test, production build, measured coverage, load test or external security review was completed here. External deployments and private infrastructure may contain work not visible in this checkout. Historical database inventory counts in the handover are not current production measurements.

## 2. Verified baseline and immediate blockers

The figures below are from the newly pulled checkout. They supersede the earlier review of `a9b1a9a`.

| Check | Current result | Meaning and required action |
|---|---|---|
| Web TypeScript | Pass | `tsc --noEmit --incremental false`. Build and browser tests remain separate gates. |
| API production TypeScript | Pass after generated types refreshed | `tsc -p tsconfig.build.json --noEmit --incremental false`; test files excluded. |
| API unit/integration Jest | 227 pass, 14 fail; 23 suites pass, 4 fail | Repair failures without deleting assertions or assuming every failure is a production defect. |
| API HTTP e2e Jest | 1 pass, 2 fail; 1 suite passes, 1 fails | Listing tests stop during dependency setup; they have not verified real posting. |
| Full API TypeScript | Fails with 10 diagnostics | Messaging/report mock types remain incorrect after refreshed types. The current search mocks use the corrected two-argument generic form. |
| Prisma client refresh | Engine replacement blocked by a Windows file lock | Generation refreshed enough types for production checking, but returned EPERM replacing the engine DLL. Stop only the identified API process during an agreed restart, regenerate cleanly, then verify runtime. |

### Failure register

- `src/listings/listings.service.spec.ts`: 10 failures involving monthly free quota, explicit price/newest order, filtered boosted/VIP ranking and tie-breaking. Freeze time, agree the business rules, inspect fixture fidelity and compare with an isolated PostgreSQL dataset before changing logic.
- `src/users/users.service.spec.ts`: 2 failures because admin statistics dependencies are absent from Prisma mocks. Add the collaborators and check that notifications fire only for intended changes.
- `src/boosts/boost-lifecycle.integration.spec.ts`: 1 failure because the fixture lacks seller-profile configuration. Use an approved seller and test purchase through expiry.
- `src/mail/mail.service.spec.ts`: 1 failure because the expected SMTP error text differs from the implementation. Test enabled, disabled and missing configuration with isolated environment values.
- `test/listings.e2e-spec.ts`: 2 tests fail because `PaymentsService` is absent from the test module. Supply all required collaborators, including the indexer and seller-profile dependencies, then verify valid and invalid submissions.
- Full typecheck follow-up: fix the messaging decrypt mock signature, optional `result.message` handling and report mocks missing `count` / `findMany`. Do not hide these errors by excluding more files.

All data-changing integration, migration and browser tests must use an isolated test database and synthetic accounts. The reviewed unit/HTTP suites use mocks. Do not reset or reseed a shared development database to make tests pass.

## 3. Scope decisions to close in the first week

| Decision | Proposed direction | Decision owner / dependency |
|---|---|---|
| First release | Controlled free web pilot; mobile follows | Already selected by project owner; record acceptance criteria. |
| Mobile framework | Retain Expo/React Native unless Flutter is explicitly required | Owner + Developer 2. TRD specifies Flutter; repository contains Expo. Do not build both. |
| Deployment shape | Keep modular Nest application initially; record a phased scaling decision | Developer 1 + owner. TRD microservices/gateway/mesh are not implemented merely by having modules. |
| Search strategy | Stabilize current search, validate ES, then controlled cutover | Both developers. Delivery plan allows MVP PostgreSQL full-text; TRD demands ES. Current contains matching is not proof of indexed full-text. |
| Listing payment order | Review first; approved paid listing waits for confirmed payment | Owner signs rules before R01. Define quota reservation and migration of already charged pending ads. |
| Upload limit | Pilot: retain 10 images / 5 MiB unless product changes it | Current constants. TRD asks 20 / 10 MB; delivery MVP asks 10. Align browser, API, proxy and storage. |
| Geography and currency | Confirm launch cities/country, AED or another currency, units and timezone | Owner. Do not infer Sri Lankan business scope from the developer's location. |
| Vendors and accounts | Select storage, hosting, transactional delivery and payment providers | Owner supplies accounts, domains, spending limits and test credentials through secret storage. |
| Trust rules | Define rating eligibility, seller suspension, mandatory documents and appeals | Owner + operations; distinguish seller badges from item verification. |
| Release exclusions | Hide incomplete paid paths, fake saved searches and sample inventory from customer claims | Both. Use explicit feature flags; preserve implementations for later completion. |

## 4. Two-developer responsibilities and working method

### Developer 1 — API, data and platform lead

Own NestJS services, Prisma migrations, quota/ranking rules, media storage, payments/ledger, search indexing, worker reliability, API security, CI deployment and operational runbooks. Publish stable REST/socket contracts and synthetic fixtures before Developer 2 integrates new flows. Review frontend access-control assumptions and money-related UI changes.

### Developer 2 — web, experience and mobile lead

Own Next.js customer/seller/admin journeys, loading/error states, responsive and accessible UI, browser automation, search integration, media UX, clear status labels, analytics instrumentation and the later mobile application. Review APIs from the client perspective and pair on high-risk state transitions.

### Shared ownership

Both review financial state changes, public visibility, permissions and schema migrations. Developer 1 owns server authorization; hiding a button in Developer 2's UI is insufficient. Both contribute tests within their feature work. The owner or an operations representative performs business UAT; neither developer can substitute for pricing and policy decisions.

- Use two-week sprints, small feature branches, daily integration and one demonstrated end-to-end increment per sprint.
- Limit work in progress to one main ticket per developer. Agree response fields, errors, role checks and examples before implementation.
- Protect the stable branch with build, typecheck, tests and review. Use reversible, backward-compatible migrations and feature flags for cutovers.
- Reserve roughly 2 days per developer per week for reviews, integration, testing, support and risk. Plan approximately 3 focused delivery days per developer per week: 6 team person-days per week.
- Estimates below are total engineering person-days, including feature tests and integration, not calendar days. A joint ticket has one total estimate, split between the developers. Initial ranges are planning estimates, not commitments.
- The TRD asks for two reviews including a senior reviewer. With only two developers, arrange a periodic external senior review or explicitly approve an adjusted review policy.

## 5. Prioritized work to finish for the web pilot

Priority P0 blocks any public pilot. P1 is required for the controlled pilot unless the owner records a limited-scope exception. P2 is a later phase. Type F means finish/repair existing functionality; N means build new capability; V means verify existing functionality. D1 and D2 refer to the leads above; the other developer reviews.

### P01 — Establish a reproducible baseline
P0 / F / Both / 2–3 days. Dependencies: none.

Confirm the main integration and generated Prisma client, lockfile install, isolated database, required environment variables and ports. Resolve the Windows engine file lock through a controlled API restart. Update stale startup documentation and the incomplete `.env.example` without including secrets. Done: a fresh checkout starts both apps, generates Prisma successfully and records test/build results without modifying shared data.

### P02 — Repair failing types and test scaffolding
P0 / F / D1 / 3–5 days. Depends on P01.

Repair messaging/report mock types; missing PaymentsService/indexer/seller dependencies; user statistics mocks; boost fixture; mail expectation. Run unit and HTTP suites. Done: infrastructure-related failures are closed and remaining business-rule failures have explicit reproductions. Never weaken assertions only to turn CI green.

### P03 — Settle quota and listing capacity rules
P0 / F / D1 / 3–5 days. Depends on P02 and owner policy.

Define monthly timezone boundary, eligible statuses, pending reservations, category inheritance, rejected/removed ads, tier changes and simultaneous last-slot submissions. Test transactional enforcement and repeated publish requests. Done: deterministic clock-based and real-database tests agree with seller/admin balances and cannot exceed a limit under concurrency.

### P04 — Repair ranking, filters and pagination correctness
P0 / F / D1 / 4–6 days. Depends on P02.

Apply customer filters before ranking; honour price/newest sorts, agreed boost/VIP ties, active/expiry/suspension eligibility and stable page boundaries. Profile queries and avoid fetching arbitrary large candidate sets for in-memory sorting. Done: the 10 listing-suite failures are resolved with approved rules and independent fixture evidence; repeated page requests have no missing or duplicated eligible items.

### P05 — Complete search and location UI behaviour
P1 / F / D2 / 3–5 days. Depends on P04 contract.

Validate category ancestry, URL persistence, browser back, GPS denial, manual location, radius edges, geocoding failures and no-match behaviour. Correct duplicated filter controls and category columns that place unrelated root categories beneath Motors when no children exist. Done: mobile/desktop search reflects the URL and never silently changes the requested category or invents inventory.

### P06 — Make customer photos durable
P0 / F+N / D1 / 4–6 days. Depends on storage decision.

Implement persistent object storage or an explicitly durable shared volume behind the existing adapter. Set a reachable HTTPS public URL. Inventory ListingImage/MediaAsset references, distinguish sample external images from owned originals, copy assets with checksum/rollback mapping and retain private identity documents separately. Done: a photo uploaded on one device survives restart/redeploy and loads on another; missing originals are restored or clearly flagged for re-upload.

### P07 — Finish upload and gallery recovery UX
P1 / F / D2 / 2–4 days. Depends on P06 contract.

Exercise size/type limits, compression, progress, retry, interrupted upload, primary photo, reorder, gallery swipe/zoom, deletion and fallback. Do not substitute a random sample photo for a customer's missing original. Done: the agreed 10-photo limit works consistently; failure leaves a recoverable draft and no broken card layout.

### P08 — Production-safe authentication and API safeguards
P0 / F+N / D1 / 4–6 days. Depends on P01.

Validate mandatory JWT/OTP/encryption secrets; forbid dev Google/OTP/link previews and mock payment completion in production; restrict HTTP and socket origins; audit refresh rotation/revocation, account suspension, route ownership and private seller documents. Add consistent shared/gateway throttling and safe errors. Done: the role matrix and negative tests pass; no public development bypass or secret is exposed.

### P09 — Complete identity and session journeys on web
P1 / F+V / D2 / 3–4 days. Depends on P08.

Test register, verification/resend, OTP retry/expiry, login, reset, Google, session expiry, remember-me, logout-all and return URLs. Validate real staging email/SMS and useful delivery errors with D1. Done: a new user can become posting-ready without developer assistance; revoked sessions lose access.

### P10 — Verify listing and seller lifecycle end to end
P0 / F+V / Both / 4–6 days. Depends on P03, P06, P08.

Cover seller application, documents, approval/rejection/resubmission/suspension; dynamic field validation; local/backend draft recovery; double submit; edit ownership; re-review after material edits; pause, sold, remove, renew and expiry. Done: public list, direct URL, seller inventory, notifications and ES projection agree on visibility. Free pilot cannot accidentally charge a wallet.

### P11 — Make chat and offers dependable
P1 / F+V / Both / 4–6 days. Depends on P08 and approved test listings.

Run buyer/seller sessions simultaneously. Verify delivery/acknowledgement, reconnect, unread/read, typing, online status, structured offers, attachments, blocked users, reports and deletion. Audit encryption key handling and retention. Done: messages and offers survive reload/reconnect; unrelated users cannot access a conversation; offline notification behaviour is honestly described.

### P12 — Finish admin and seller operational workflows
P1 / F+V / D2 / 3–5 days. Depends on P03, P10.

Check category/schema bulk tools, tier/fee controls, badge visibility, listing/review queues, seller documents, reasons/notes, permissions, reports/exports/email and audit trails. Reconcile totals against known fixtures. Make a single seller entry point expose quotas, status, documents, listings, balances and pending actions. Done: operations can moderate and investigate without database edits.

### P13 — Close rating eligibility and notification gaps
P1 / F+N / D1 / 3–5 days. Depends on owner trust rules and P11.

The rating write path checks listing state and self-rating but does not establish a qualifying interaction. Implement the agreed chat/sale eligibility rule or disable public ratings until it exists. Audit seller/listing decisions, fee requests, failures, top-ups, boosts and reviews against notification events. Done: unauthorized ratings are rejected; moderated text and summary counts agree; required pilot notices are persisted once.

### P14 — Remove misleading customer states
P1 / F / D2 / 2–3 days. Depends on pilot scope.

Expose genuine loading, empty, API unavailable and image unavailable states. Prevent category fallbacks from looking like live database success; hide placeholder saved searches and unfinished paid/boost/withdrawal paths through flags. Distinguish pending, rejected, approved-unpaid, active, verified and expired. Done: no sample, test or missing data is represented as real customer inventory or working functionality.

### P15 — Build CI and a repeatable staging release
P0 / N / D1 / 4–6 days. Depends on P01, P02, P08.

Add CI for install/generation/types/tests/build and read-only lint; the current API lint script uses `--fix`, so avoid unintended CI edits. Add deployment packaging, secret injection, migration preflight, health/readiness, TLS, backup/restore, rollback and basic metrics/logs/alerts. Done: stage from clean data and upgrade a prior schema; restore data and media; demonstrate rollback and named incident ownership.

### P16 — Browser regression, accessibility and performance baseline
P0 / N+V / D2 / 4–6 days. Depends on P05, P09–P12.

Automate critical buyer/seller/admin journeys, role denials and error recovery. Check narrow screens, keyboard, contrast, labels, touch targets, pagination and basic SEO metadata. Measure LCP and API/search/chat latency on a documented staging workload. Done: reproducible browser reports and agreed pilot budgets pass; defects have severity and owners.

### P17 — Complete the pilot operations pack
P1 / N / Both / 2–3 days. Depends on P12, P15.

Prepare terms/privacy/contact pages with owner-approved content, moderation and abuse escalation, support contact, data retention/deletion procedure, feedback intake, release notes and basic marketplace funnel events. Done: the owner accepts scope and operations can handle abuse, failed uploads and account requests. Legal policy content requires the owner's qualified review; developers implement the approved policy.

### P18 — Pilot release rehearsal and acceptance
P0 / V / Both / 3–4 days. Depends on P01–P17.

Demonstrate a verified approved seller posting a free ad, admin approval, a second user finding/saving it, chat/offer, mark sold and removal from discovery. Repeat after deployment; confirm photos, history and access controls. Test API outage and restore. Done: no unresolved critical/high launch defect, documented owner sign-off, feature flags and rollback ready.

Pilot estimate: 60–88 total person-days across P01–P18. At approximately 6 focused team days per week, plan 10–15 weeks and use a 12–16-week release window to absorb ownership imbalance and external account delays. Re-estimate after P01–P04; do not promise a date solely from elapsed sprint numbers.

## 6. First eight sprints — practical two-person assignment

Each sprint is two weeks. Tickets can overlap only after their contracts are agreed. Weekly capacity is a planning limit; do not assign both developers full-time to every joint ticket.

| Sprint | Developer 1 | Developer 2 | Demonstrable exit |
|---|---|---|---|
| 1 / weeks 1–2 | Baseline, mock/type repairs; quota/ranking reproduction | Baseline, release flags, search/identity journey inventory; UI defects | Reproducible failures, decision log, fresh startup, agreed contracts. |
| 2 / weeks 3–4 | Quota and ranking correctness; storage adapter start | Search/location behaviour; gallery/error handling | Correct fixed-fixture results and recoverable image UX. |
| 3 / weeks 5–6 | Durable storage migration; auth/security safeguards | Auth/verification/session UX; draft and listing recovery | New upload survives redeployment; secure posting journey. |
| 4 / weeks 7–8 | Listing/seller state and rating eligibility | Seller/admin workflow integration and clear status labels | One complete free moderation workflow with accurate quotas. |
| 5 / weeks 9–10 | Chat/offer hardening; notice event audit | Two-account chat/browser automation; admin reports | Reconnect/permissions tests and reconciled operator views. |
| 6 / weeks 11–12 | CI/staging/backup/rollback and remaining server fixes | Regression/accessibility/performance and support pages | Release candidate from CI with measurable pilot gates. |
| 7 / weeks 13–14 | Release rehearsal, outage/restore drills, defects | UAT, mobile-layout fixes, operator training | Pilot sign-off if all gates pass; otherwise explicit defect closure. |
| 8 / weeks 15–16 | Pilot support and live ES validation foundation | Pilot feedback and discovery integration design | Stabilized pilot; approved next-phase backlog. |

The fastest credible release is determined by the gates, not by reaching sprint 6. Later sprints provide realistic room for defects and integration; they are not permission to ship known visibility, money or security failures.

## 7. Next build track — discovery and growth

G01 — Live Elasticsearch validation. F+V / D1 / 4–6 days. Depends on P04/P15. Resolve client 9.x versus Compose 8.19.1 compatibility; test mappings, aliases, auth, Arabic/English analysis, autocomplete, geo, expiry and public user privacy on a real disposable cluster. Done: repeatable indexing/search smoke suite and benchmark report.

G02 — Search UI cutover and proper feeds. F+N / D2 / 4–6 days. Depends on G01. Integrate ES/autocomplete with stable pagination, relevance/distance sorts, accessible suggestions and honest outage handling. Preserve filters and links. Done: parity fixtures match the approved rules and a flag rolls back discovery safely.

G03 — Reliable projection updates. N / D1 / 6–10 days. Depends on G01. Current hooks log failures; add durable retry/outbox or the approved Kafka/Debezium pipeline, dead-letter handling, delete/status propagation, idempotent replays and lag monitoring. Done: cluster outage/recovery does not leave stale public ads. Full CDC scope must be reconciled with the TRD.

G04 — Maps and geospatial performance. F+N / Both / 5–8 days. Depends on G01/G02. Complete map/list toggle, pin clustering, bounding boxes and distance order; verify spatial indexing/PostGIS or an approved equivalent. Done: map/radius results agree at boundaries, with denied GPS and missing coordinates handled.

G05 — Persisted saved searches. N / Both / 4–6 days. Depends on G02. Add owned saved query/filter records, API, edit/delete controls and preferences; replace `fallbackSavedSearches`. Done: criteria survive another device and cannot be read by another user.

G06 — Matching alerts and channel preferences. N / Both / 5–8 days. Depends on G05 and delivery workers. Add matching jobs, deduplication, unsubscribe, consent, per-channel preferences and useful notification templates. Done: one new eligible ad generates one intended alert, and opt-out stops it.

G07 — Push foundation and multi-instance messaging. N / D1 / 5–8 days. Depends on P11/P15. Add device registration, FCM/APNs delivery path, token cleanup, retries and a working Socket.IO Redis adapter. Configuring REDIS_URL currently only logs an installation hint. Done: offline fallback and two-instance reconnect/presence tests pass.

G08 — CDN, image derivatives and caching. F+N / D1 / 4–7 days. Depends on P06. Generate safe thumbnails/WebP, caching headers and invalidation; profile category/search/view caches and rate limits. Done: measured load/latency improvement without stale visibility or counters being treated as exact financial data.

G09 — Moderation intelligence v1. N / Both / 7–12 days. Depends on approved risk rules and media pipeline. Add async image/text checks, prohibited-content and duplicate/stock-image signals, suspicious-price rules, human escalation, reason codes and appeal workflow. Done: labelled evaluation set and operator review demonstrate acceptable false positives/negatives; manual review remains authoritative until policy is approved.

G10 — Public beta gate. V / Both / 3–5 days. Depends on G01–G09. Verify SEO/indexability, delivery/cost limits, relevant dependency/security checks, cache invalidation, browser regression and load. Done: public beta features have measured evidence and operations coverage.

This track is additional scope after the pilot; it is not complete because Elasticsearch files already exist. Plan roughly 8–13 weeks at two-person capacity, with G03/G09 external dependencies potentially extending it.

## 8. Revenue track — finish money handling before enabling it

### Required listing state interpretation

| Event | Required result | Invariant |
|---|---|---|
| Draft / submit | Draft or pending review; record applicable fee and reservation policy | No debit and no public visibility. |
| Reject | Reason, notice and reservation release | No new charge; reconcile legacy debits explicitly. |
| Approve free | Activate once; expiry starts at activation | Exactly one quota use. |
| Approve paid | Approved-awaiting-payment state; wallet/gateway choice | Hidden until verified success. |
| Payment fail/cancel | Keep unpaid with safe retry | No activation and no duplicate debit. |
| Confirm success | Verify provider, actor, listing, amount, currency and replay key | Exactly one financial effect and activation. |
| Expire/remove/refund | End visibility/promotions; retain immutable financial history | DB, index, UI and ledger agree. |

R01 — Approval/payment state machine. F+N / D1 / 6–9 days. Depends on owner rules and P03/P10. Current paid creation collects wallet fees while pending. Add explicit approved-unpaid interpretation, transition guards, reservation policy and legacy-data migration. D2 integrates corresponding labels/actions. Done: repeated approve/pay/reject callbacks cannot double charge or activate unpaid inventory.

R02 — Real provider and secured callbacks. N / D1 / 6–10 days. Depends on R01 and owner/vendor accounts. Replace the `DevPaymentProvider` binding with a configurable real adapter, signed webhook verification, amount/currency matching, idempotency, retries and dead-letter recovery. Done: sandbox success/failure/cancel/refund and duplicate/delayed/out-of-order callbacks pass. Choose one launch gateway first; a second is separate scope.

R03 — Wallet reconciliation and financial administration. F+N / D1 / 4–7 days. Depends on R02. Exactly-once top-up credits, atomic debit, insufficient balance, concurrent purchase, refunds, adjustment reasons, receipt references and reconciliation exports. Done: ledger and provider statement match controlled fixtures and unauthorized adjustments fail.

R04 — Checkout and receipt journeys. F+N / D2 / 4–6 days. Depends on R01/R02 contract. Add approval-triggered checkout, wallet/gateway choice, pending/fail/retry/cancel, receipts/history and refund communication. Done: reload/back/retry never causes a second charge, and amounts match server policy.

R05 — Recurring subscriptions and entitlements. N / Both / 7–12 days. Depends on R02/R03. Plan models, activate/renew/cancel/expire, upgrades/downgrades, grace periods, invoice failures and quota/benefit enforcement. Done: simulated renewals and failures produce correct entitlements. Existing seller tiers do not equal recurring billing.

R06 — Boost placement and renewal completion. F+N / Both / 5–8 days. Depends on P04/R02. Verify bump/highlight/top-slot rules, slot queues, schedules, expiry reminders, disabled packages and price/rank effects. Done: one paid period produces the promised placement then expires consistently; existing lifecycle tests pass.

R07 — Lead credits, featured stores and attribution. N / Both / 7–12 days. Depends on R03/R05. Add contact-reveal accounting, repeated-reveal policy, paid business profile benefits, agent CRM scope and event attribution for views/chat/leads/boost conversion. Done: one qualified reveal consumes the correct credits and reports reconcile.

R08 — Business messaging delivery. N / Both / 4–7 days. Depends on channel consent and vendor approval. Add approved WhatsApp Business lead templates, preferences, delivery/failure handling and limits. Done: opt-in templates work in staging and cost/consent are visible to operations. Vendor approval time is not included in coding estimates.

R09 — Live-money release gate. V / Both / 4–6 days. Depends on R01–R08 for the selected revenue scope. Reconciliation drills, settlement/refund workflow, external security review, operator training and owner sign-off. Done: no development success path is publicly accessible; chargebacks/failures have named owners. Live escrow is excluded from this gate.

Plan 10–15 weeks for the full revenue track; provider onboarding and security-review calendars can extend it. Launch selected revenue features incrementally only when their own gates pass.

## 9. Mobile track — largely new development

The only app entry currently renders the Expo starter text. Android and iOS marketplace journeys must be built. The mobile plan assumes the chosen single shared framework; Flutter selection requires a new Flutter foundation and re-estimation.

M01 — Architecture and API foundation. N / D2 / 5–8 days. D1 supports contracts. Navigation, presentation/domain/data boundaries, typed client, secure token storage, refresh/revocation, error normalization, environment configs, analytics/crash hooks and deep links. Done: internal build authenticates and refreshes safely.

M02 — Onboarding and identity. N / D2 / 5–8 days. Depends on M01/P08. Registration, email/phone verification, password reset, Google and Apple integration as approved, permissions and account/session management. Done: real-device happy/failure flows work with staging delivery.

M03 — Feed, search, maps and detail. N / D2 / 7–11 days. Depends on stable discovery APIs. Pagination, filters, grid/list/map, clustered pins, full-screen gallery, seller/contact/share/report and related ads. Done: links/filters survive navigation and empty/offline states are accurate.

M04 — Camera, listing posting and drafts. N / D2 / 7–11 days. Depends on P06/M01. Compression, multi-select, upload queue/retry, reordering, dynamic schemas, location, draft recovery and lifecycle actions. Done: interrupted uploads survive the agreed app-background/kill cases; posting does not duplicate ads.

M05 — Saved listings and offline cache. N / D2 / 3–5 days. Depends on M03/G05. Optimistic favourites, cross-device reconciliation, last-viewed/own-listing cache and offline disclosure. Done: reconnection resolves changes without exposing stale private data or losing saves.

M06 — Inbox, offers and push. N / Both / 6–10 days. Depends on P11/G07/M01. Socket lifecycle, unread state, offer cards, attachment handling, permission prompts, push deep links and duplicate prevention. Done: buyer/seller device tests cover foreground/background/reconnect and revoked sessions.

M07 — Seller/profile/notifications and revenue parity. N / D2 / 5–8 days. Depends on stable server features. Profile, seller onboarding/documents, inventory, notifications/preferences and selected released checkout flows. Done: mobile exposes only released server entitlements and privacy rules.

M08 — Native platform and distribution readiness. N / Both / 5–8 days. Signing, Android bundle, notification channels, iOS permissions/privacy declarations, associated links, store listing/privacy assets and CI internal distribution. Validate current SDK/store policies before implementation; dated TRD targets are not current compliance evidence. Done: installable internal builds on both platforms and documented secrets ownership.

M09 — Device regression and release. V / Both / 5–8 days. Depends on M01–M08. Accessibility, low-end device/network, cold start, upload performance, offline and battery behaviour, mobile E2E and store review defects. Done: owner accepts usable Android/iOS builds and app-store release evidence exists.

D2 is the main bottleneck: avoid simultaneously assigning new web discovery, all revenue UI and all mobile screens. For this ownership model, budget 16–24 weeks for mobile including integration/support. D1 must actively contribute to shared mobile integration or additional time is needed.

## 10. Advanced roadmap — new product and specialist work

A01 — AI price suggestions. N / D1 lead, D2 UI / 12–20 days. Collect lawful relevant training/valuation data, baseline model, confidence ranges, evaluation, pricing API/cache and insufficient-data fallback. Done: offline evaluation and user-facing uncertainty are accepted. Data acquisition is a separate dependency.

A02 — Identity verification and liveness. F+N / Both / 10–16 days. Extend existing manual documents with a selected KYC provider, protected uploads, OCR/liveness, callback state machine, manual fallback and high-value category gates. Done: approved/rejected/expired/revoked verification is enforced and auditable. Vendor feasibility and policy approval are prerequisites.

A03 — Buyer escrow and payout foundation. N / D1 / 15–25 days. Separate seller spending wallet from buyer payment holds, seller onboarding, fees, payout ledger, releases and provider-supported fund handling. Confirm business/provider feasibility before implementation; the handover's 48-hour/2.5% examples are not approved policy.

A04 — Disputes, refund and withdrawals. N / Both / 10–18 days. Depends on A03. Buyer/seller evidence, deadlines, operator decisions, appeals, release locks, retries and payout reconciliation. Done: controlled disputes cannot both release and refund the same funds; cases have traceable authority and history.

A05 — Tours and richer media. N / D2 / 4–7 days. Safe approved 360-degree embeds, listing schema fields, mobile/web rendering, CSP and accessibility/performance fallback. Done: untrusted embed content cannot execute arbitrary script.

A06 — Languages and RTL. N / D2 lead / 10–18 days. Translation architecture, Arabic RTL, Urdu/Hindi packs, category/content translation policy and locale-aware numbers/currency/date. Done: native-language review, mirrored layouts and search analysis agree. Translation effort by qualified reviewers is additional.

A07 — Advanced trust engine. F+N / D1 lead / 8–14 days. Define the 0–1000 score, star mapping and verified inputs for completed sales, reports, removals, verification and disputes. Add fraud/risk dashboards, appeals and anti-gaming controls. Done: versioned calculations can be explained and reproduced; existing ratings remain distinct from fraud assurance.

A08 — Scale architecture and CDC completion. F+N / D1 / 12–22 days. Profile first, then introduce justified gateway/broker/service boundaries, data ownership, orchestration and possibly mesh. Complete required CDC, failure isolation and shared caches. Done: architecture decision, measured bottleneck improvements and rollback; not a wholesale rewrite without evidence.

A09 — Final capacity, resilience and security validation. N+V / Both / 10–18 days. Load/soak tests, DB/index tuning, restore/region/vendor failure exercises, incident playbooks, dependency review, external assessment and phased rollout. Done: declared SLOs have reproducible workload and monitoring evidence; unsupported capacity claims are removed.

A10 — Optional logistics. N / Both / 5–10 days for a feasibility spike only. Shipping provider coverage, labels, tracking, returns and address privacy. Full implementation is not estimated until feasibility is accepted; it is not required for the web pilot.

These advanced estimates are discovery-level, with lower confidence than pilot tasks. Budget 24–40 weeks including rework, provider evaluation and external review; re-baseline large KYC/escrow/AI epics before commitment. Product, legal/compliance, ML/data and security expertise may be needed beyond the two developers.

## 11. Whole-project sequencing, effort and critical path

| Release track | Planning window | Primary owner pressure | Entry / exit dependency |
|---|---|---|---|
| Free web pilot | 12–16 weeks | D1 quality, storage, security; D2 journeys/QA | P01–P18; all pilot gates. |
| Discovery/public beta | 8–13 additional weeks | D1 indexing/workers; D2 search/map UX | Pilot stable; G01–G10. |
| Mobile marketplace | 16–24 additional weeks | D2 builds most screens; D1 APIs/push/release | Stable pilot/discovery contracts; M01–M09. |
| Revenue | 10–15 additional weeks | D1 state/ledger; D2 checkout and entitlements | R01–R09; selected provider and approved rules. |
| Advanced trust/scale | 24–40 additional weeks | Both plus outside expertise | A01–A09; A10 optional. |

Conservative sequential capacity envelope: approximately 70–108 weeks for the full described scope with two developers, not a fixed delivery promise. Mobile and selected revenue work can overlap where ownership permits, but that does not make the engineering effort disappear. The original 52-week roadmap is a scope reference; it does not prove remaining work fits within its old dates. External vendor reviews, translation, design and specialist work can extend calendar time.

Recommended sequence: pilot -> discovery beta -> mobile parity -> selected revenue -> advanced features. Bring R01 policy design forward during the pilot so existing data is not made harder to migrate, while keeping real charging disabled. A limited paid web release can precede mobile if business needs it; move capacity explicitly rather than double-booking D2.

Critical path: baseline/types -> quota/rank correctness -> durable photos + auth -> end-to-end moderation/chat -> deploy/restore + regression -> pilot. For revenue: approved pricing/state model -> provider callback security -> ledger reconciliation -> checkout -> external review -> enable charging. For mobile: framework decision -> stable auth/media/socket contracts -> real-device journeys -> push/distribution -> store acceptance.

Primary external dependencies: owner policy decisions, vendor accounts, hosting/domain access, durable original photos, test cluster/database, SMS/email sender setup, payment onboarding, mobile signing/store accounts, translations and independent security review.

## 12. Meeting requirements coverage — all 39 items

This crosswalk follows the supplied handover's interpretation of meeting items. Status describes implementation evidence, not readiness. Validate the original meeting document when resolving disputed wording.

| Item | Existing capability / remaining gap | Work IDs |
|---|---|---|
| 01 Seller profile | Built; verify forms, documents, resubmission | P10, P12 |
| 02 Seller approval | Built; test all publish/pay/boost paths and suspension | P08, P10, R01 |
| 03 Seller levels | Built; verify separate tier, verification and priority | P03, P12, R05 |
| 04 Admin privileges | Built; test updates, disabled tiers and permissions | P08, P12 |
| 05 Category allowances | Partial; quota boundaries/concurrency | P03 |
| 06 Category prices | Built; verify overrides/inheritance/zero prices | P03, R01 |
| 07 Pricing rules | Partial; precedence, reservation and effective price | P03, R01 |
| 08 Approval before payment | Partial; existing pending flow collects wallet funds | R01 |
| 09 Wallet or gateway | Partial; development provider only | R02–R04 |
| 10 Platform wallet | Partial; reconcile atomic spending and reversals | R03 |
| 11 Top-up | Partial; verified exactly-once real-provider credit | R02, R03 |
| 12 Wallet history | Partial; reconcile status, ledger and provider | R03, R04 |
| 13 Seller status | Built; consistent approval/verification/suspension labels | P10, P14 |
| 14 Badge controls | Built; test expiry, removal and visibility | P12 |
| 15 Dynamic forms | Built; server/schema/client validation and option changes | P10, P12 |
| 16 Tier plus fee | Partial; simultaneous capacity and rule changes | P03, R01, R05 |
| 17 Seller boosts | Partial; lifecycle, payment and eligibility | P02, R06 |
| 18 Boost pricing | Built; test disabling, prior purchases and categories | P12, R06 |
| 19 Seller priority | Partial; ranking failures remain | P04, G01 |
| 20 Priority controls | Partial; scope, ties, overrides and expiry | P04, P12, R06 |
| 21 Customer badges | Built; consistent public rendering; no false item guarantee | P12, P14 |
| 22 Customer ratings | Partial; qualifying interaction missing | P13 |
| 23 Written reviews | Built; verify pending privacy and edits | P12, P13 |
| 24 Rating summary | Built; verify counts after moderation/deletion | P13 |
| 25 Review moderation | Built; permissions, reasons and audit | P08, P12 |
| 26 Admin navigation | Built; role links and direct URL access | P08, P12 |
| 27 Seller administration | Built; suspension/document lifecycle | P10, P12 |
| 28 Pricing administration | Partial; recurring billing and editable policy | P12, R05 |
| 29 Wallet administration | Partial; authority, reasons, refunds and reports | R03, P12 |
| 30 Categories/forms | Built; bulk edits and existing listing compatibility | P10, P12 |
| 31 Listing moderation | Partial; paid approval sequence and notices | P10, R01 |
| 32 Boost administration | Built; verify schedules, expiry and reports | P12, R06 |
| 33 Admin reviews | Built; test visibility and operator permissions | P12, P13 |
| 34 Admin reporting | Built; reconcile totals/exports/email | P12, R03, R07 |
| 35 Seller dashboard | Partial; coherent entry point and pending actions | P12, R04, R05 |
| 36 Status flow | Partial; unambiguous approved-unpaid state | P14, R01 |
| 37 Seller notifications | Partial; event coverage and actual delivery | P13, G06, G07 |
| 38 Customer sorting | Partial; failed ordering/ties; relevance/distance | P04, G02, G04 |
| 39 Admin rule ownership | Partial; inventory constants, precedence and audit | P03, P12, R01 |

## 13. Original 24-sprint roadmap coverage

The source sprint numbers are requirement references, not the new sprint schedule in section 6. Existing work has crossed phase boundaries, so complete the missing acceptance criteria rather than restarting each old sprint.

| Original sprint | Remaining focus | New work IDs |
|---|---|---|
| 01 Auth/infrastructure | production config, CI, mobile auth | P01, P08, P09, P15, M01, M02 |
| 02 Profiles/categories/admin | real journeys, permissions, mobile parity | P10, P12, M07 |
| 03 Listings/media | durable photos, recoverable drafts, mobile posting | P06, P07, P10, M04 |
| 04 Browse/detail/favourites | ordering, feeds, gallery, mobile | P04, P05, P07, G02, M03, M05 |
| 05 Chat/notifications | reconnect, push, mobile chat | P11, P13, G07, M06 |
| 06 MVP hardening | checks, deployment, regression, pilot gate | P02, P08, P15–P18 |
| 07 Elasticsearch | live compatibility/index/query validation | G01 |
| 08 CDC/cutover | durable sync, replay, lag and safe cutover | G02, G03, A08 |
| 09 Discovery | maps, advanced filters, saved searches | G04–G06 |
| 10 Media/cache | CDN, thumbnails, shared cache, measurement | G08 |
| 11 Moderation intelligence | image/text risk and escalation | G09 |
| 12 Public beta | push, security, performance, stability | G07, G10 |
| 13 Payments | real provider, callbacks, receipts | R02–R04 |
| 14 Fees/subscriptions | approve-first, recurring entitlements | R01, R05 |
| 15 Boosts | slots, renewal, payment and expiry | R06 |
| 16 Credits/analytics | reveal accounting and attribution | R07 |
| 17 Business messaging/store | templates and featured benefits | R07, R08 |
| 18 Revenue hardening | reconciliation and external review | R03, R09 |
| 19 AI pricing | data/model/API/uncertainty | A01 |
| 20 KYC | liveness, identity gates and fallback | A02 |
| 21 Escrow | hold, release, disputes, payouts | A03, A04 |
| 22 Tours/languages | embeds, RTL and locale support | A05, A06 |
| 23 Trust/logistics | explainable trust; optional shipping | A07, A10 |
| 24 Scale/launch | capacity, audits, stores, disaster recovery | A08, A09, M08, M09 |

## 14. Release gates and definition of finished

### Every ticket

Accepted rules and API examples; targeted implementation within current architecture; positive and negative tests; permissions and ownership enforced on server; useful loading/error/retry states; observability for failures; migration/rollback impact reviewed; documentation and reviewer approval. Record test evidence and release reference against the work ID.

### Free web pilot gate

- Clean install and generated client; web/API production builds, full types, unit/HTTP suites and read-only lint pass. No skipped test hiding a defect.
- Buyer, approved seller and each admin role complete their positive/negative journeys on desktop and narrow mobile browser layouts.
- Photos persist after redeploy and backup restore. Identity documents remain private. Missing images are honestly represented.
- Free quota, filters, ranking, status/expiry and direct URLs agree; unpaid/pending/suspended inventory is not public.
- Two-account chat/offers and unread/reconnect behaviour pass; notifications required for the pilot deliver.
- Real charging and public development bypasses are disabled. Secrets/origins/session policies/ownership tests pass.
- Staging-to-release CI, migrations, backup/restore, rollback, support and incident ownership are demonstrated.
- Owner accepts actual release scope and all documented exceptions. No open critical/high defect affecting security, data integrity or the core journey.

### Beta, mobile and revenue gates

Beta requires live ES parity/lag recovery, map/filter correctness, saved-search preferences, delivery evidence, moderation review and measured performance. Mobile requires real Android/iOS device coverage and distribution/store evidence. Revenue requires signed callback tests, reconciliation/refund/duplicate handling, approved business policy and independent review. A seller wallet does not count as escrow completion.

### Targets to measure, not claim as achieved

Source targets include P95 API below 200 ms at the defined 500-requests/second endpoint workload, ES search below 150 ms, chat round trip below 100 ms, web LCP below 2.5 seconds on 4G, mobile cold start below 2 seconds, and 10 mobile photo uploads below 5 seconds. Define payload size, network, percentile, hardware and concurrency before accepting any result. The 100,000 concurrent-user and 99.95% uptime goals need a separate capacity/reliability programme.

The handover also cites at least 70% service coverage, Lighthouse targets of 85 performance / 90 accessibility / 90 best practices, fraud below 2%, detection precision above 95% and a 15% listing-to-lead conversion goal. These are source targets, not measurements from this review. Establish realistic pilot budgets and track the full targets through later gates.

## 15. Evidence, limitations and next actions

### Evidence sources

- Supplied `D:/Downloads/Marketplace_Handover_2026-12-16.pdf`, 13 pages: recovery, test register, all 39 meeting requirements, money flow, platform/mobile gaps, 24 original sprints and launch targets. Its text was extracted and reviewed earlier in this session; the repository handover Markdown was checked after the pull.
- `docs/Classified_Marketplace_TRD.docx`: full product/architecture/quality target. `docs/Classified_marketplace_Full_Delivery_Plan.docx`: phase 0 and original sprints 1–24. Source requirements conflict in places; section 3 records decisions needed.
- Current module registration, service/controller/DTO implementations, Prisma schema, web routes/components and mobile entry. Specific evidence: `payments/payments.module.ts` binds DevPaymentProvider; `listings.service.ts` collects wallet fees during paid creation; `local-image-storage.adapter.ts` writes local files; `media.constants.ts` sets 10 / 5 MiB; `saved/page.tsx` uses fallbackSavedSearches; `messaging.gateway.ts` only logs a Redis-adapter hint; `main.ts` and socket CORS allow reflected origins.
- Test output files supplied with this plan: `development-plan-test-results.json` and `development-plan-e2e-results.json`. These are local audit outputs, not production traffic or full database integration evidence.
- `README.md`, `phase-1-web-scope.md` and early project notes describe an older starter/prototype state. Current source and the integrated handover take precedence for the implementation inventory.

### Limitations

This is a comprehensive planning inventory across the supplied scope, not a claim to have exercised every endpoint or found every defect. Confirm vendor access, source requirement wording, external deployments and specialist needs at sprint planning. Review historical development data and photo ownership before migration. The local engine file-lock issue means a clean runtime generation/startup remains a P01 acceptance item even though refreshed production types pass.

### Start here

1. Name Developer 1 and Developer 2 and record the week-one decisions.
2. Complete P01/P02; reproduce P03/P04 against fixed fixtures and isolated data.
3. Assign storage and deployment accounts; begin P06/P08 while D2 completes P05/P07/P09.
4. Demonstrate the free-listing buyer/seller/admin journey every sprint.
5. Re-estimate the pilot after two sprints and maintain this work register with owner, status, test evidence and release links.

Application code and existing features should remain intact while executing this plan. Document creation does not authorize deployment, enabling charges, database resets or publication of private customer data.
