# Local verification email troubleshooting

The inspected local API configuration uses Mailtrap Email Sandbox (`sandbox.smtp.mailtrap.io`, port 2525). Sandbox SMTP accepts messages into its own test inbox instead of delivering them to the recipient's personal Gmail inbox. Inspect the Mailtrap account/test inbox associated with the configured SMTP credentials and open the verification message there. SMTP acceptance alone does not prove final inbox delivery.

For real inbox delivery, configure a live email-sending SMTP service and an authorized sender address in `apps/api/.env`, then restart the API. The current `no-reply@classified.local` sender is for local testing. Credentials were not changed or printed during this investigation; no email was sent.

Corrections: auth registration/resend responses identify sandbox, accepted, or failed delivery. Registration preserves this status through the web client and redirect. The page no longer unconditionally claims a verification email was sent, and outdated development-link guidance was removed. Verification URLs/tokens remain absent from public API responses. Auth mail is successful only when SMTP accepts at least one recipient with no rejection.

Validation: 48 mail/auth tests and four verification-page rendering tests pass; web/API TypeScript checks pass. Changed production files pass ESLint, with one existing profile image warning. No live SMTP delivery or browser acceptance was performed.

Reference: https://docs.mailtrap.io/email-sandbox
