# B07 pilot — chat and offers

Scope follows the Final Marketplace Developer Plan B07, TRD sections 6.5 and 11.3 and meeting add-on 22. The pilot uses the existing NestJS messaging API, Socket.IO namespace and web inbox. No database migration is needed.

## A06 interaction check

Use `MessagingService.qualifyingInteraction(raterId, listingId)` on the server. The authenticated web equivalent is `GET /messaging/listings/:listingId/interaction`. It returns only `{"qualifies":true}` or `{"qualifies":false}` for the signed-in user.

The meeting notes leave the minimum interaction open. The pilot counts either of these in the same two-person conversation for that listing and its current seller.

- Each participant has sent at least one non-deleted text, image, file or offer.
- The seller accepted or declined the buyer's non-deleted offer.

Opening chat, automatic listing cards, system messages and an unanswered offer alone do not count. Sellers cannot qualify on their own listing. A block stops future messages and offer decisions. Prior exchanges remain available as evidence. A06 owns the separate purchase path and enforcement when saving a rating.

## Delivery and privacy

- Wait for `messaging:ready` before joining a conversation. After reconnect, the inbox reloads both conversation lists and the active history. A visible disconnected inbox refreshes over HTTP every five seconds while online. A draft still needs a successful send. After a timeout, check history before retrying.
- A saved message shows Sent. A live recipient acknowledges `message:new` with the message ID for Delivered. That acknowledgement is session-only. Read receipts persist and preserve the first read time. Background tabs defer marking messages read.
- Send and unread changes commit together. Only the seller can resolve a pending offer. A conditional update and the resulting system message commit in one transaction.
- Blocking applies in both directions across listings, including typing. Existing history, message reports and conversation reports remain accessible. Staff with support read permission can see open reports.
- The browser compresses JPEG, PNG and WebP inputs of up to 10 MB. Inline images and PDFs must fit within 512 KiB after processing. The API checks the declared type, base64 encoding, size and file signature. This is not malware scanning. Existing HTTPS attachment links still point to external hosts.
- AES-256-GCM protects new message bodies and payloads including attachments. Structured offer amount, currency and status remain queryable database fields. Notification previews use generic text. Old plaintext rows and historic notifications are unchanged.

## Configuration

Provide the same secret `MESSAGE_ENCRYPTION_KEY` to all API instances. It must be 32 random bytes encoded as base64. Keep keys outside source control. Before rotating, put previous base64 keys in the comma-separated `MESSAGE_ENCRYPTION_PREVIOUS_KEYS` setting on every instance. Retain old keys while history depends on them. Development retains the original JWT-derived fallback. Production encryption requires a valid dedicated key.

Terminate HTTPS and WSS with TLS 1.3 at the deployment edge. Local tests used loopback HTTP and WS. This pilot uses a single API instance. Multi-instance presence and real device push delivery remain separate deployment and mobile work.

## Repeatable checks

Install the existing API and web dependencies. The live test uses the web Socket.IO client and starts its own Nest server. Use a disposable local PostgreSQL database with the Prisma schema already applied. Set `B07_TEST_DATABASE_URL` in the test shell. The test creates isolated fixtures, removes them on completion and substitutes notification providers.

From `apps/api` run

```powershell
npm.cmd test -- messaging --runInBand
node -r ts-node/register/transpile-only test/b07-live.ts
```

The live test covers two reconnects, a competing accept and decline, delivery and read events, encrypted storage, attachments, a third account, blocked messages and offers, reports and interaction eligibility.

The browser check used two isolated Chrome sessions running the inbox component against a local Nest server. Disconnect the seller, send a buyer offer, reconnect and accept, then send a PDF. Block the buyer from the seller session and verify the buyer's Send button becomes disabled. Repeat with both Socket.IO transports unavailable to exercise HTTP refresh.
