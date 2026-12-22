# B15 saved searches

Apply the Prisma migrations and regenerate the API client before starting the API. Use the existing MailService settings and set WEB_APP_URL to the public web origin so listing and unsubscribe links work on other devices.

## Behavior

- A signed-in user applies filters on /search and chooses Save search. /saved lists account-owned searches. Opening a search restores the applied criteria and sort.
- In-app alerts and price drops start enabled. Email is opt-in and requires a verified address. The account-wide price-drop switch in /notifications takes precedence.
- The API checks on startup and every five minutes. The first save records current public matches without sending a backlog. Matching uses PostgreSQL listing filters, category descendants, attributes and radius. Elasticsearch ranking and fuzzy results can differ. The user's own listings and deactivated sellers are excluded.
- A match alerts once per user and listing across overlapping searches. A lower observed price in the same currency produces a separate event. Polling can miss changes reversed between checks. Failed sends are retried while the listing still matches. SMTP cannot guarantee exactly-once delivery after an ambiguous network failure.
- Unsubscribe on /saved turns off both channels for that search. Resume resets its baseline. Remove deletes the search and its recorded prices. Another subscribed search or a separately saved listing can still trigger its own alerts.

## Verification

Use an isolated local PostgreSQL database with the current schema, set B15_DATABASE_TEST=1 and DATABASE_URL pointing to 127.0.0.1, then run `npm test -- saved-searches --runInBand` from apps/api. These tests use simulated mail delivery.

For a deployment check, save a filtered search, sign in from another browser and reopen it. Opt into email on a verified test account. Publish a matching listing using a different account. Check for a single notification and email across two sweeps, reduce the published price and verify the price alert. Follow the email link to unsubscribe and publish a second match. Confirm no further alerts for that search.
