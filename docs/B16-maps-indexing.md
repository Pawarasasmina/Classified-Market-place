# B16 maps and indexing

## Search

The search page passes the same listings to list and map. Clusters count pins on the current results page, not every listing in the database. Results without a valid pin have their own links. Select a cluster to zoom, a pin to open a card or **Search this area** to filter to the visible rectangle. Changing the selected pin or clearing the area replaces the rectangle. Distance order uses the selected center and excludes missing coordinates.

Both listing endpoints accept `bounds=south,west,north,east`. The marketplace endpoint uses `sort=distance`, `centerLatitude` and `centerLongitude`. Saved searches keep these parameters. Rectangles are inclusive and do not cross the antimeridian. PostgreSQL enforces exact edges after Elasticsearch geo filtering. The map uses Leaflet and browser clustering. Set NEXT_PUBLIC_MAP_TILE_URL before the web build for a compatible tile endpoint. The default uses OpenStreetMap tiles with attribution.

The initial geo_regions rows are approximate UAE search windows for Dubai, Dubai Marina, Downtown Dubai, Abu Dhabi, Sharjah and Ajman. English and Arabic area suggestions work with or without Elasticsearch. Treat these windows as editable search defaults, not legal boundaries.

## Pilot without Elasticsearch

Set ELASTICSEARCH_ENABLED=false, MARKETPLACE_ELASTICSEARCH_ENABLED=false and SEARCH_SYNC_ENABLED=false on the API. No Elasticsearch connection settings are required in this mode. The web marketplace uses /listings and /search/autocomplete with PostgreSQL. GET /search/health checks the database and returns source postgresql. The dedicated Elasticsearch listing and user endpoints require the cluster. The database keeps pending changes for later replay.

## Deployment and recovery

1. Apply the B16 Prisma migration and regenerate the client. Use migrations for this feature because db push alone cannot install the PostgreSQL triggers.
2. Set ELASTICSEARCH_ENABLED=true and configure the connection and index names. Verify the active listings_current and users_current aliases against the intended cluster. The existing index creation and alias scripts support a new cluster. All consumers of a shared queue must point to the same Elasticsearch cluster.
3. Enable SEARCH_SYNC_ENABLED=true on the API runtime after the database and aliases are ready. The default is off to preserve direct indexing for development. MARKETPLACE_ELASTICSEARCH_ENABLED controls whether the marketplace reads candidates from the index. The API continues to check public visibility in PostgreSQL. Do not connect a development worker to a shared queue with a different local cluster.
4. Check GET /search/sync for pending, oldestPendingMs, deadLetters, samples, p95Ms, maxMs, overTarget and deletions. Alert on dead letters, increasing queue age or p95 at or above 500 ms. These figures describe the latest retained state per entity, including backfills and replays. They are not a historical time series. Scrape the endpoint for ongoing monitoring.

SearchChange is a transactional PostgreSQL outbox. It coalesces changes by entity and keeps deletion records without storing document content. This implements the delivery plan's outbox option. Workers lease ready rows, read current public data, bulk-write to aliases and record completion after Elasticsearch refresh. Writes during processing invalidate older acknowledgements. The worker retries failures with backoff up to eight attempts. The candidate cache uses the database revision and bypasses Elasticsearch while listing changes are pending. Cached IDs are checked against the database again before rendering.

From apps/api run `npm run es:sync -- status` to read queue metrics, `npm run es:sync -- drain` for ready batches, `npm run es:sync -- retry` to retry exhausted changes or `npm run es:sync -- replay` to rebuild all tracked projections from current state. The CLI disables its own timer. A nonzero exit with pending changes requires checking leases, retry time and cluster health. For a fresh index use the existing release workflow to create the mappings and aliases first. Use a fresh versioned index to remove unknown orphan documents that predate change tracking.

## Local acceptance record

Tested on Windows with isolated PostgreSQL, a single Elasticsearch 8.19.1 node and synthetic listings. The integration suite checks inclusive edges, distance ordering, indexed and SQL results, English and Arabic suggestions, index loss, hard deletion, sold listings, retry exhaustion and recovery. A Chromium check opened a three-pin cluster and a listing, searched the viewport, switched back to list and selected Dubai Marina in Arabic. Tile responses were stubbed for that interaction test.

For a repeatable run, use an isolated PostgreSQL database on 127.0.0.1 with migrations and an Elasticsearch cluster named b16-isolated at http://127.0.0.1:19216 with both aliases. Set DATABASE_URL, ELASTICSEARCH_NODE and B16_DATABASE_TEST=1. Run `npm test -- search-sync --runInBand` from apps/api. Use disposable resources because the test exercises full replay.

The lag test writes 20 listings sequentially with the scheduled worker running. PostgreSQL measures from trigger capture to the acknowledgement after refresh. The test also checks each ID with an Elasticsearch search. This includes transaction, polling, projection and refresh time.

| Local run | Under 500 ms | p95 | Maximum |
| --- | ---: | ---: | ---: |
| Initial individual refreshes | 20/20 | 433 ms | 463 ms |
| Combined bulk refresh | 18/20 | 614 ms | 649 ms |
| Independent listing and seller batches | 9/20 | 673 ms | 1,101 ms |
| Final worker on fresh storage | 9/20 | 700 ms | 759 ms |

The target was missed in repeat testing. Final sorted samples in milliseconds were 431, 452, 457, 459, 459, 467, 472, 489, 497, 500, 505, 548, 555, 592, 595, 601, 630, 652, 700 and 759. The first storage volume reported blocked segment merges. The final test used a fresh cluster on a volume with ample free space. Refresh time remained high. Repeat under representative deployment load and monitor both indexing and refresh latency before declaring the target met.
