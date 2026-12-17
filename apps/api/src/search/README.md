# Elasticsearch Search Architecture

Sprint 7 adds the Elasticsearch foundation for marketplace search. This package currently includes the Elasticsearch client factory, index and alias constants, production-ready mappings, command-line scripts for creating versioned indices and stable aliases, read-only search endpoints, the reusable listings indexing foundation, and listing lifecycle synchronization.

B06 includes bulk backfills, PostgreSQL comparison and a guarded alias switch. See [B06 live validation](../../../../docs/B06_Elasticsearch.md) for the rehearsal and rollback procedure. With MARKETPLACE_ELASTICSEARCH_ENABLED=true, the sorted public listings route uses Elasticsearch for candidates and PostgreSQL for visibility, card data and ranking. See the linked guide for local startup and fallback behaviour.

## Local Setup

The local Elasticsearch stack is defined in the repository root:

```txt
docker-compose.elasticsearch.yml
```

It starts:

- Elasticsearch `8.19.1` on `http://localhost:9200`
- Kibana `8.19.1` on `http://localhost:5601`

From `apps/api`, use:

```bash
npm run es:start
npm run es:logs
npm run es:stop
```

Environment variables must be configured before running Elasticsearch scripts. The API client reads its connection settings through `config/elasticsearch.config.ts` and the reusable factory in `elasticsearch.client.ts`. `ELASTICSEARCH_NODE`, `ELASTICSEARCH_LISTINGS_INDEX`, and `ELASTICSEARCH_USERS_INDEX` are required. `ELASTICSEARCH_USERNAME` and `ELASTICSEARCH_PASSWORD` are optional for local no-auth clusters, but must be provided together when auth is enabled. Do not hardcode Elasticsearch URLs, usernames, passwords, index names, or aliases in feature code.

## Files

Key search architecture files:

- `search.module.ts`: Nest module for search providers and routes.
- `search.controller.ts`: `/search` controller for health, listings, users, and autocomplete endpoints.
- `search.service.ts`: injectable service for search health checks and read-only Elasticsearch queries.
- `elasticsearch.client.ts`: reusable Elasticsearch client factory and Nest provider.
- `elasticsearch.constants.ts`: injection token for the Elasticsearch client.
- `elasticsearch.types.ts`: Elasticsearch client option types.
- `constants/elasticsearch-indices.constants.ts`: centralized versioned index names and aliases.
- `mappings/listings-v1.mapping.ts`: `listings_v1` mapping definition.
- `mappings/users-v1.mapping.ts`: `users_v1` mapping definition.
- `queries/`: Elasticsearch query builders.
- `indexers/`: reusable document indexing foundations.
- `jobs/` reads public records in batches for backfill and verification.
- `dto/`: request validation DTOs.
- `scripts/create-indices.ts`: idempotent versioned index creation script.
- `scripts/create-aliases.ts`: idempotent alias creation script.
- `docs/searchable-fields-review.md`: TRD searchable field coverage checklist.

### SearchModule Structure

The `search/` folder is organized for Sprint 7 search work.

- `mappings`: Elasticsearch index definitions for versioned indices.
- `constants`: centralized index and alias names.
- `scripts`: local/staging setup scripts for indices and aliases.
- `queries`: Elasticsearch query builders for listings and users.
- `indexers` maps public listings and users.
- `jobs` handles backfills and verification.
- `dto`: request validation DTOs for search and autocomplete.
- `docs`: architecture and review documentation.

`SearchModule` is registered in `AppModule` and exposes search endpoints plus reusable Elasticsearch helpers.

### SearchModule Foundation

The SearchModule currently wires:

- SearchController
- SearchService
- ElasticsearchService
- Elasticsearch client provider

Current scope:

- module wiring only
- search health checks
- read-only listing, user, and autocomplete query execution
- reusable listings indexing provider registration
- listing create, update, moderation, expiration, and removal synchronization
- no reindex jobs yet

### ElasticsearchService Wrapper

The ElasticsearchService provides:

- connection checks
- cluster health helpers
- safe search wrapper
- index document helper
- delete document helper
- bulk helper
- reusable error handling

It does not run Elasticsearch calls during application startup.

### Listings Indexer

`ListingsIndexer` maps application listing data to the `listings_v1` Elasticsearch document format.

It provides:

- `indexListing(listing)`: maps a listing payload and indexes it into the `listings_current` alias.
- `deleteListing(listingId)`: deletes a listing document from the `listings_current` alias.
- `mapListingToDocument(listing)`: safely converts listing, category, seller, image, analytics, date, Decimal, and BigInt values into the approved search document shape.

The indexer uses `LISTINGS_CURRENT_ALIAS`; it does not write directly to `listings_v1`.

It is registered in `SearchModule` and consumed by `ListingsService`. The indexer is not called automatically during application startup.

### Listing Synchronization

PostgreSQL remains the source of truth for listings. Elasticsearch is maintained as a searchable projection through `ListingsIndexer`.

Current synchronization behavior:

- Create -> ACTIVE listings are indexed into `listings_current`; non-ACTIVE listings are skipped until approval or publication.
- Update -> ACTIVE listings are reindexed, overwriting the existing Elasticsearch document.
- Delete/removal -> listings that were ACTIVE are deleted from `listings_current`.
- Approval/publication -> listings transitioning to ACTIVE are indexed.
- Rejection, removal, pause, draft resubmission, expiration, and other non-ACTIVE transitions -> listings that were previously ACTIVE are deleted from Elasticsearch.

Elasticsearch synchronization runs only after the PostgreSQL write succeeds. Synchronization errors are logged safely and do not roll back or fail the database operation.

### User Synchronization

PostgreSQL remains the source of truth for users, seller profiles, and ratings. Elasticsearch is maintained as a searchable projection through `UsersIndexer`.

Current synchronization behavior:

- User create -> the user document is indexed into `users_current`.
- User update -> searchable profile fields are reindexed into `users_current`.
- User delete/deactivation -> the user document is deleted from `users_current`.
- Profile update -> seller profile and business fields are reindexed.
- Business verification -> verified seller status changes are reindexed.
- KYC/seller approval update -> seller profile review status and legacy seller tier changes are reindexed.
- Rating changes -> seller reputation, average rating, and review count fields are reindexed.

Elasticsearch synchronization runs only after the PostgreSQL write succeeds. Synchronization errors are logged safely and do not roll back or fail the database operation.

### Search DTOs

DTOs prepared:

- SearchListingsDto
- SearchUsersDto
- AutocompleteQueryDto

They validate search filters, sorting, pagination, and autocomplete query parameters before future Elasticsearch query builders use them.

### Listings Query Builder

The listings query builder converts SearchListingsDto into an Elasticsearch SearchRequest.

Current support:

- keyword search
- category filters
- price filters
- status filters
- seller filters
- city/area filters
- location radius filter
- sorting
- pagination

Searches use `listings_current` alias instead of direct versioned index names.

## Mappings

Current versioned indices:

```txt
listings_v1
users_v1
```

Both mappings use:

- `dynamic: false`
- `lowercase_normalizer`

Shard and replica counts are left to Elasticsearch defaults so the same mappings work for Elastic Cloud Serverless and local development.

`dynamic: false` ensures only approved marketplace fields are indexed. This protects the search cluster from accidental field growth and helps prevent sensitive or irrelevant data from becoming searchable.

### Listings Mapping

`listings_v1` supports listing search, filters, sorting, geo search, autocomplete, boost ranking, and future related-listing workflows.

Important fields:

- `id`
- `title`, `title.raw`, `title.suggest_text`
- `description`
- `categoryId`, `categorySlug`, `categoryName`, `categoryName.raw`
- `basePrice`, `currency`, `status`
- `location`, `city`, `area`
- `attributes`
- `sellerId`, `sellerName`, `sellerName.raw`
- `sellerKycLevel`, `sellerVerified`
- `boostRankScore`
- `viewCount`, `favoriteCount`
- `primaryImageUrl`
- `createdAt`, `updatedAt`, `expiresAt`
- `suggest`

Notes:

- `title` and `description` are `text` fields for full-text search.
- `basePrice` is `double` for price filtering and sorting.
- `location` is `geo_point` for map and radius search.
- `attributes` is `flattened` for category-specific dynamic fields without mapping explosion.
- `boostRankScore` supports future paid boost and ranking logic.
- `primaryImageUrl` is stored as a `keyword` with `index: false`.
- `suggest` and `title.suggest_text` support future autocomplete.

### Users Mapping

`users_v1` supports public seller/user profile discovery, business search, filters, ranking, geo search, and autocomplete.

Important fields:

- `id`
- `displayName`, `displayName.raw`, `displayName.suggest_text`
- `username`
- `role`, `accountType`
- `kycStatus`, `kycLevel`
- `phoneVerified`, `emailVerified`, `businessVerified`
- `reputationScore`
- `averageRating`, `totalReviews`
- `totalListings`, `activeListings`
- `location`, `city`, `area`
- `profileImageUrl`
- `businessName`, `businessName.raw`, `businessName.suggest_text`
- `businessCategory`
- `createdAt`, `updatedAt`, `lastActiveAt`
- `suggest`

Privacy notes:

- `users_v1` indexes only approved public profile and seller discovery fields.
- Password hashes, refresh tokens, OTP values, private/admin notes, KYC document URLs, passport or ID numbers, bank/payment details, full private addresses, email, and phone are not mapped.
- Reserved mapping fields do not imply that data is emitted. B06 excludes contact verification, KYC fields, login times, private forms and request metadata from indexed documents.
- `profileImageUrl` is stored as a `keyword` with `index: false`.

## Index And Alias Constants

Elasticsearch names are centralized in `constants/elasticsearch-indices.constants.ts`.

Versioned index constants:

```ts
LISTINGS_V1_INDEX;
USERS_V1_INDEX;
```

Stable alias constants:

```ts
LISTINGS_CURRENT_ALIAS;
USERS_CURRENT_ALIAS;
```

Grouped constants are also available:

```ts
ELASTICSEARCH_INDICES;
ELASTICSEARCH_ALIASES;
```

Future feature code should use aliases for search reads:

- `LISTINGS_CURRENT_ALIAS`
- `USERS_CURRENT_ALIAS`

Versioned indices should be used only for index creation, migrations, reindex operations, and alias switching.

## Management Commands

Run these commands from `apps/api`.

```bash
npm run es:create-indices
npm run es:create-aliases
```

Prerequisites:

- Elasticsearch must be running.
- Environment variables must be configured.
- Run `npm run es:create-indices` before `npm run es:create-aliases`.

### Creating Indices

```bash
npm run es:create-indices
```

This creates:

- `listings_v1`
- `users_v1`

The script is idempotent. If an index already exists, it logs that the index is skipped.

Expected flow:

```txt
Starting Elasticsearch index setup...
Checking Elasticsearch connection...
Elasticsearch connection successful.
Checking index: listings_v1
Checking index: users_v1
Elasticsearch index setup completed successfully.
```

### Creating Aliases

```bash
npm run es:create-aliases
```

This creates:

- `listings_current` -> `listings_v1`
- `users_current` -> `users_v1`

The script is idempotent. If an alias already exists, it logs that the alias is skipped. If a target versioned index is missing, it fails clearly and asks you to run `npm run es:create-indices` first.

Expected flow:

```txt
Starting Elasticsearch alias setup...
Checking Elasticsearch connection...
Elasticsearch connection successful.
Checking index: listings_v1
Checking alias: listings_current
Checking index: users_v1
Checking alias: users_current
Elasticsearch alias setup completed successfully.
```

### Bulk Reindex

Run these commands from `apps/api` after indices and aliases exist:

```bash
npm run es:reindex-listings
npm run es:reindex-users
```

Use bulk reindexing:

- after first Elasticsearch deployment
- after mapping changes and alias migration
- after index recreation
- when existing PostgreSQL data needs to be restored into Elasticsearch

The jobs use the existing `ListingsIndexer` and `UsersIndexer`, so document mapping stays centralized. Records are read from PostgreSQL in batches of 500 to avoid loading the full database into memory. Mapping errors and rejected bulk items fail the run.

Backfills use the public listing predicate, including expiry and settlement checks, and active USER accounts. An in-place backfill only writes eligible documents. Rebuild into a fresh pair to remove stale records and verify counts and contents before switching.

Check counts in Kibana after completion:

```http
GET /listings_current/_count
GET /users_current/_count
```

### Live Elastic Cloud Smoke Validation

Run this command from `apps/api` after indices, aliases, and reindexing are complete:

```bash
npm run es:smoke-search
```

The smoke script bootstraps a Nest application context and validates the live Elastic Cloud-backed search path by calling:

- `getHealth()`
- listing search through `listings_current`
- listing keyword search
- user search through `users_current`
- autocomplete across listings and users

Output is intentionally limited to safe summaries:

- health status and alias booleans
- listing totals and returned counts
- user totals and returned counts
- autocomplete query/type/result count

The script never prints Elasticsearch credentials or raw documents.

### Search Validation

Automated endpoint validation lives in:

```txt
src/search/search.e2e-spec.ts
```

The suite covers:

- `GET /search/health`
- `GET /search/listings`
- `GET /search/users`
- `GET /search/autocomplete`

Expected response shapes:

- health responses include `status`, `elasticsearch`, `cluster`, `aliases`, and `timestamp`
- listing and user search responses include `data[]` and `meta` with `total`, `page`, `limit`, and `hasMore`
- autocomplete responses include `data[]` and `meta` with `query`, `type`, and `limit`

Validation checklist:

- listing search handles keyword, city, newest sorting, price sorting, and pagination
- listing relevance prioritizes `title`, then category and seller fields, with `boostRankScore` participating in relevance ordering
- user search prioritizes `displayName`, searches `businessName`, filters verified businesses, and supports rating sorting
- autocomplete enforces the minimum query length, respects `limit`, and supports `all`, `listings`, and `users` modes
- empty result sets return successful responses with empty `data` arrays

Performance validation:

- the e2e suite logs approximate endpoint timings during development
- no production timing or instrumentation overhead is added by the tests
- live performance should still be checked against Elastic Cloud with realistic data volume before production launch

Known limitations:

- automated tests mock the Elasticsearch wrapper so CI does not require a live Elastic Cloud cluster
- live relevance quality still depends on production data distribution and should be reviewed manually in Kibana
- autocomplete currently requires a query length of at least two characters and returns validation errors for shorter input

Future improvements:

- add live smoke tests gated behind explicit environment variables
- add relevance snapshots using a stable seeded dataset
- add latency budgets once production data volume and Elastic Cloud tier are finalized

### Search Health Check

Endpoint:

```txt
GET /search/health
```

Purpose:

- verifies Elastic Cloud connectivity
- checks cluster health
- checks `listings_current` and `users_current` aliases

Example response:

```json
{
  "status": "ok",
  "elasticsearch": true,
  "cluster": {
    "status": "green"
  },
  "aliases": {
    "listings_current": true,
    "users_current": true
  },
  "timestamp": "2026-06-30T00:00:00.000Z"
}
```

### Listing Search Endpoint

Endpoint:

```txt
GET /search/listings
```

Purpose:

- searches marketplace listings through the `listings_current` alias
- uses `SearchListingsDto` for query validation
- normalizes Elasticsearch hits into a frontend-safe response
- returns an empty data array safely when the index has no matching documents

Supported query params:

- `q`
- `categoryId`
- `categorySlug`
- `status`
- `sellerId`
- `city`
- `area`
- `currency`
- `minPrice`
- `maxPrice`
- `lat`
- `lon`
- `radiusKm`
- `sortBy`
- `page`
- `limit`

Examples:

```txt
GET /search/listings?q=toyota
GET /search/listings?city=Colombo&sortBy=newest
GET /search/listings?minPrice=1000&maxPrice=5000
GET /search/listings?q=test&page=1&limit=20
```

Example empty response:

```json
{
  "data": [],
  "meta": {
    "total": 0,
    "page": 1,
    "limit": 20,
    "hasMore": false
  }
}
```

### Users Search Endpoint

Endpoint:

```txt
GET /search/users
```

Purpose:

- searches indexed public user and seller profiles through the `users_current` alias
- uses `SearchUsersDto` for query validation
- normalizes Elasticsearch hits into a frontend-safe response
- returns an empty data array safely when the index has no matching documents

Supported query params:

- `q`
- `role`
- `accountType`
- `kycStatus`
- `kycLevel`
- `phoneVerified`
- `emailVerified`
- `businessVerified`
- `city`
- `area`
- `businessCategory`
- `minReputationScore`
- `minAverageRating`
- `lat`
- `lon`
- `radiusKm`
- `sortBy`
- `page`
- `limit`

Examples:

```txt
GET /search/users?q=dealer
GET /search/users?businessVerified=true&sortBy=rating
GET /search/users?city=Colombo&sortBy=last_active
GET /search/users?q=test&page=1&limit=20
```

Example empty response:

```json
{
  "data": [],
  "meta": {
    "total": 0,
    "page": 1,
    "limit": 20,
    "hasMore": false
  }
}
```

### Autocomplete Endpoint

Endpoint:

```txt
GET /search/autocomplete
```

Purpose:

- returns listing and seller/user suggestions through the current search aliases
- uses `AutocompleteQueryDto` for query validation
- searches `listings_current`, `users_current`, or both depending on `type`
- returns an empty data array safely when indices have no matching documents

Supported query params:

- `q`
- `type`
- `categoryId`
- `city`
- `limit`

Examples:

```txt
GET /search/autocomplete?q=toy
GET /search/autocomplete?q=toy&type=listings
GET /search/autocomplete?q=dealer&type=users
GET /search/autocomplete?q=toy&type=listings&city=Colombo
```

Example empty response:

```json
{
  "data": [],
  "meta": {
    "query": "toy",
    "type": "all",
    "limit": 10
  }
}
```

## Alias Strategy

Detailed strategy is documented in:

```txt
src/search/docs/index-versioning-strategy.md
```

Application search code should query stable aliases rather than physical versioned indices.

Summary:

- Search code uses aliases.
- Migrations create new versioned indices.
- Alias switches are atomic.
- Old indices are retained temporarily for rollback.

Current aliases:

```txt
listings_current -> listings_v1
users_current -> users_v1
```

Aliases make future zero-downtime index upgrades possible. A future listing index upgrade should follow this pattern:

```txt
create listings_v2
reindex data into listings_v2
validate listings_v2
switch listings_current from listings_v1 to listings_v2
keep application search code unchanged
```

The same strategy applies to `users_current`.

## Kibana Verification

Open Kibana:

```txt
http://localhost:5601
```

Go to `Kibana -> Dev Tools -> Console`.

Check cluster health:

```http
GET /_cluster/health
```

Expected:

- `status` is `green` or `yellow`
- `number_of_nodes` is at least `1`

Check indices:

```http
GET /_cat/indices?v
```

Expected:

- `listings_v1`
- `users_v1`

Check mappings:

```http
GET /listings_v1/_mapping
GET /users_v1/_mapping
```

Check aliases:

```http
GET /_alias/listings_current
GET /_alias/users_current
```

Expected:

- `listings_current` points to `listings_v1`
- `users_current` points to `users_v1`

## Troubleshooting

- If Elasticsearch is not reachable, start the local stack with `npm run es:start`.
- If Docker image pulls fail with `unexpected EOF`, retry the pull after Docker Desktop is stable.
- If an index is missing, run `npm run es:create-indices`.
- If an alias is missing, run `npm run es:create-aliases`.
- If aliases fail because target indices are missing, create indices first.
- If Kibana is unavailable, check Docker logs with `npm run es:logs`.
- If cluster health is `red`, inspect Elasticsearch logs before running index or alias scripts again.
