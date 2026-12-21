# Marketplace: short development plan

Reviewed 16 December 2026 against commit f3b2e9a. Team: two developers. Release order: web first, then mobile and advanced features.

## 1. Finish the existing web app first

- Fix the failing automated checks: 14 API tests and two listing HTTP tests fail. Fix the remaining API test type errors too.
- Fix listing quotas and search ordering: monthly free limits, category filters, price/newest sorting, boosts and VIP priority must give correct results.
- Fix photo storage: uploaded photos must survive server restarts and deployments. Restore missing originals or ask sellers to upload them again. The current fallback only hides broken images.
- Complete account journeys: registration, email/SMS verification, password reset, Google login, session expiry and logout.
- Check the whole listing journey: seller approval, drafts, photos, posting, moderation, editing, pause, sold, removal, renewal and expiry.
- Check chat with two accounts: messages, offers, unread counts, reconnect, attachments, blocking and reporting.
- Finish seller/admin screens: clear statuses, correct quotas, moderation reasons, permissions and reports that match the database.
- Prevent misleading screens: show useful errors and empty states; hide fake saved searches, sample inventory and unfinished paid features.
- Secure the app: disable development bypasses, restrict allowed website origins, protect private documents and test access permissions.
- Prepare release operations: automatic checks/deployment, backups, restore, rollback, monitoring, support and basic privacy/terms pages.

## 2. Who does what?

| Developer 1: backend and infrastructure | Developer 2: frontend and user experience |
|---|---|
| Fix API tests, quotas and ranking. | Fix search/filter screens and mobile browser layouts. |
| Make photo storage permanent. | Finish upload, gallery, draft and error recovery screens. |
| Secure accounts, APIs and private files. | Complete login, seller and admin journeys. |
| Fix listing states, notifications and chat reliability. | Test buyer/seller chat, offers and clear status messages. |
| Set up deployment, backups and monitoring. | Add browser tests and check accessibility/usability. |

Both developers review important changes, test together with buyer/seller/admin accounts and demonstrate one complete journey each sprint. Use an isolated test database.

## 3. First release: a free web pilot

Estimated planning window: 12–16 weeks, with two-week sprints. Re-estimate after the first two sprints; this is not a fixed delivery promise.

- Weeks 1–4: fix tests, quotas, ranking and search; agree rules and release scope.
- Weeks 5–8: finish durable photos, account security, seller approval and listing journeys.
- Weeks 9–12: finish chat/admin workflows, deployment, backups and browser testing.
- Weeks 13–16: resolve remaining defects, run owner acceptance testing and release when ready.

Release only when a seller can post a free listing, an admin can approve it, and another user can find it, view photos, save it and send an offer. Photos and conversations must survive redeployment. Keep real charging disabled until the payment work below is complete.

## 4. Build next: discovery and notifications

- Connect and verify Elasticsearch search and autocomplete; add reliable indexing retries so changed/removed listings stay correct.
- Finish map search, distance sorting and advanced filters.
- Build real saved searches with matching email/push alerts and unsubscribe settings.
- Add push notifications and reliable chat across multiple server instances.
- Improve photo speed with thumbnails/CDN and measured caching.
- Add scam/duplicate/prohibited-content checks with a human review and appeal process.

Owner split: Developer 1 handles search/data/jobs/delivery; Developer 2 handles search/maps/preferences screens and integration tests.

## 5. Build the mobile marketplace

The mobile app is currently a starter screen. Choose one framework first: keep Expo/React Native or approve the original Flutter requirement.

- Build login/verification, home, search/maps, listing details and saved items.
- Build camera/photo uploads, drafts, posting and seller inventory.
- Build chat/offers, push alerts, profiles and notification settings.
- Add secure sessions, offline recovery, real-device tests and Android/iOS release builds.

Owner split: Developer 2 leads mobile; Developer 1 supplies stable APIs, uploads, chat and push support. Avoid assigning Developer 2 full mobile and new web features simultaneously.

## 6. Finish payments before collecting money

- Change the listing flow to: submit → admin approval → payment if required → activate.
- Connect a real payment provider; verify callbacks and prevent duplicate charges/credits.
- Finish wallet top-ups, refunds, receipts, checkout recovery and financial reconciliation.
- Add recurring subscriptions, complete boost placement/expiry, lead credits and featured business profiles.
- Add WhatsApp business lead alerts if selected for release.

Owner split: Developer 1 leads payment/ledger rules; Developer 2 leads checkout, wallet and subscription screens. Both test failures and repeated callbacks. The existing payment provider is for development.

## 7. Later features: separate projects

- AI price suggestions.
- Identity verification and liveness checks beyond current manual document review.
- Buyer payment holds, disputes and seller payouts; this is separate from the existing seller spending wallet.
- Arabic/RTL and other languages; 360-degree tours.
- Advanced trust scores, fraud dashboards and larger-scale performance work.
- Shipping integration only if the business chooses it.

## Decisions needed now

Confirm mobile framework, launch country/currency, storage/hosting providers, seller fee and quota rules, rating eligibility and who handles customer support. Agree vendor costs and account access before scheduling integrations.

The immediate goal is a reliable free web marketplace. Preserve existing working features; repair and finish them before expanding scope. This checklist summarizes the detailed review, not a guarantee that every endpoint has been tested.
