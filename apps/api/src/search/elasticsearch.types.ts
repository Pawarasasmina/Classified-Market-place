export interface ElasticsearchClientOptions {
  node: string;
  apiKey?: string;
  username?: string;
  password?: string;
}

export interface ElasticsearchTlsOptions {
  ca?: string;
  rejectUnauthorized?: boolean;
}

export interface ElasticsearchExtendedClientOptions extends ElasticsearchClientOptions {
  nodes?: string[];
  cloudId?: string;
  tls?: ElasticsearchTlsOptions;
}

export type ElasticsearchGeoPoint = {
  lat: number;
  lon: number;
};

export type ElasticsearchCompletionField =
  | string
  | string[]
  | {
      input: string | string[];
      weight?: number;
    };

export interface ListingSearchDocument {
  id: string;
  title?: string;
  description?: string;
  locationLabel?: string;
  categoryId?: string;
  categorySlug?: string;
  categoryName?: string;
  basePrice?: number;
  currency?: string;
  status?: string;
  location?: ElasticsearchGeoPoint;
  city?: string;
  area?: string;
  attributes?: Record<string, string | number | boolean>;
  sellerId?: string;
  sellerName?: string;
  sellerKycLevel?: number;
  sellerVerified?: boolean;
  boostRankScore?: number;
  viewCount?: number;
  favoriteCount?: number;
  primaryImageUrl?: string;
  createdAt?: string;
  updatedAt?: string;
  expiresAt?: string;
  suggest?: ElasticsearchCompletionField;
}

export interface UserSearchDocument {
  id: string;
  displayName?: string;
  username?: string;
  role?: string;
  accountType?: string;
  kycStatus?: string;
  kycLevel?: number;
  phoneVerified?: boolean;
  emailVerified?: boolean;
  businessVerified?: boolean;
  reputationScore?: number;
  averageRating?: number;
  totalReviews?: number;
  totalListings?: number;
  activeListings?: number;
  location?: ElasticsearchGeoPoint;
  city?: string;
  area?: string;
  profileImageUrl?: string;
  businessName?: string;
  businessCategory?: string;
  createdAt?: string;
  updatedAt?: string;
  lastActiveAt?: string;
  suggest?: ElasticsearchCompletionField;
}
