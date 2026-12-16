# Classified Marketplace
## Project handover and delivery audit
16 December 2026 • Engineering and product • Internal • Integration of main 8969526 and dev-stable a9b1a9a

**Where we stopped** — The web marketplace and NestJS API support real browsing, seller workflows and administration. Recent work added Elasticsearch endpoints and photo fallback alongside the existing PostgreSQL marketplace search. The team has also built parts of the later seller and revenue roadmap. The original cross-platform MVP remains open. Mobile is a starter screen, several checks fail, and payments use a development provider.

### What you can use today
- **Buyer** — Browse active listings, filter by category and location, open galleries and seller details, save listings, start chats, make offers and report problems. Search and gallery loading were observed locally. Run a two-account test before accepting all interactions.
- **Seller** — Apply for approval, submit requested documents, use category forms, save drafts, upload photos, submit listings, manage inventory and inspect quotas, balance, transactions and boosts. Some of these require admin configuration or test funds.
- **Administrator** — Review sellers, listings and reviews. Configure forms, categories, privileges, badges, priority and boost packages. Inspect users, wallet activity, transactions, advertisements, audit logs and reports.

### First decisions on return
| Decision | Recommendation and reason |
|---|---|
| First release | Stabilize a web-only pilot with test data. Obtain agreement if mobile is deferred. The TRD and delivery plan include both mobile platforms in MVP. |
| Seller fees | Adopt meeting item 8 as the proposed sequence. Keep real charging off until approval, payment and activation agree across API, UI and ledger. |
| Customer photos | Choose persistent shared storage before public uploads. Direct Unsplash links solve sample data only. |
| Existing work | Validate search against a disposable cluster. Reproduce the failing tests on an isolated database before changing business logic. |

### Reading guide
Pages 2–3 cover recovery and test evidence. Pages 4–6 map all 39 meeting requirements. Pages 7–10 cover web, backend, mobile, platform and business gaps. Page 11 maps all 24 sprints. Pages 12–13 give the restart backlog, launch checklist and evidence index.

**Status key** — Built means the named capability has implementation evidence. Partial means a specified behavior or integration is missing or disputed. Open means no working implementation was found here. Verify means more evidence is needed. No label certifies production readiness.

# 01 / Recover the workspace
## Where work paused
**Integration baseline** — Main 8969526 includes the July search and location work and December handover. The merge adds a9b1a9a from dev-stable. Database retries, seller defaults, analytics options and the shared expiry sweep remain. Expired IDs are removed from the index.

### Review the integrated work
| Area | Work carried forward from main | What to check |
|---|---|---|
| API • 6 files | JWT strategy, listing query DTO and service, Prisma service, seller profiles and users. Includes connection retries and optional analytics. | Test cold and warm connections, exhausted retries, authentication and listing responses with analytics both enabled and omitted. |
| Web • 9 files | Home, My Listings, profile, sell, location picker, radius filter, search client, auth data access and marketplace API. | Confirm URL filters, back navigation, denied location access, session expiry, reduced home payload and analytics elsewhere. |
| Search | New indices, aliases, autocomplete, indexing hooks and reindex scripts. Web cards and details have a photo fallback. | Test search on a real cluster and simulate a broken image. See page 9. |

### Start locally from the repository root
| Terminal | PowerShell commands in order | Check |
|---|---|---|
| 1 • API | cd apps/api → npm run start:dev | http://127.0.0.1:3001/categories returns data. |
| 2 • Web | cd apps/web → npm run dev | http://localhost:3000/search?category=dell loads results. |
| 3 • Optional | cd apps/api → npm run db:studio | Inspect records carefully. This can edit the shared database. |

- Run git status --short and git diff --cached first. Check ports 3000 and 3001 with netstat -ano before starting duplicate servers. A compiled API was previously started outside watch mode. Confirm the process owner and restart in watch mode when testing changes.
- After pulling changed lockfiles, install with npm ci in each app with a lockfile, then npm run db:generate in apps/api. Set ELASTICSEARCH_NODE, ELASTICSEARCH_LISTINGS_INDEX and ELASTICSEARCH_USERS_INDEX in apps/api/.env. See page 9. Check API_PUBLIC_URL and the web API base, then confirm the intended Neon branch.
- A Prisma P1001 occurred earlier. A temporary 30-second connection timeout worked. Check endpoint reachability and startup timing if it recurs. Normal startup needs no database reset, push, seed or migration.
- Use a separate database branch for testing. Keep the shared Neon development data, credentials and uploads out of public release artifacts.

# 02 / Verification baseline
## What passed and what failed
Checks run against the current working tree on 16 December 2026. Commands below start in the indicated app folder. The two Nest HTTP test suites use mocked Prisma dependencies.

| Check | Result | Meaning |
|---|---|---|
| Web • npx tsc --noEmit --incremental false | Passed | Type checks cleanly. Browser coverage remains limited. |
| API • npx tsc -p tsconfig.build.json --noEmit --incremental false | Passed | Production source types pass with test files excluded. |
| API • npx tsc --noEmit --incremental false | Failed | 10 diagnostics in two spec files. |
| API • npm test -- --runInBand --silent | Failed | 227 passed, 14 failed across 27 suites. Four suites failed. |
| API • npm run test:e2e -- --runInBand --silent | Failed | 1 passed, 2 failed. Root smoke passed. Both listing tests stop during setup. |

### Failure register
| File under apps/api | Evidence and next action |
|---|---|
| src/listings/listings.service.spec.ts | 10 failures. Monthly free quota expectations differ from the current date and status rules. Filtered order, tie-breaking and boost versus VIP cases also fail. Freeze test time, inspect fixtures and query paths, agree quota and sorting rules, then compare with real test records. |
| src/users/users.service.spec.ts | 2 failures. Admin update tests call listing statistics with incomplete Prisma mocks. Provide the stats dependencies, then confirm notifications only fire on intended changes. |
| src/boosts/boost-lifecycle.integration.spec.ts | 1 failure. Seller profile dependency missing in the fixture. Provide an approved seller and rerun wallet purchase through expiry. |
| src/mail/mail.service.spec.ts | 1 failure. Required SMTP host expectation differs from observed behavior. Isolate environment values and test enabled, disabled and incomplete configurations. |
| test/listings.e2e-spec.ts | PaymentsService missing in setup. Also provide ListingsIndexer. Register required collaborators and retest valid pending submission and invalid fields. |
| src/messaging/messaging.service.spec.ts and src/reports/reports.service.spec.ts | Fix decrypt mock signature and optional message handling at 437, 657–658. Type the report mocks with count and findMany used from 107 onward. |

**Merge checks** — Search suites and shared expiry regression pass. Search HTTP tests mock Elasticsearch. Docker and a live cluster were unavailable. Ranking and quota behavior still need independent checks. Production builds, lint, measured coverage, live provider tests, full browser regression, mobile and load testing were outside this run.

# 03 / Meeting requirements 01–13
## Seller onboarding and fees
Numbers follow Marketplace_Meeting_Addons_Summary.pdf. The final column gives the remaining work or a practical acceptance check for implemented behavior.

| ID | Requirement and status | Evidence and next check |
|---|---|---|
| 01 | Seller profile • Built | Separate seller form, profile submission, configurable fields and document requests. Test individual and business details, contacts, location, logo, descriptions and resubmission. |
| 02 | Seller approval • Built | Seller approval checks on normal posting paths. Verify pending, rejected and suspended sellers cannot publish, pay or boost. Confirm admin exceptions are intentional. |
| 03 | Seller levels • Built | Seller privilege tiers, limits, upgrade fees and separate priority status. Check free, premium and VIP behavior individually. |
| 04 | Admin privileges • Built | Admin privileges screen supports tier and quota configuration. Test changing an existing seller’s tier and disabling a tier. |
| 05 | Category allowances • Partial | Monthly, active and pending limits plus category overrides exist. Resolve failing monthly quota expectations and test category inheritance and month boundaries. |
| 06 | Category prices • Built | Per-category paid listing fee overrides and tier fallback exist. Check free, zero, missing override and subcategory cases. |
| 07 | Pricing rules • Partial | Fee, limit and expiry controls span privileges and categories. Verify effective rules, conflict resolution and capacity when a seller pays. |
| 08 | Approve before payment • Partial | Paid create collects from the wallet while pending. Moderation can activate or refund. Implement explicit approval awaiting payment and block premature collection and activation. |
| 09 | Wallet or gateway • Partial | Wallet debit and payment completion paths exist. Add a real provider and a consistent choice after approval. |
| 10 | Platform wallet • Partial | Accounts, ledger, listing fees, boosts and admin adjustments exist. Confirm renewal and premium placement rules, atomic balance changes and reversals. |
| 11 | Top-up • Partial | Top-up creation and development completion exist. Require verified provider confirmation and exactly one credit per successful payment. |
| 12 | Wallet history • Partial | Wallet and transactions screens exist. Reconcile pending, failed, refunded and successful transactions with ledger entries and balance. |
| 13 | Seller status • Built | Seller approval, verification and priority are distinct. Test public labels after approval, revocation and suspension. |

**Inspect** — apps/api/src/seller-profiles, listings, wallets, payments and transactions. Web routes /profile, /sell, /my-listings, /wallet, /transactions and /admin/sellers/privileges.

# 04 / Meeting requirements 14–26
## Visibility, trust and buyer experience
| ID | Requirement and status | Evidence and next check |
|---|---|---|
| 14 | Badge controls • Built | Admin badge definitions, assignment and removal exist. Verify hidden, inactive and expired assignments disappear from every customer view. |
| 15 | Dynamic forms • Built | Category schema, dynamic listing fields and server validation exist. Verify required fields, data types and option changes for vehicles, homes and jobs. |
| 16 | Tier plus fee • Partial | Listing service resolves quotas and payment mode. Confirm the last free slot, simultaneous submissions, resubmission and rule changes during review. |
| 17 | Seller boosts • Partial | Package selection, placements, purchases, expiry and checkout screens exist. Fix lifecycle fixture and test start, end, eligibility and failed payment. |
| 18 | Boost pricing • Built | Admin package create, edit, availability, duration and category controls. Verify disabling a package leaves previously purchased periods consistent. |
| 19 | Seller priority • Partial | Seller status and boost ranking inputs exist. Ranking tests fail. Confirm filtered results contain eligible listings and use agreed priority. |
| 20 | Priority controls • Partial | Rule management and individual listing overrides exist. Demonstrate category scope, rating, paid status, pin, promotion, tie and expiry behavior. |
| 21 | Customer badges • Built | Public seller data and listing detail badge rendering exist. Compare search cards, details and seller profile. Ensure a seller badge does not imply item verification. |
| 22 | Customer ratings • Partial | Per-rater, per-listing records and self-rating prevention exist. No qualifying chat or purchase check found in the rating write path. Define eligibility and enforce it. |
| 23 | Written reviews • Built | Text reviews and edits enter moderation. Confirm pending text remains private and approved text appears on the correct seller. |
| 24 | Rating summary • Built | Public summary and review queries exist. Check averages, counts and no-review state following moderation or deletion. |
| 25 | Review moderation • Built | Admin review list, status updates and deletion exist. Test approve, reject, hide, remove and audit permissions. |
| 26 | Admin navigation • Built | Admin sections cover users, sellers, listings, categories, wallet, boosts, reviews and reporting. Check role-specific navigation and direct URL denial. |

**Inspect** — apps/api/src/ratings, boosts, seller-profiles and listings. Web routes /sellers/[sellerId], /admin/priority-rules, /admin/reviews, /admin/boost-packages and /admin/sellers/badges.

# 05 / Meeting requirements 27–39
## Operations and marketplace rules
| ID | Requirement and status | Evidence and next check |
|---|---|---|
| 27 | Seller administration • Built | Seller list, approval, tier changes, verification and document review exist. Exercise suspension and regain of access, including existing ads. |
| 28 | Pricing administration • Partial | Listing fees, upgrade prices, quotas, expiry and boost settings exist. Define plan renewal billing and verify all effective prices are editable. |
| 29 | Wallet administration • Partial | Lookup, credit, debit and transactions exist. Check failure visibility, refund authority, adjustment reasons, reconciliation and audit. |
| 30 | Categories and forms • Built | Main and subcategory pages, schema fields, options, bulk management and listing rules. Test edits against existing listings. |
| 31 | Listing moderation • Partial | Pending queue and approve/reject paths exist. Enforce the item 08 order and separate free approval from paid approval. |
| 32 | Boost administration • Built | Active boosts, packages, priority, expiration sweep and management routes exist. Verify manual and scheduled expiry and reporting consistency. |
| 33 | Admin reviews • Built | Review queue and seller summaries. Test moderator permissions, notes, visibility and abusive content removal. |
| 34 | Admin reporting • Built | Monitoring, sellers, approvals, active and paid listings, wallet payments, boost revenue, top sellers and category income. Reconcile filters, totals, exports and email against test records. |
| 35 | Seller dashboard • Partial | Status, privileges, quota, listings, boosts, reviews and finances span several screens. Confirm a seller can find all requested balances, requests and actions from one entry point. |
| 36 | Status flow • Partial | Listing, payment and boost records exist separately. Add an unambiguous approved-unpaid state and consistent UI labels. See page 8. |
| 37 | Seller notifications • Partial | In-app notification infrastructure and several event producers exist. Verify seller decisions, listing decisions, fee requests, success, failure, top-up, boost and review events one by one. |
| 38 | Customer sorting • Partial | Recommended, newest and price directions exist. Resolve failing filters and tie tests. Add or clarify relevance and distance sorting. |
| 39 | Admin rule ownership • Partial | Many rules are stored in the database. Inventory remaining defaults, constants and fallback fees. Document precedence, permissions, audit and recovery. |

**Meeting sequence** — Prepare admin, sellers and approval in phase 1. Add priority, ratings and notifications in phase 2. Connect payments and monetization in phase 3. Extend verification, dispute handling and trust analytics in phase 4.

# 06 / Web and API
## Customer journeys and remaining gaps
TRD §§6, 8, 9, 12. Implementation evidence comes from web routes, API services and schema. A screen alone cannot demonstrate server enforcement or successful third-party delivery.

| Journey | Implemented | Remaining work or verification |
|---|---|---|
| Register and sign in | Registration, login, email verification and resend, reset, Google path, JWT refresh, logout, session listing and revocation. HTTP-only web cookies. | Verify Google credentials, delivery and redirects in staging. Add Apple login. Exercise rotation, revoked sessions, device logout and expiry. |
| Verify and post | Phone challenge and verification, Twilio and dev delivery paths. VerifiedPhoneGuard on create and draft publish. Approved seller check for ordinary sellers. | Verify live SMS, expiry, attempts and throttling. Block development previews in production. Test mandatory business email and seller state on all write paths. |
| Create listings | Multi-step wizard, local recovery, 30-second draft sync logic, client draft keys, category validation, photo reordering, price and coordinates. | Test interrupted uploads, conflicting edits, resume on a second device, duplicate submission, invalid fields and moderation after material edits. |
| Browse and search | Live category navigation, search, location/radius, price and attribute filters. Recommended, newest and price sorts. | Confirm condition and date filters per category. Connect autocomplete and search endpoints to the UI. Verify relevance, distance, map and clustering. Validate pagination under load. |
| Detail and contact | Gallery and photos page, seller details, related content, views, contact and reporting. | Verify zoom, swipe, related quality, response rates, contact visibility, WhatsApp, Telegram and copy link. Add virtual tours later. |
| Save and manage | Saved listing API, My Listings, edit and status flows. Saved page contains fallbackSavedSearches. | Build persisted search criteria, matching job, deduplicated email/push alerts and unsubscribe. Test sold, expired, remove, pause, renew and bump actions. |
| Chat and offers | Conversations, Socket.IO, read actions, typing, structured offers, message types for images/files/cards, preferences, block, report and delete. AES-256-GCM helper. | Test delivery across two sessions, attachment handling, unread totals, reconnect, offline fallback and key rotation. Verify online presence and delivery acknowledgements. |
| Notifications | Persisted notifications, bell/unread, read-all and delete. Mail and SMS integration paths. | Add per-channel settings, push, price-drop and boost-expiry reminders, welcome/publish/digest templates, security alerts and WhatsApp Business lead events. |

**Additional work already present** — Banner management, bulk import, audit logging, user statistics, listing and conversation reports and seller report emailing extend the early phase-1 notes.

# 07 / Money and trust
## The flow to settle before charging users
**Current behavior** — Normal submission checks seller approval, quotas and fee mode, then creates a pending listing. In listings.service.ts, createPaidListingWithFeeTransaction calls collectListingFeeFromWallet. Rejection can call refundListingFeeToWalletIfEligible. The meeting specifically requests approval first. The payment module binds DevPaymentProvider.

### Proposed decision table for meeting items 8, 9, 16, 31 and 36
| Event | Required behavior | Acceptance evidence |
|---|---|---|
| Draft or submission | Save draft or send to pending review. Capture the fee rule and decide when quota is reserved. | No charge or public appearance while pending. |
| Reject | Record reason, notify seller and release any reservation. | No debit. Handle any legacy paid records with an explicit reconciliation policy. |
| Approve free | Activate and calculate expiry from activation. | One quota use. Visible in search and detail once. |
| Approve paid | Request payment and expose wallet or gateway checkout. | Approved and unpaid remains hidden. Failed or cancelled payment allows a safe retry. |
| Confirm payment | Validate the payment, amount, currency, actor and listing. Apply success once. | One debit or capture, one receipt, one activation. Duplicate or delayed callbacks cannot double charge. |
| Expire or remove | End visibility and applicable promotions. Keep financial history. | Search, direct link, dashboard and ledger agree. Renewal follows the agreed approval rules. |

**Model detail** — ListingStatus contains DRAFT, PENDING, ACTIVE, PAUSED, REJECTED, DELETED, EXPIRED, SOLD and REMOVED. Fees and boosts have their own records. Define a single customer-facing interpretation for approved-unpaid, completed payment and boosted visibility. Decide how to migrate existing pending paid records.

### Revenue still open
- Select a gateway and validate signed callbacks, retries, refunds, receipts, reconciliation and settlement in a sandbox. Decide Stripe, Checkout.com and regional provider scope. Restrict development success routes before launch.
- Tier upgrades and quotas exist. Recurring Pro/Business subscriptions need billing, renewal, cancellation, expiry and entitlements. TRD examples are 50 and 500 listings per month. Confirm prices and included features with product.
- Build lead-credit purchase and phone reveal accounting, featured business profiles, agent CRM benefits, analytics attribution and WhatsApp lead templates. Check bump timestamps, category slot queues and visual boost treatments.
- Seller spending balance is separate from buyer escrow. Phase 4 proposes Buy Now, a 48-hour release/dispute window, five-business-day resolution, withdrawals and a 2.5% fee. Validate timing, fee and provider feasibility before implementation.

# 08 / Data, safety and discovery
## What must survive deployment
### Photos and customer data
- **Development snapshot** — Earlier recovery work reactivated 177 expired records through 31 December 2028. At that check 11 were drafts and one was pending. These are test conditions. They do not demonstrate normal expiry or real sales.
- **Image snapshot** — 1,756 sample references on 181 listings were changed to 743 distinct public Unsplash links. One other listing already had an external image. Seven original listings retained local uploads. This is the earlier observed shared database, not a new inventory count.
- **Upload path** — LocalImageStorageAdapter writes under uploads and generates URLs from API_PUBLIC_URL. The API serves /uploads. Git ignores this directory. Set a public HTTPS base, choose durable storage and back up originals. Keep identity files private and separate from gallery assets.
- **Migration check** — Inventory ListingImage and MediaAsset URLs, copy originals, verify hashes, update matching references and retain rollback data. Open a fresh upload from another device after a restart and redeployment. Keep development samples separate from genuine customer listings.
- **Limits** — media.constants.ts allows 10 photos, 5 MiB each. The delivery MVP specifies 10. TRD §6.2 targets 20 at 10 MB each. Decide the release limit and reconcile client, API, proxy, storage and JSON limits. Image signatures are checked. Add scanning, safe derivatives, CDN caching and retry handling.

### Discovery and performance
| Current code | TRD target and next evidence |
|---|---|
| Prisma PostgreSQL filters use case-insensitive contains. Listing attributes and category schemas use JSON. Coordinate fields support radius logic. | The MVP calls for indexed full-text search. Profile the current query and check SQL plans. Confirm PostGIS point/GiST or an agreed equivalent. Test radius boundaries, area names and bounding boxes. |
| apps/api/src/search adds listings_v1, users_v1, stable aliases, query builders and lifecycle hooks. Web search still uses /listings. | Compare /search/listings, /search/users and /search/autocomplete with fixtures. Check bilingual relevance, privacy, radius, expiry and priority before cutover. |
| No working change stream or shared Redis cache found in this checkout. Some Next.js caching exists. | Stage index backfill, aliases and rollback, Kafka/Debezium updates, delete handling and lag below 500 ms. Plan cache invalidation for views, categories, search, sessions, boosts and rate limits. |

**Local search** — Use http://127.0.0.1:9200 and the two index names above. Omit the example API key locally. Check client 9.x versus Compose 8.19.1 before starting. On an isolated Docker host run npm run es:start from apps/api, then es:create-indices, es:create-aliases, es:reindex-listings, es:reindex-users and es:smoke-search via npm run. Use synthetic data. Verify /search/health and both aliases.

**Trust backlog** — Add duplicate and stock-image checks, prohibited-content review, scam text and price anomaly checks, human escalation and appeals. Reconcile the TRD risk thresholds at 30, 70 and 90 with mandatory manual approval. Validate outcomes against reviewed examples.

# 09 / Platform and mobile
## Architecture decisions to reopen
| Area | Current evidence | Remaining scope |
|---|---|---|
| Runtime | Next.js 16, React 19, NestJS 11, Prisma 6 and PostgreSQL. One modular Nest application with shared Prisma. | Delivery plan allows fewer deployables initially. Record a decision on boundaries, data ownership, gateway, broker, service split, orchestration and service mesh before claiming TRD §4 compliance. |
| API contracts | REST controllers and Socket.IO exist. Routes such as /listings and /media/listing-images differ from the TRD examples. | Publish OpenAPI and socket contracts. Decide versioned paths, envelopes, stable errors, feed cursors, presigned upload design and backward compatibility. Test all clients. |
| Infrastructure | 40 Prisma models and 44 migration directories. No full deployment pipeline evident here. | Compare migration history to each environment. Test clean setup, backups and restore. Define containers, CI, staging, rollback, secrets, TLS, CDN, central logs, tracing, metrics, alerts and incident owner. |
| Roles and privacy | Role and permission guards, ownership checks, audit records and account deactivation. The deactivation path retains original email inside a prefixed value. | Verify all role boundaries and seller document access. Define retention, anonymization, account deletion display, column protection and recovery. Confirm storage encryption and transport settings. |
| API safeguards | Validation pipes, image checks and some authentication throttling. main.ts uses origin true with credentials. | Configure explicit trusted origins. Review WebSocket origins, session policies, token rotation, parameterization, upload controls and global throttling. TRD requests 100 anonymous, 500 authenticated and 10 create requests per minute with headers. |

### Mobile work is open
The repository contains an Expo React Native starter in apps/mobile/App.tsx. The TRD specifies Flutter for Android and iOS. Choose the stack with the team before building screens. Re-baseline timing if a web-only pilot goes first.

1. Define navigation, presentation/domain/data layers, secure session storage, automatic token refresh, API errors, crash reporting, analytics and deep links. Verify current store and SDK requirements before implementing the dated TRD targets.
2. Deliver sign-in, verification, home feed, search, map/list/grid, filters, detail gallery, camera and draft posting, saved items, chat, offers, profile and seller management. Add offline recent/own listings, optimistic saves and queued uploads.
3. Implement image compression, cached thumbnails, Android signing and background uploads, iOS permissions and privacy manifest, universal links, Apple login, FCM/APNs, notification channels and device tests. Prepare internal builds and store release artifacts.

# 10 / Roadmap comparison
## All 24 delivery sprints
The original week numbers describe the plan. No sprint completion dates are assumed. Each cell gives its scope and remaining exit condition. Phase 0 covers weeks 1–2 and remains partial pending architecture decisions, benchmark notes, contracts, environments, backlog and release ownership.

| Sprint | Assessment | Sprint | Assessment |
|---|---|---|---|
| 01 | Partial • Auth exists. Finish CI, environments, gateway and mobile auth. | 02 | Partial • Profiles, categories and admin exist. Validate roles and mobile parity. |
| 03 | Partial • Listing wizard, media and lifecycle exist. Prove durable uploads and recovery. | 04 | Partial • Browse, details and favorites exist. Resolve ordering and indexed search. |
| 05 | Partial • Chat and in-app alerts exist. Prove offline push and mobile conversations. | 06 | Partial • Moderation exists. Close failed checks, deployment, performance and acceptance. |
| 07 | Partial • Indices, suggestions, aliases and reindex code exist. Verify live. | 08 | Open • CDC consumers, lag, safe cutover and rollback. |
| 09 | Partial • Dynamic and radius filters. Complete maps, saved queries and alerts. | 10 | Partial • Image checks and some cache use. Finish CDN, resizing, Redis and benchmarks. |
| 11 | Open • AI moderation and human escalation integration. | 12 | Open • Push delivery, beta stability, device testing and sign-off. |
| 13 | Partial • Transactions and development webhooks. Add real payment processing. | 14 | Partial • Fees and tiers exist. Fix approval order and add recurring plans. |
| 15 | Partial • Boost packages and expiry exist. Verify placement, slot limits and charges. | 16 | Partial • Listing analytics and reports exist. Add credits and full conversion tracking. |
| 17 | Open • Business messaging alerts and featured store subscriptions. | 18 | Open • Reconciliation, failure handling, fraud review and payment release gate. |
| 19 | Open • Price model, training data, range API, caching and low-data fallback. | 20 | Partial • Manual review exists. Add OCR, liveness, fallback and high-value category gates. |
| 21 | Open • Buyer escrow, disputes, fee and payouts. | 22 | Open • 360° tours, Arabic RTL, Urdu, Hindi and locale formatting. |
| 23 | Partial • Ratings exist. Build 0–1000 trust score and star mapping. Logistics is optional. | 24 | Open • Scale validation, audits, stores, incident readiness and release approval. |

### Phase gates
- **Phase 1 • Weeks 3–14** — Substantial web/API progress. Mobile, push, deployment and quality gates remain.
- **Phase 2 • Weeks 15–26** — Search infrastructure and filters started. Live validation, web cutover, moderation and beta readiness remain.
- **Phase 3 • Weeks 27–38** — Significant seller and wallet groundwork. Live money and recurring revenue remain gated.
- **Phase 4 • Weeks 39–52** — Manual document and review tools offer a foundation. Most advanced capabilities remain open.

# 11 / Restart backlog
## Suggested work order for two developers
This is a proposed ownership split. Assign actual people and estimates after reproducing the failures. Keep work on isolated data, protect the merge baseline and separate fixes from new features.

| Order and owner | Task | Ready to close when |
|---|---|---|
| 01 • Both | Review the merge, validate Elasticsearch and agree release scope. | One reviewed branch reproduces the baseline. A fresh checkout can start on a separate database. Web/mobile, limits and payment decisions are recorded. |
| 02 • API | Repair mock types and missing collaborators. Resolve mail configuration and quota expectations. | All type checks and existing suites pass without disabling assertions. Add boundary cases for time, statuses and parallel submissions. |
| 03 • Web and API | Finish search/location work and compare customer results with query inputs. | Fixed fixtures cover GPS denied, radius edges, parent and child categories, no matches, sort ties, paid, boosted and VIP sellers. URL refresh works. Record timings. |
| 04 • API | Make storage durable and migrate seven development uploads if the owners permit sharing. | New images persist after redeploy and load on another device. Existing assets survive migration. Private files remain inaccessible to unrelated users. |
| 05 • Web | Confirm complete buyer, seller and admin journeys using separate accounts. | Add browser tests for registration through moderation, search, save, chat, offers, ratings, expiry, reports and admin decisions. Verify narrow screens and keyboard use. |
| 06 • Both | Fix the paid state machine or disable paid paths for a free pilot. | No collection before approval, no unpaid visibility, no duplicate ledger effects. Free quota and refund totals agree across dashboards. |
| 07 • API | Configure production-safe authentication, email, SMS, permissions, origins and deployment. | No dev previews, mock payment success or test credentials available publicly. Staging has monitoring, backup restore and rollback evidence. |
| 08 • Web | Close disclosure and admin gaps. | Clear pending, rejected, unpaid, verified and expired labels. No sample data represented as customer inventory. Operator reports reconcile with controlled fixtures. |
| 09 • Both | Prepare the agreed pilot and remaining product roadmap. | Run the release checklist, assign owners for exceptions and create separate tracks for mobile, search, trust and revenue. |

**Suggested first demo** — A verified seller submits a free listing with real photos. An admin approves it. A second user finds it by radius, saves it and sends an offer. The seller accepts, marks it sold and sees it disappear from public results. Repeat after a deployment and confirm the photos and conversation survive.

# 12 / Release evidence and references
## Acceptance checklist
| Gate | Evidence required before claiming completion |
|---|---|
| Functional | Happy and failure paths per endpoint. Role and ownership matrix. Browser tests on phone and desktop layouts. Real devices for mobile. Repeat against a fresh database and an upgraded copy. |
| Quality | TRD §16 requests strict TypeScript, at least 70% service coverage, two reviews including one senior, web automation and mobile automation. Keep CI reports and failed-case reproductions. |
| Performance | Measure 500 requests/s per endpoint at P95 below 200 ms, search below 150 ms, chat round-trip below 100 ms, ten mobile photos below 5 s. Document workload and environment. Test the 100,000 concurrent-user goal separately. |
| Experience | Target LCP below 2.5 s on 4G. Mobile Lighthouse targets 85 performance, 90 accessibility and 90 best practices. Mobile cold start below 2 s and 60 fps. |
| Reliability | Test outages, failed deliveries, payment retries and restore. Monitor 99.95% monthly uptime, callback failures, search lag, upload failures and latency. |
| Trust and security | Verify phone and photo level, business documents and email, ID gates for motors/property, penalties and appeals. Record dependency scan, OWASP review, no unresolved high/critical findings and external review before revenue launch. |
| Product | Define listing-to-lead attribution and track the 15% six-month target, fraud below 2%, detection precision above 95%, retention, GMV and seller conversion. These are targets, not measured results. |

### Source index
- **Requirements** — docs/Classified_Marketplace_TRD.docx, v1.0.0, April 2026 final draft. §§1–5 goals and architecture, §§6–10 product and monetization, §§11–14 API and platform, §§15–16 roadmap and quality.
- **Planning** — docs/Classified_marketplace_Full_Delivery_Plan.docx, phase 0 and sprints 1–24. docs/Marketplace_Meeting_Addons_Summary.pdf, pages 1–3 items 1–39 and page 4 suggested phases. Conflicts are decisions for product approval.
- **Repository** — README.md, docs/database-notes.md, project-plan.md, api-notes.md and phase-1-web-scope.md. The last two describe an earlier state. Current module registration and connected routes supersede their prototype descriptions.
- **Implementation** — apps/api/src/app.module.ts, main.ts, module controllers/services and specs, apps/api/test, apps/api/prisma/schema.prisma and migrations. Web evidence lives under apps/web/src/app/(main), components/marketplace and lib. Mobile entry is apps/mobile/App.tsx.
- **Limits** — Repository evidence cannot establish external deployments, vendor status, private infrastructure, other branches, production traffic or stakeholder sign-off. Recheck the development data snapshot before migrating. Update this register with an owner, test result and release reference as each gap closes.
