# Index Versioning Strategy

This document defines the future Elasticsearch index versioning and alias switching strategy for zero-downtime marketplace search upgrades.

Current production-facing names:

- `listings_current` -> `listings_v1`
- `users_current` -> `users_v1`

No `v2` indices, alias switches, reindex jobs, or Elasticsearch API calls are created by this document.

## Why Versioned Indices

Elasticsearch mappings are hard to change once an index contains data. Some changes require a new physical index, such as:

- changing field types
- adding analyzers or normalizers that must exist at index creation time
- restructuring autocomplete fields
- changing shard settings
- replacing dynamic category field strategies

Versioned index names let the platform create a new index beside the active one, load data into it, validate it, and switch traffic only when it is ready.

Naming pattern:

```txt
listings_v1
listings_v2
listings_v3

users_v1
users_v2
users_v3
```

Versioned indices are used for:

- creation
- migrations
- reindex operations
- validation
- alias switching
- rollback targets

## Why Aliases

Aliases provide stable names for application code while the physical index version can change behind the scenes.

Stable aliases:

```txt
listings_current
users_current
```

Aliases are used by:

- SearchService
- autocomplete
- public search queries
- indexing pipelines after the alias is switched
- admin search tools that should follow the active version

Application search code must use aliases, not versioned index names. This keeps application code unchanged when `listings_v1` becomes `listings_v2`, or when `users_v1` becomes `users_v2`.

## Versioned Indices Vs Stable Aliases

| Name Type | Example | Used By | Changes During Upgrade? |
| --- | --- | --- | --- |
| Versioned index | `listings_v1` | creation, migration, reindex, rollback | Yes |
| Stable alias | `listings_current` | search, autocomplete, active indexing | No |
| Versioned index | `users_v1` | creation, migration, reindex, rollback | Yes |
| Stable alias | `users_current` | search, autocomplete, active indexing | No |

Rule:

- Versioned indices are used for creation, migrations, and reindexing.
- Aliases are used by application search and indexing code.

## Creating A New Versioned Index

Future mapping changes should create a new mapping file instead of editing an existing active mapping in place.

Example future files:

```txt
mappings/listings-v2.mapping.ts
mappings/users-v2.mapping.ts
```

Example future constants may be added when implementation work begins:

```ts
// Future example only. Do not add active v2 constants until the v2 mapping exists.
// export const LISTINGS_V2_INDEX = 'listings_v2';
// export const USERS_V2_INDEX = 'users_v2';
```

The new index should be created before any alias switch:

```txt
create listings_v2 with new mapping
create users_v2 with new mapping
```

## Reindexing Data

Data can be loaded into the new index from either:

- PostgreSQL, using the canonical application data model
- the previous Elasticsearch index, when the old indexed documents are safe and complete enough to copy

Preferred source for marketplace correctness is PostgreSQL, because it is the system of record.

Future reindex jobs should:

- write to the new versioned index, not the stable alias, until validation passes
- use deterministic document IDs
- support safe retries
- log counts for attempted, indexed, skipped, and failed records
- avoid logging sensitive user data or credentials

## Listings Alias Switch Flow

Current state:

```txt
listings_current -> listings_v1
```

Step 1: Create `listings_v2` with the new mapping.

Step 2: Reindex listings from PostgreSQL or from `listings_v1` into `listings_v2`.

Step 3: Validate `listings_v2` search behavior.

Step 4: Atomically switch the alias:

- remove `listings_current` from `listings_v1`
- add `listings_current` to `listings_v2`

Step 5: Keep `listings_v1` temporarily for rollback.

Step 6: Delete `listings_v1` only after production validation.

Example alias switch command:

```http
POST /_aliases
{
  "actions": [
    {
      "remove": {
        "index": "listings_v1",
        "alias": "listings_current"
      }
    },
    {
      "add": {
        "index": "listings_v2",
        "alias": "listings_current"
      }
    }
  ]
}
```

## Users Alias Switch Flow

Current state:

```txt
users_current -> users_v1
```

Step 1: Create `users_v2` with the new mapping.

Step 2: Reindex users from PostgreSQL or from `users_v1` into `users_v2`.

Step 3: Validate `users_v2` search behavior.

Step 4: Atomically switch the alias:

- remove `users_current` from `users_v1`
- add `users_current` to `users_v2`

Step 5: Keep `users_v1` temporarily for rollback.

Step 6: Delete `users_v1` only after production validation.

Example alias switch command:

```http
POST /_aliases
{
  "actions": [
    {
      "remove": {
        "index": "users_v1",
        "alias": "users_current"
      }
    },
    {
      "add": {
        "index": "users_v2",
        "alias": "users_current"
      }
    }
  ]
}
```

## Validation Before Switching

Before switching any alias, validate the new index:

- index exists and health is acceptable
- mapping contains expected fields
- document count matches expected source count
- sample search queries return expected results
- filters, sorting, geo search, and autocomplete behave correctly
- sensitive user fields are not present
- API-level search tests pass against the new index or a temporary validation alias

Do not switch aliases until validation is complete.

## Rollback Strategy

Never delete the old index immediately after an alias switch. Keep the old index for at least one release cycle so the alias can be moved back quickly.

If `listings_v2` has issues, switch `listings_current` back to `listings_v1`:

```http
POST /_aliases
{
  "actions": [
    {
      "remove": {
        "index": "listings_v2",
        "alias": "listings_current"
      }
    },
    {
      "add": {
        "index": "listings_v1",
        "alias": "listings_current"
      }
    }
  ]
}
```

If `users_v2` has issues, switch `users_current` back to `users_v1`:

```http
POST /_aliases
{
  "actions": [
    {
      "remove": {
        "index": "users_v2",
        "alias": "users_current"
      }
    },
    {
      "add": {
        "index": "users_v1",
        "alias": "users_current"
      }
    }
  ]
}
```

Rollback rules:

- keep the old index for at least one release cycle
- verify search results before deleting the old index
- delete old indices only after production validation and rollback risk has passed
- document which application release introduced the new index version

## Future Automation

Future Sprint work can automate the strategy with scripts such as:

```txt
create-next-index.ts
switch-alias.ts
rollback-alias.ts
delete-old-index.ts
```

These scripts should:

- use centralized index and alias constants
- require explicit target index names
- check index existence before alias switching
- perform alias updates atomically with `POST /_aliases`
- log actions clearly without credentials or sensitive data
- support dry-run mode where practical

Do not implement these scripts until the reindex and migration workflows are designed.
