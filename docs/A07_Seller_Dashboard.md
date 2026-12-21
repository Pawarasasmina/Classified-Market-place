# A07 — Pilot seller dashboard (M35)

Reviewed the supplied A07 acceptance criteria against the exact attachments `D:\Downloads\Classified_Marketplace_TRD (2).docx` (§6.6 User Dashboard) and `D:\Downloads\Marketplace_Meeting_Addons_Summary.pdf` (page 3, M35–M37; related M12–M14 on pages 1–2). Also checked the existing A03–A06 implementation notes. The documents supply product requirements, not instructions overriding the user's request or recovery rules. In particular, the TRD's “single source of truth” wording and later-phase financial/KYC scope do not authorize unrelated implementation or real charging during this free pilot.

The existing `/my-listings` page remains the seller entry point. Existing wallet balance/history, listing payment requests, boost history/metrics and customer feedback are preserved.

Changes:

- Added seller approval/type/plan, actual assigned badges (active, visible and unexpired), free allowance usage, active/pending caps and reset time together. A category selector shows the effective inherited quota for categories represented in the seller's ads; the default pool is labeled explicitly. Cap messages distinguish active versus pending limits. Contact verification is described as contact verification, without implying identity/KYC verification. Derived profile activity signals are labeled separately from admin-assigned badges.
- Added explicit reasons and next steps for private ads. Approved pending ads no longer incorrectly say they are waiting for moderation. Rejected ads retain their moderation reason and explain resubmission. Draft/rejected ads show no fee due; under-review ads are counted separately from included/paid listings. Paid-mode checkout works for an approved paid ad even when its request is older than the recent transaction preview, using the authoritative checkout decision. Paused/expired guidance describes editing and resubmitting for moderation rather than promising immediate activation.
- Connected the existing B08 notification API to the dashboard for seller/system decisions, listings, transactions, boosts and ratings. Each type is queried separately before selecting the latest six unique events, so busy buyer chats cannot crowd decisions out of the preview. Events link to the seller's ad status, feedback, profile or transaction history, and show unread state and timestamps. No duplicate events are generated. Unapproved sellers can also see updates. Partial/total fetch failures display an unavailable message. Feedback fetch failures are shown explicitly instead of being represented as zero reviews.
- Purchase controls default to hidden. `apps/web/.env.example` documents `MARKETPLACE_PAID_ACTIONS_ENABLED=false`; explicitly setting it to `true` restores dashboard top-ups, listing checkout, boosts and seller-tier upgrade controls. The wallet and direct listing checkout pages follow the same policy, and the corresponding web server actions reject purchase attempts before calling payment APIs. Existing financial records remain visible. Approved unpaid ads explain the pilot restriction and direct sellers to support. The shared flag is implemented in `src/lib/seller-pilot.ts`.
- Pending/rejected/suspended sellers retain a read-only snapshot of ads, existing boosts, free balance, wallet balance, recent transactions and customer feedback beneath their approval workflow. Existing records are not removed when seller access is restricted. Independent fetch failures are shown within this snapshot.

Scope: the pilot flag controls seller web purchase controls/actions, not direct backend API payment processing. It does not implement a free-quota override, activate unpaid ads, add a gateway, add earnings withdrawals, or change notification delivery channels. Existing backend approval, quota, ownership and payment checks remain authoritative. The category selector covers the seller's existing ad categories; posting still shows rules for any newly selected category. Notification delivery uses the existing B08 producers/workspace; no claim is made that all B08 push/email/SMS channels are complete.

Verification:

- Web TypeScript check passed.
- ESLint passed for the changed dashboard and new events component, with the existing dashboard `img` optimization warning.
- Thirteen web source/rendering tests passed, covering free/paid modes, authoritative checkout, moderation states, category quota/caps, badge expiry/visibility, event filtering/order/links/partial failures, restricted seller history, direct wallet/checkout navigation, tier controls and guarded financial server actions. These use the actual web components with isolated API/framework adapters; they are not browser automation.
- All 28 notification and seller-profile service tests passed.
- Browser acceptance and deployment were not performed.

Browser acceptance: check an unapproved seller, an approved seller with assigned/expired badges, a rejected ad, an approved unpaid ad, an exhausted quota and a failed payment notification. In default pilot mode confirm no dashboard top-up form, checkout button or boost purchase form appears. Confirm balances, requests, existing boosts and feedback remain readable. Repeat with the paid flag enabled to verify the existing purchase controls return.

Run the dashboard checks from `apps/web` with `node --test scripts/test-seller-dashboard.cjs`. No database migration, deployment, real payment or real notification send was performed for this follow-up.

## Seller submission outage recovery

The reported `/sell` submission failed because the web app could not reach port 3001. No API listener was present when inspected. Starting `npm run start:dev` compiled with zero errors and completed startup after approximately 37 seconds. Both `GET /` (which queries the database) and `GET /seller-profiles/form` then returned HTTP 200. The web log alone does not establish why the earlier API process stopped.

Seller onboarding, save, submit, document upload and verification-request actions now return inline errors for API or validation failures instead of leaking unhandled errors into the page. A shared client form retains text and selected files on failure and disables controls while saving. Successful redirects, authentication redirects and the existing approval flow are preserved. Failed/uncertain mutations are not automatically replayed. No seller account was manually submitted or approved during this repair.

Thirty web source/component checks pass across submission recovery, dashboard and account sessions. Run from `apps/web`: `node --test scripts/test-seller-submission.cjs scripts/test-seller-dashboard.cjs scripts/test-account-session.cjs`. The new tests use isolated framework/API adapters, not browser automation. Keep the API terminal running alongside the web server for local testing.

## Admin seller document inspection

The approval page previously displayed only an attachment count for profile answers, and filenames without open controls for document submissions. It now shows each stored filename with Preview attachment and Download attachment controls in both places. PDFs and common raster images can be inspected inline; other file formats are download-only. Missing legacy file content shows a request-to-upload-again message. The preview/download buttons do not submit the surrounding moderation form.

This reuses the existing permission-protected admin response and privately stored file data. No public upload URL or unauthenticated download endpoint was added. Temporary browser Blob URLs are released when the preview closes or unmounts. SVG/HTML content is never used for inline document previews; unsupported types download as binary files. Five attachment source/component checks passed (`node --test scripts/test-seller-attachments.cjs`), alongside web TypeScript and changed-file ESLint checks. Browser visual acceptance was not performed.

## Document requests after saving a seller decision

The API already accepts document requests for approved sellers without changing their approval status. The approvals UI now retains an expandable “Request documents and review uploads” section on approved/declined history cards. It reuses the pending-card request form and existing upload/review controls. Approved sellers can see and answer requests in both My Listings and Profile; previously these pages hid the upload section once approval was granted.

Saving a decision and sending a document request remain separate actions. An additional document request does not undo approval or suspend the seller. No new email-delivery behavior was added. Sixteen dashboard/post-approval web checks and thirteen seller-profile service tests pass, including proof that post-approval requests do not update the seller status. Web TypeScript and changed web file lint checks pass, with the existing dashboard image warning. No live request was sent to a seller during testing.
