# B06 Elasticsearch beta

The API client, Elasticsearch and Kibana are pinned to 8.19.1. The Docker development ports bind to localhost.

## Local website integration

On this Windows workstation the Elasticsearch distribution and data live in the ignored `.b06-local/elasticsearch-8.19.1` folder. The local node listens only on `127.0.0.1:9200` and uses a 512 MB Java heap. It has no authentication and should remain local.

From `apps/api`, the normal `npm run start:dev` command also starts the installed node when the local URL and feature flag are configured. To launch just Elasticsearch use `npm run es:local`. The launcher leaves an occupied port alone. Startup logs are in `.b06-local/es.log` and `.b06-local/es.err`. The node runs independently until stopped or the computer shuts down. On other machines use the Docker setup or install the matching distribution before enabling it.

The local API uses `ELASTICSEARCH_NODE=http://127.0.0.1:9200` and `MARKETPLACE_ELASTICSEARCH_ENABLED=true`. The flag controls candidate selection on the sorted public listings route. Set it to `false` and restart the API to return that route to PostgreSQL. Autocomplete separately tries Elasticsearch and falls back to PostgreSQL on errors. Other installations need a fresh index generation containing the location label and description substring mapping before enabling the flag.

Check `http://localhost:3001/search/health` for both aliases. On the website, type at least two characters in the homepage or search field. Use the arrow keys and Enter to choose a suggestion. Home suggestions open the listing or profile. On the search page a listing suggestion applies its title while preserving the current filters and sort.

The public listings response header `X-Search-Source` reports the candidate source. PostgreSQL checks visibility, fetches cards and supplies current promotion rules. A timeout, partial response, inconsistent index count or latest update time, or more than 2,000 matching candidates causes PostgreSQL fallback. The fallback uses the existing literal keyword matching. Fuzzy matches can differ. On recovery run `npm run es:release -- verify v1` with the active version number and rebuild a fresh pair if any changes were missed.

## Live rehearsal on 17 December 2026

The isolated Windows node used the official Elasticsearch 8.19.1 archive after SHA-512 verification. The test used a disposable PostgreSQL 19 instance with the project schema. No shared index, listing or account was changed.

| Check | Observed result |
| --- | --- |
| Initial backfill | Three public listings and one eligible user. Zero failed documents. |
| Smoke query | Three listings, one user and four combined suggestions for `te`. Both aliases resolved. |
| PostgreSQL comparison | Newest and ascending price returned `c, a, b`. Descending price returned `a, b, c`. The tied records kept the same order. Listing and user prefixes returned the same IDs as PostgreSQL. |
| Privacy | No private fixture marker appeared in stored source documents. Expired, unpaid and non-active ads, the admin and the deactivated account were excluded. |
| Alias rehearsal | Both aliases moved together from v1 to v2, then back to v1. Full source comparisons, counts, search and suggestions passed on each generation. |
| Post-rollback edits | The updated title appeared in search and suggestions. A second switch to the now-stale v2 was rejected. |
| Expiry and removal | Removed and expired documents disappeared from v1. A PostgreSQL expiry change hid a stale suggestion before the sweep. |
| Deactivation | User search and autocomplete hid the deactivated account before index removal. Final v1 verification found one listing and zero eligible users. |

The single node reported yellow health because it had no second node for the replica. Primary shards were available. This rehearsal did not test failover, concurrent production writes or production-scale throughput.

## Build and check a fresh cluster

Run these commands from `apps/api` with PostgreSQL configured and Elasticsearch reachable. The first two setup commands initialize v1 on a fresh cluster. Reindexing an existing alias is an upsert and cannot clear old documents. Use a fresh version for rebuilding an existing deployment.

```powershell
npm run es:create-indices
npm run es:create-aliases
npm run es:reindex-listings
npm run es:reindex-users
npm run es:release -- verify v1
npm run es:smoke-search
```

The jobs read batches of 500 rows and reject failed bulk operations. Verification compares each stored source document with its current PostgreSQL projection and checks counts for extra documents. Only active, unexpired free or settled listings and non-deactivated USER accounts are eligible. The mapper limits custom attributes to public fields. Private form answers, request metadata, credentials, contact details, KYC state, contact verification and login history stay out. Public text and images remain user supplied.

## Rehearse a switch and rollback

Use a fresh version number and confirm both existing aliases point to the expected version. Keep writes paused during final verification, switch and rollback rehearsal. There is no dual-write or change replay between generations. The switch checks both targets against PostgreSQL and moves both aliases in one Elasticsearch request. If verification fails, keep the working pair and build a fresh generation.

```powershell
npm run es:release -- prepare v2
npm run es:release -- switch v1 v2
npm run es:smoke-search
npm run es:release -- switch v2 v1
npm run es:smoke-search
```

After writes resume, an older version may be stale. A failed comparison prevents switching back to it. The web app can continue using PostgreSQL during recovery. Never point the development no-auth configuration at a public interface.

## Repeat the isolated test

Use a disposable empty database named `b06_test` on local port 55461 and a fresh single-node Elasticsearch 8.19.1 cluster named `b06-local` on local port 9216. These identifiers are checked by the live test. Set the environment only in a dedicated shell. Run the following from `apps/api` using the disposable services.

```powershell
$env:DATABASE_URL='postgresql://postgres@127.0.0.1:55461/b06_test'
$env:ELASTICSEARCH_NODE='http://127.0.0.1:9216'
$env:ELASTICSEARCH_LISTINGS_INDEX='listings_current'
$env:ELASTICSEARCH_USERS_INDEX='users_current'
npx prisma db push --skip-generate
npx ts-node test/b06-live.ts seed
npm run es:create-indices
npm run es:create-aliases
npm run es:reindex-listings
npm run es:reindex-users
npm run es:smoke-search
npx ts-node test/b06-live.ts
```

The live test changes the fixtures after rollback. Start with new disposable services for a repeat run. The comparison covers selected terms, prices, timestamp ties, prefix suggestions and account eligibility. Fuzzy relevance and every marketplace ranking rule still need representative traffic evaluation before web cutover.
