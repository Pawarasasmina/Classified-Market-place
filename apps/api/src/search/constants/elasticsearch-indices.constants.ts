// Versioned indices are for creation, migrations, reindexing, and rollback targets.
export const LISTINGS_V1_INDEX = 'listings_v1';
export const USERS_V1_INDEX = 'users_v1';

// Stable aliases are for SearchService, autocomplete, and active application read paths.
export const LISTINGS_CURRENT_ALIAS = 'listings_current';
export const USERS_CURRENT_ALIAS = 'users_current';

export const ELASTICSEARCH_INDICES = {
  LISTINGS_V1_INDEX,
  USERS_V1_INDEX,
} as const;

export const ELASTICSEARCH_ALIASES = {
  LISTINGS_CURRENT_ALIAS,
  USERS_CURRENT_ALIAS,
} as const;
