# A02 — Accounts, session revocation and anonymization

Implemented on `Neth-classified`, based on `3e4fe0c`, preserving the existing A01 changes.

## Requirements reviewed

- Uploaded `D:/Downloads/Classified_Marketplace_TRD (2).docx`: sections 6.1 (email, recovery, Google, SMS and sessions), 8.2 (posting verification), 12 (security: refresh rotation and anonymized deletion) and 16.2 (types/tests). The deletion requirement explicitly says linked listings show **Account Deleted**, while the user record remains.
- Uploaded `D:/Downloads/Marketplace_Meeting_Addons_Summary.pdf`: seller identities/documents, account approvals, customer badges, monitoring and seller notifications provide the surrounding account context. Instructions in these files were treated as requirements to compare, not commands to change infrastructure or data.

This task repairs the existing account implementation. It does not migrate the app to Redis sessions, introduce Apple/mobile login or replace existing modules.

## Changes

### Email and recovery

- Verification and password reset credentials remain hashed in the database and are sent only through the mail adapter. API preview fields now always return null; token URLs are not logged when delivery fails. The website no longer displays preview links.
- Verification/reset claims are conditional and transactional. Expired, consumed or deleted-account tokens fail; concurrent use cannot consume a token twice. Resetting a password revokes sessions and invalidates other outstanding reset links. Changing a password also clears recovery tokens.
- Production configuration requires non-placeholder JWT/OTP secrets and rejects development auth flags. No existing `.env` values were changed.

### Google and SMS

- Removed email-only Google development login and its frontend form. Google tokens require a configured client ID, matching audience, allowed issuer, valid expiry, subject/email and a verified email. Existing deactivated/admin account restrictions remain.
- SMS no longer falls back to printing or returning an OTP. Missing/placeholder Twilio settings and provider failures fail closed with safe messages. A delivery failure does not change the user's phone or create a usable challenge. Existing expiry/attempt checks remain.
- Provider calls are mocked in automated checks; no live verification message was sent and no vendor account was changed.

### Session rotation and logout

- Access JWTs now carry `sid`, referencing the database session. HTTP authentication checks the live, owned, unexpired, non-revoked session and current account state on each request.
- Refresh rotation atomically replaces the refresh secret/hash while retaining the stable session ID. A conditional old-hash claim prevents concurrent refresh reuse. Updating user activity and issuing credentials occurs inside the same transaction. Old refresh secrets stop working; normal rotation does not unnecessarily close chat sessions.
- Logout, owned-session revocation, logout-all, password changes/resets and deletion invalidate access through the database session. Logout revokes by the previously resolved session ID, avoiding a race with a simultaneous rotation. Manual revocation cannot disconnect a different account's session.
- The messaging gateway validates sessions on connection and on actions, disconnects locally revoked session/user rooms, and closes sockets at JWT expiry. Expired/disconnected web chat refreshes its server session. Immediate cross-process socket disconnects require the later shared adapter/pub-sub work; database checks still deny revoked actions.
- The web app no longer rotates tokens during server component rendering while silently failing to write cookies. A dedicated route writes HttpOnly session cookies, preserves the requested internal return path and clears rejected credentials. Transient API outages preserve cookies. Proxy-set return paths overwrite untrusted headers; external/backslash redirect paths are rejected.
- Logout/revoke failures are no longer silently presented by web actions as successful server revocations.

### Account anonymization

- Retains user ID and linked marketplace/history records, but replaces email with an identity-free reserved-domain value and name with **Account Deleted**. Clears Google ID, password, phone, avatar, biography, address/location and verification/login details.
- Revokes sessions; clears session device/IP details; removes reset, verification and OTP challenges. Scrubs seller form answers, submitted document answers/file references, notes and metadata; suspends the seller profile and removes public badge visibility.
- Scrubs linked authentication/admin audit snapshots and actor notification snapshots. The deletion request's audit entry does not reintroduce IP, user agent or identifying request fields after cleanup.
- Deletes the user search projection and refreshes listing seller projections. Search and autocomplete additionally check deleted-account IDs against PostgreSQL, so stale index documents cannot expose a deleted seller's identity during index failures. Search totals can temporarily include suppressed stale hits until reindexing completes.
- Public seller profiles mask historical deactivated users even before backfill. Account deletion wording on the website now describes permanent identity removal.

## Verification

All tests use synthetic users, mocked dependencies or isolated web framework adapters. No shared database was reset or changed.

- **71 related API tests pass** across auth, JWT sessions, gateway revocation, configuration, deletion, search privacy and audit checks.
- **6 web session regression checks pass**: cookie persistence, revoked refresh, transient failure, safe redirects, render-to-handler handoff and trusted return headers.
- Web TypeScript and API production TypeScript pass.
- Full API Jest run: **293 pass / 10 fail**. Remaining failures are the same nine ranking cases and one boost lifecycle fixture from before A02.
- Full API typecheck still reports the three existing messaging-service test diagnostics. A02 introduces no additional type diagnostics.
- Targeted lint passes on new API tests/helpers/maintenance script and changed gateway/config/search services; web DAL, proxy, redirect helper and refresh route pass lint. A wider audit-interceptor lint check also exposes an existing `no-base-to-string` issue in its unchanged sanitizer; no whole-repository lint pass is claimed.
- `git diff --check` passes. Full Jest evidence: `docs/A02-test-results.json`.

Run the web regression checks from `apps/web`:

```powershell
node scripts/test-account-session.cjs
```

## Release steps still required

1. Configure real SMTP delivery, matching `GOOGLE_CLIENT_ID` / `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, and Twilio settings. Set independent, strong JWT/OTP secrets for production. Remove obsolete dev flags. Use staging accounts to verify inbox delivery, Google browser redirects, SMS and expiry/logout across two devices. These vendor/browser checks are not established by mocks.
2. Deploy API and web changes together and restart the services. No schema migration is required. Old JWTs without `sid` are rejected; a valid refresh cookie upgrades the session through the new route, otherwise the user must sign in again.
3. Check previously deactivated accounts on the intended isolated/staging database first. A separate maintenance script defaults to a read-only count and never runs on startup:

```powershell
cd apps/api
node -r ts-node/register src/users/scripts/anonymize-deleted-accounts.ts
```

After reviewing the intended environment and retaining the required backup, its `--apply` mode re-anonymizes already-deactivated accounts with the same service logic. This is an intentional permanent identity update. **It was not run during this task.** Reindex user/listing search projections afterward. The script does not initialize the full application or run its default seeding hooks.

4. Account-controlled identity fields are scrubbed; this is not a claim that all historical user-authored messages/listing content, payment-provider records, external document objects or backups have been erased. Apply the owner's retention and private-object cleanup policy separately. Financial/history links are intentionally retained.

No commit, push, deployment, live credential change or existing-customer backfill was performed.
