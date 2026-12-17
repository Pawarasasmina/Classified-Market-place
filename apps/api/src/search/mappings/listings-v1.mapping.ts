import { estypes } from '@elastic/elasticsearch';
import { LISTINGS_V1_INDEX } from '../constants/elasticsearch-indices.constants';

export { LISTINGS_V1_INDEX };

export const LISTINGS_V1_MAPPING = {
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
    // dynamic=false prevents accidental field indexing; only approved marketplace fields are indexed.
    dynamic: false,
    properties: {
      id: {
        type: 'keyword',
      },
      // title is the primary field for full-text listing search.
      title: {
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
      description: {
        type: 'text',
        fields: { contains: { type: 'wildcard' } },
      },
      locationLabel: { type: 'wildcard' },
      categoryId: {
        type: 'keyword',
      },
      categorySlug: {
        type: 'keyword',
      },
      categoryName: {
        type: 'text',
        fields: {
          raw: {
            type: 'keyword',
          },
        },
      },
      basePrice: {
        type: 'double',
      },
      currency: {
        type: 'keyword',
      },
      status: {
        type: 'keyword',
      },
      // geo_point supports future radius, distance sorting, and map-based listing search.
      location: {
        type: 'geo_point',
      },
      city: {
        type: 'keyword',
      },
      area: {
        type: 'keyword',
      },
      // attributes uses flattened because listing categories have dynamic fields.
      attributes: {
        type: 'flattened',
      },
      sellerId: {
        type: 'keyword',
      },
      sellerName: {
        type: 'text',
        fields: {
          raw: {
            type: 'keyword',
          },
        },
      },
      sellerKycLevel: {
        type: 'integer',
      },
      sellerVerified: {
        type: 'boolean',
      },
      // Reserved for future paid boost ranking and blended relevance scoring.
      boostRankScore: {
        type: 'float',
      },
      viewCount: {
        type: 'integer',
      },
      favoriteCount: {
        type: 'integer',
      },
      // primaryImageUrl is stored for result rendering but not indexed for search.
      primaryImageUrl: {
        type: 'keyword',
        index: false,
      },
      createdAt: {
        type: 'date',
      },
      updatedAt: {
        type: 'date',
      },
      expiresAt: {
        type: 'date',
      },
      // completion supports future autocomplete and typeahead endpoints.
      suggest: {
        type: 'completion',
      },
    },
  },
} as const satisfies {
  settings: estypes.IndicesIndexSettings;
  mappings: estypes.MappingTypeMapping;
};
