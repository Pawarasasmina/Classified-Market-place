import { estypes } from '@elastic/elasticsearch';
import { USERS_V1_INDEX } from '../constants/elasticsearch-indices.constants';

export { USERS_V1_INDEX };

export const USERS_V1_MAPPING = {
  settings: {
    analysis: {
      normalizer: {
        lowercase_normalizer: {
          type: 'custom',
          filter: ['lowercase'],
        },
      },
    },
  },
  mappings: {
    // dynamic=false prevents accidental sensitive field indexing; only approved public profile fields are indexed.
    dynamic: false,
    properties: {
      id: {
        type: 'keyword',
      },
      // displayName is used for seller/user name search.
      displayName: {
        type: 'text',
        fields: {
          raw: {
            type: 'keyword',
            normalizer: 'lowercase_normalizer',
          },
          suggest_text: {
            type: 'search_as_you_type',
          },
        },
      },
      username: {
        type: 'keyword',
        normalizer: 'lowercase_normalizer',
      },
      role: {
        type: 'keyword',
      },
      accountType: {
        type: 'keyword',
      },
      kycStatus: {
        type: 'keyword',
      },
      kycLevel: {
        type: 'integer',
      },
      phoneVerified: {
        type: 'boolean',
      },
      emailVerified: {
        type: 'boolean',
      },
      // businessVerified supports filtering verified business sellers.
      businessVerified: {
        type: 'boolean',
      },
      // reputationScore supports sorting and ranking trusted sellers.
      reputationScore: {
        type: 'integer',
      },
      averageRating: {
        type: 'float',
      },
      totalReviews: {
        type: 'integer',
      },
      totalListings: {
        type: 'integer',
      },
      activeListings: {
        type: 'integer',
      },
      // location uses geo_point for seller discovery by area/radius.
      location: {
        type: 'geo_point',
      },
      city: {
        type: 'keyword',
      },
      area: {
        type: 'keyword',
      },
      // profileImageUrl is stored for profile rendering but not indexed for search.
      profileImageUrl: {
        type: 'keyword',
        index: false,
      },
      businessName: {
        type: 'text',
        fields: {
          raw: {
            type: 'keyword',
            normalizer: 'lowercase_normalizer',
          },
          suggest_text: {
            type: 'search_as_you_type',
          },
        },
      },
      businessCategory: {
        type: 'keyword',
      },
      createdAt: {
        type: 'date',
      },
      updatedAt: {
        type: 'date',
      },
      lastActiveAt: {
        type: 'date',
      },
      // suggest supports future seller/user autocomplete.
      suggest: {
        type: 'completion',
      },
    },
  },
} as const satisfies {
  settings: estypes.IndicesIndexSettings;
  mappings: estypes.MappingTypeMapping;
};
