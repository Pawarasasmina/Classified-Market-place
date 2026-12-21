# B08 seller alerts

The scope follows the [developer plan](FINAL_Marketplace_Developer_Plan.pdf), [meeting item M37](Marketplace_Meeting_Addons_Summary.pdf) and [TRD section 12](Classified_Marketplace_TRD.docx).

## What to expect

| Event | Where the alert opens |
| --- | --- |
| Seller approval, rejection or suspension | Profile |
| Free listing approved or boost activated | Public listing |
| Listing approved with a fee | Listing checkout, with the pilot payment gate intact |
| Rejection, removal, pause or expiry | My listings |
| Listing fee request or success | Listing checkout |
| Failed listing fee | Transaction history |
| Wallet credit or top-up status | Wallet |
| Boost payment or end of promotion | Boost checkout |
| Customer feedback | Seller feedback on My listings |
| Price drop on a saved item | Public listing after approval |
| Listing or paid boost approaching expiry | My listings |
| Buyer enquiry or offer | Messages for that conversation |

A seller approval and a fee request are distinct events. A successful wallet top-up and its payment confirmation share one receipt. The recipient and event key identify a delivery. The database writes the receipt with the notification and keeps the receipt after dismissal. Replays preserve read state. Existing notifications from before B08 have no receipts.

The bell and notification center refresh after changes in the current tab, on a storage event from another tab, on focus and every 30 seconds while visible. The unread filter uses server pagination. The API checks recipient ownership.

## Deployment

Apply the additive Prisma migration `20261221120000_b08_seller_alerts` through the usual database deployment process before starting the updated API. Generate Prisma Client from the updated schema. The migration adds alert receipts, preferences and pending price comparisons. It does not modify existing payment or notification rows.

The API checks for 24-hour reminders and published price drops at startup and every five minutes. Listing expiration also runs every minute. Price changes in different currencies are excluded. Users can turn off price drops and reminders under Notifications → Alert settings. Approval, payment and other core in-app events stay on.

WhatsApp is off by default. Use [360dialog template messaging](https://docs.360dialog.com/docs/resources/templates/sending-template-messages) with approved, fixed text templates that have no variable parameters. Configure the API key, approved lead and offer names and language using the variables in `apps/api/.env.example`. Set `WHATSAPP_ENABLED=true` only after template approval. Keep credentials in the deployment secret store.

The seller must opt in separately for each WhatsApp event and have a verified international phone number. Reverification invalidates previous consent. Muted conversations are excluded. The first eligible buyer enquiry per conversation and each offer have separate send keys. No chat body or financial data is forwarded. The service claims each send before contacting the provider. A failed or ambiguous response is logged without automatic retry. Provider acceptance does not confirm handset delivery.

## Verification

Use a disposable local PostgreSQL database with the full schema. The expiry worker scans all eligible rows, so keep the sandbox isolated. From `apps/api` with `DATABASE_URL` already pointing to that sandbox, run these PowerShell commands.

```powershell
$env:B08_DATABASE_TEST = '1'
$env:A05_DATABASE_TEST = '1'
$env:A09_DATABASE_TEST = '1'
node node_modules/jest/bin/jest.js --runInBand --testPathPatterns='notifications|listing-billing.database|finance-reconciliation.database'
```

Check that two concurrent approvals create a single request and that paying twice yields one debit and one success alert. Replay the sandbox provider events, dismiss a failed payment alert and verify the replay leaves it dismissed. In two tabs, mark one item read, switch it back to unread, open it and delete it. The badge and center should agree in both tabs. The automated WhatsApp test mocks HTTP. A live approved-template delivery test still requires an opted-in test number.
