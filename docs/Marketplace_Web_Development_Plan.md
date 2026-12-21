# Marketplace web app: two-developer development plan

Scope: customer website, seller dashboard, admin panel and the backend services they need. Mobile applications are excluded. Based on the 16 December 2026 review of commit f3b2e9a; estimates should be confirmed after the first sprint.

## Developer responsibilities

- Developer 1: API, database, search, permanent image storage, security, payments and deployment.
- Developer 2: customer/seller/admin screens, responsive design, API integration, accessibility and browser testing.
- Both: agree business rules, review changes and test full journeys using buyer, seller and admin accounts.

## Phase 1: finish the existing website — approximately 12–16 weeks

### Weeks 1–4: fix the foundation

- D1: repair failing API checks; fix monthly listing limits, category filters, price/newest ordering and boost/VIP ranking.
- D2: fix search/filter behaviour, duplicated controls, category display and narrow-screen layouts.
- Both: confirm release scope, seller approval rules, quotas and required notifications. Use an isolated test database.

### Weeks 5–8: finish accounts, photos and listings

- D1: make uploaded photos survive restarts/deployments; restore originals or identify photos needing re-upload. Secure API access, private documents and sessions.
- D2: finish registration, email/phone verification, password reset, login/logout and useful failure messages.
- Both: complete seller application/approval, drafts, dynamic fields, photo uploads/reordering, submission, moderation, editing, pause, sold, removal, renewal and expiry.

### Weeks 9–12: finish chat, dashboards and release setup

- D1: verify chat/offers, reconnect, unread counts, notification events, rating eligibility and report accuracy. Set up CI, deployment, monitoring and backups.
- D2: finish buyer/seller chat, seller dashboard, admin moderation and clear status labels. Add browser tests and check keyboard/mobile-browser usability.
- Both: remove misleading placeholder content from customer views and keep unfinished payment features unavailable. Verify role permissions and reporting totals.

### Weeks 13–16: test and release the free web pilot

- Test registration → seller approval → free listing → admin moderation → buyer search/save/chat/offer → sold.
- Confirm photos and conversations survive deployment; test backup restore, rollback and API outages.
- Finish loading, empty and error states, privacy/terms/support pages and basic page metadata.
- Release only after the owner accepts the journeys and serious security/data-integrity defects are resolved.

## Phase 2: improve web discovery — approximately 8–13 additional weeks

- D1: validate Elasticsearch on a real test cluster; add reliable index updates/retries and safe search cutover.
- D2: integrate autocomplete, relevance/distance sorting, maps, clustered pins and advanced filters.
- Both: build real saved searches, matching email/web-push alerts, preferences and unsubscribe controls.
- D1: improve image delivery with thumbnails/CDN and measured caching; support chat across multiple servers.
- Both: add scam/duplicate/prohibited-content checks with human review and appeals; test performance and search recovery.

## Phase 3: complete paid web features — approximately 10–15 additional weeks

- D1: enforce submit → approval → payment if required → activation. Never expose an unpaid listing or charge twice.
- D1: connect a real payment provider; secure callbacks, wallet top-ups, refunds, receipts and reconciliation.
- D2: finish checkout, payment retry/cancel states, wallet history and clear payment/status messages.
- Both: build recurring subscriptions; complete boost placement/expiry, lead credits, featured business profiles and seller analytics.
- Both: add WhatsApp Business lead alerts if selected; complete security/reconciliation review before enabling real charges.

## Later web features: estimate separately

- Arabic/RTL and other languages; 360-degree listing tours.
- AI price suggestions and advanced identity verification.
- Buyer payment holds, disputes and payouts, separate from the seller spending wallet.
- Advanced trust scores and larger-scale performance work.

## Completion checklist

- Automated checks pass and important buyer/seller/admin journeys have browser tests.
- Photos persist; private data and documents remain protected.
- Search results, quotas, listing status and dashboards agree.
- Real staging email/SMS delivery and required notifications are verified.
- Production has secure configuration, backups, monitoring and rollback.
- Each released paid feature passes duplicate-payment, refund and reconciliation tests.

Suggested order: free web pilot → better discovery → paid features → selected advanced features. The first three phases total approximately 30–44 weeks if delivered sequentially by two developers. This is a planning range, not a fixed deadline; re-estimate after the first two-week sprint. Preserve existing working features and avoid unrelated rewrites.
