# Searchable Fields Review

This checklist validates the `listings_v1` and `users_v1` Elasticsearch mappings against Sprint 7 TRD search requirements. No Elasticsearch indices, aliases, APIs, or runtime data indexing are created by this review.

## Listings V1

| TRD Requirement | Mapping | Field(s) | Supported? Yes/No | Notes |
| --- | --- | --- | --- | --- |
| Full-text search by listing title | `listings_v1` | `title` | Yes | `text` field supports analyzed full-text listing title search. |
| Title exact matching/sorting support | `listings_v1` | `title.raw` | Yes | `keyword` subfield uses `lowercase_normalizer`. |
| Title autocomplete | `listings_v1` | `title.suggest_text` | Yes | `search_as_you_type` supports typeahead query patterns. |
| Full-text search by listing description | `listings_v1` | `description` | Yes | `text` field supports analyzed description search. |
| Category filtering | `listings_v1` | `categoryId` | Yes | `keyword` supports exact category filters. |
| Category slug filtering | `listings_v1` | `categorySlug` | Yes | `keyword` supports stable slug filters. |
| Category display search | `listings_v1` | `categoryName` | Yes | `text` supports category name matching in search results. |
| Category exact matching | `listings_v1` | `categoryName.raw` | Yes | `keyword` subfield supports exact category name matching. |
| Price range filtering | `listings_v1` | `basePrice` | Yes | `double` supports range queries. |
| Price sorting | `listings_v1` | `basePrice` | Yes | Numeric field supports ascending/descending sort. |
| Currency filtering | `listings_v1` | `currency` | Yes | `keyword` supports exact currency filters. |
| Listing status filtering | `listings_v1` | `status` | Yes | `keyword` supports exact lifecycle status filters. |
| Seller filtering | `listings_v1` | `sellerId` | Yes | `keyword` supports exact seller listing filters. |
| Seller name search | `listings_v1` | `sellerName` | Yes | `text` supports seller display name matching in listing search. |
| Seller name exact matching | `listings_v1` | `sellerName.raw` | Yes | `keyword` subfield supports exact seller name matching. |
| Seller KYC boosting/filter support | `listings_v1` | `sellerKycLevel` | Yes | `integer` can support KYC-aware scoring or filtering. |
| Seller verification boosting/filter support | `listings_v1` | `sellerVerified` | Yes | `boolean` supports verified seller filters and boosts. |
| Paid boost ranking | `listings_v1` | `boostRankScore` | Yes | `float` supports blended relevance and paid boost ranking. |
| City filtering | `listings_v1` | `city` | Yes | `keyword` supports exact city filters. |
| Area filtering | `listings_v1` | `area` | Yes | `keyword` supports exact area filters. |
| Location/radius search | `listings_v1` | `location` | Yes | `geo_point` supports geo-distance and map queries. |
| Created date sorting | `listings_v1` | `createdAt` | Yes | `date` supports newest/oldest sorting. |
| Updated date sorting | `listings_v1` | `updatedAt` | Yes | `date` supports recently updated sorting. |
| Expiry date filtering | `listings_v1` | `expiresAt` | Yes | `date` supports active/expired range filters. |
| View count sorting | `listings_v1` | `viewCount` | Yes | `integer` supports popularity sorting. |
| Favorite count sorting | `listings_v1` | `favoriteCount` | Yes | `integer` supports saved/favorite popularity sorting. |
| Primary image available in results | `listings_v1` | `primaryImageUrl` | Yes | Stored as `keyword` with `index: false`; not searchable. |
| Dynamic category attributes | `listings_v1` | `attributes` | Yes | `flattened` supports category-specific fields without mapping explosion. |
| Completion autocomplete | `listings_v1` | `suggest` | Yes | `completion` supports dedicated autocomplete suggesters. |
| Related listings support | `listings_v1` | `title`, `categoryId`, `categorySlug`, `attributes`, `location` | Yes | These fields support future similarity by text, category, attributes, and proximity. |
| Approved-field indexing only | `listings_v1` | `mappings.dynamic` | Yes | `dynamic: false` prevents accidental unapproved listing fields from being indexed. |
| Alias/version readiness | `listings_v1` | `LISTINGS_V1_INDEX` | Yes | Versioned constant is compatible with future `listings_current` alias usage. |

## Users V1

| TRD Requirement | Mapping | Field(s) | Supported? Yes/No | Notes |
| --- | --- | --- | --- | --- |
| Seller/user display name search | `users_v1` | `displayName` | Yes | `text` supports analyzed public profile name search. |
| Display name exact matching/sorting support | `users_v1` | `displayName.raw` | Yes | `keyword` subfield uses `lowercase_normalizer`. |
| Display name autocomplete | `users_v1` | `displayName.suggest_text` | Yes | `search_as_you_type` supports typeahead query patterns. |
| Username filtering/search by exact handle | `users_v1` | `username` | Yes | `keyword` with lowercase normalizer supports exact username matching. |
| Business name search | `users_v1` | `businessName` | Yes | `text` supports analyzed business profile search. |
| Business name exact matching/sorting support | `users_v1` | `businessName.raw` | Yes | `keyword` subfield uses `lowercase_normalizer`. |
| Business name autocomplete | `users_v1` | `businessName.suggest_text` | Yes | `search_as_you_type` supports business name typeahead. |
| Role filtering | `users_v1` | `role` | Yes | `keyword` supports exact role filters. |
| Account type filtering | `users_v1` | `accountType` | Yes | `keyword` supports personal/business account filters. |
| KYC status filtering | `users_v1` | `kycStatus` | Yes | `keyword` supports exact KYC status filters. |
| KYC level filtering | `users_v1` | `kycLevel` | Yes | `integer` supports exact/range KYC level filtering. |
| Phone verified filtering | `users_v1` | `phoneVerified` | Yes | `boolean` supports verification filters. |
| Email verified filtering | `users_v1` | `emailVerified` | Yes | `boolean` supports verification filters without indexing email. |
| Business verified filtering | `users_v1` | `businessVerified` | Yes | `boolean` supports verified business seller filters. |
| Reputation sorting | `users_v1` | `reputationScore` | Yes | `integer` supports trust ranking and sorting. |
| Average rating sorting | `users_v1` | `averageRating` | Yes | `float` supports seller rating sorting. |
| Review count sorting | `users_v1` | `totalReviews` | Yes | `integer` supports review-volume sorting. |
| Total listing count sorting | `users_v1` | `totalListings` | Yes | `integer` supports seller inventory sorting. |
| Active listing count sorting | `users_v1` | `activeListings` | Yes | `integer` supports currently active inventory sorting. |
| Location/radius seller discovery | `users_v1` | `location` | Yes | `geo_point` supports geo-distance and map queries. |
| City filtering | `users_v1` | `city` | Yes | `keyword` supports exact city filters. |
| Area filtering | `users_v1` | `area` | Yes | `keyword` supports exact area filters. |
| Profile image available in results | `users_v1` | `profileImageUrl` | Yes | Stored as `keyword` with `index: false`; not searchable. |
| Business category filtering | `users_v1` | `businessCategory` | Yes | `keyword` supports exact business category filters. |
| Created date sorting | `users_v1` | `createdAt` | Yes | `date` supports account age sorting. |
| Updated date sorting | `users_v1` | `updatedAt` | Yes | `date` supports recently updated profile sorting. |
| Last active date sorting | `users_v1` | `lastActiveAt` | Yes | `date` supports recent activity sorting. |
| Completion autocomplete | `users_v1` | `suggest` | Yes | `completion` supports dedicated seller/user autocomplete. |
| Approved public-field indexing only | `users_v1` | `mappings.dynamic` | Yes | `dynamic: false` prevents accidental sensitive field indexing. |
| Alias/version readiness | `users_v1` | `USERS_V1_INDEX` | Yes | Versioned constant is compatible with future `users_current` alias usage. |

## Privacy And Security

| TRD Requirement | Mapping | Field(s) | Supported? Yes/No | Notes |
| --- | --- | --- | --- | --- |
| Exclude password hashes | `users_v1` | `passwordHash` | Yes | Field is not present in the mapping. |
| Exclude refresh tokens | `users_v1` | `refreshToken` | Yes | Field is not present in the mapping. |
| Exclude OTP codes | `users_v1` | OTP fields | Yes | OTP fields are not present in the mapping. |
| Exclude private notes | `users_v1` | private/admin notes | Yes | Private/admin notes are not present in the mapping. |
| Exclude KYC document URLs | `users_v1` | KYC document fields | Yes | KYC document metadata and URLs are not present in the mapping. |
| Exclude passport/ID numbers | `users_v1` | passport/ID fields | Yes | Identity document numbers are not present in the mapping. |
| Exclude bank/payment details | `users_v1` | payment/bank fields | Yes | Bank and payment data are not present in the mapping. |
| Exclude full private address | `users_v1` | address fields | Yes | Only coarse `city`, `area`, and `location` discovery fields are mapped. |
| Exclude email and phone from search index | `users_v1` | `email`, `phone` | Yes | Email and phone are not present in the mapping. Verification booleans are mapped instead. |
