import { ListingReviewService, appealKey } from './listing-review.service';
import { hasAdminPermission } from '../common/admin-permissions';
import {
  cancelListingPaymentRequests,
  refundListingWalletCharges,
  listingApprovalBillingVersion,
} from './listing-billing';
import { withSellerQuotaLock } from '../common/seller-quota-lock';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import {
  BoostPlacement,
  BoostStatus,
  ListingPaymentMode,
  ListingPriorityRuleTarget,
  ListingStatus,
  Prisma,
  SellerPriorityTier,
  SellerReviewStatus,
  TransactionStatus,
  TransactionType,
} from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { MAX_LISTING_IMAGES } from '../media/media.constants';
import { MediaService } from '../media/media.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PaymentsService } from '../payments/payments.service';
import { PrismaService } from '../prisma/prisma.service';
import { MarketplaceSearch } from '../search/marketplace-search';
import { ListingsIndexer } from '../search/indexers/listings.indexer';
import { SellerProfilesService } from '../seller-profiles/seller-profiles.service';
import { CompleteListingPaymentDto } from './dto/complete-listing-payment.dto';
import {
  BulkImportListingsDto,
  BulkImportListingRowDto,
} from './dto/bulk-import-listings.dto';
import { CreateListingDto } from './dto/create-listing.dto';
import { CreatePriorityRuleDto } from './dto/create-priority-rule.dto';
import { ListingImageInputDto } from './dto/listing-image-input.dto';
import { ModerateListingDto } from './dto/moderate-listing.dto';
import { QueryListingsDto } from './dto/query-listings.dto';
import { RecordListingViewDto } from './dto/record-listing-view.dto';
import { SaveListingDraftDto } from './dto/save-listing-draft.dto';
import { UpdateListingDto } from './dto/update-listing.dto';
import { UpdateListingPriorityOverrideDto } from './dto/update-listing-priority-override.dto';
import { UpdatePriorityRuleDto } from './dto/update-priority-rule.dto';
import { geoBounds } from './geo-bounds';
import { publicListingWhere, settledListingFee } from './listing-visibility';
import { defaultListings, demoSellers } from './listings.seed';

type BcryptModule = {
  hash(data: string, saltOrRounds: string | number): Promise<string>;
};

type ActingUser = {
  id: string;
  role: string;
};

type ListingCategory = {
  isActive: boolean;
  id: string;
  slug: string;
  listingExpiryDays: number;
  parentId?: string | null;
  schemaDefinition?: Prisma.JsonValue | null;
};

type CategorySchemaField = {
  key: string;
  label: string;
  type: 'text' | 'number' | 'select' | 'toggle';
  required?: boolean;
  options?: string[];
};

type ListingLifecycleData = {
  submittedAt?: Date | null;
  approvedAt?: Date | null;
  rejectedAt?: Date | null;
  reviewedAt?: Date | null;
  reviewedById?: string | null;
  rejectionReason?: string | null;
  publishedAt?: Date | null;
  expiresAt?: Date | null;
  soldAt?: Date | null;
  removedAt?: Date | null;
};

type ExistingListingImage = {
  url: string;
  mediaAssetId?: string | null;
};

type PreparedListingImage = {
  url: string;
  altText?: string;
  sortOrder: number;
  isPrimary: boolean;
  mediaAssetId?: string;
};

type BulkImportSeller = {
  id: string;
  email: string;
  phone: string | null;
};

type BulkImportCategory = ListingCategory & {
  name: string;
  isActive: boolean;
};

const bcryptLib = bcrypt as BcryptModule;

const safeSellerSelect = {
  id: true,
  email: true,
  googleId: true,
  phone: true,
  displayName: true,
  avatarUrl: true,
  bio: true,
  location: true,
  emailVerified: true,
  phoneVerified: true,
  role: true,
  sellerPriorityTier: true,
  reputationScore: true,
  createdAt: true,
  updatedAt: true,
  sellerProfile: {
    include: {
      privilegeTier: true,
      badgeAssignments: {
        where: {
          badgeType: { isActive: true, isHidden: false },
        },
        include: {
          badgeType: true,
        },
        orderBy: [{ assignedAt: 'desc' as const }],
      },
    },
  },
};

const listingInclude = {
  category: true,
  seller: {
    select: safeSellerSelect,
  },
  images: {
    orderBy: [{ isPrimary: 'desc' as const }, { sortOrder: 'asc' as const }],
  },
  boosts: {
    where: {
      status: BoostStatus.ACTIVE,
      transaction: {
        status: TransactionStatus.SUCCEEDED,
        type: TransactionType.BOOST_PURCHASE,
      },
    },
    orderBy: [{ startsAt: 'desc' as const }],
  },
};

type ListingWithIncludes = Prisma.ListingGetPayload<{
  include: typeof listingInclude;
}>;

const listingListInclude = {
  category: true,
  seller: {
    select: safeSellerSelect,
  },
  // Search and category pages only need a lightweight preview image.
  images: {
    orderBy: [{ isPrimary: 'desc' as const }, { sortOrder: 'asc' as const }],
    take: 1,
  },
  boosts: {
    where: {
      status: BoostStatus.ACTIVE,
      transaction: {
        status: TransactionStatus.SUCCEEDED,
        type: TransactionType.BOOST_PURCHASE,
      },
    },
    orderBy: [{ startsAt: 'desc' as const }],
  },
};

const rankedListingInclude = {
  ...listingListInclude,
  transactions: {
    where: {
      type: TransactionType.LISTING_FEE,
      status: TransactionStatus.SUCCEEDED,
    },
    select: { id: true },
  },
} satisfies Prisma.ListingInclude;

// Search cards never need seller application answers, credentials or category schemas.
const searchCardInclude = {
  ...rankedListingInclude,
  category: { select: { id:true, name:true, slug:true, parentId:true } },
  seller: { select: {
    id:true, displayName:true, createdAt:true, avatarUrl:true,
    emailVerified:true, phoneVerified:true, reputationScore:true, sellerPriorityTier:true,
    sellerProfile:{ select:{ status:true, verifiedSellerStatus:true,
      badgeAssignments:safeSellerSelect.sellerProfile.include.badgeAssignments } },
  } },
} satisfies Prisma.ListingInclude;

type RankedListingWithIncludes = Prisma.ListingGetPayload<{
  include: typeof searchCardInclude;
}>;

type PriorityRuleWeights = {
  general: Map<ListingPriorityRuleTarget, number>;
  boostPackages: Map<string, number>;
  categories: Map<string, number>;
};

type PriorityScoreFactor = {
  key: string;
  label: string;
  score: number;
  detail?: string;
};

type ListingPriorityBreakdown = {
  score: number;
  factors: PriorityScoreFactor[];
  overrideApplied: boolean;
};

type SellerRatingSummary = {
  averageRating: number | null;
  ratingCount: number;
  reviewCount: number;
};

type ListingWithSeller = {
  id: string;
  sellerId: string;
  seller: {
    sellerProfile?: Prisma.SellerProfileGetPayload<{
      select: { status: true; badgeAssignments: { include: { badgeType: true } } };
    }> | null;
  } | null;
};

type ListingEngagementStats = {
  viewCount: number;
  saveCount: number;
  inquiryCount: number;
  messageCount: number;
  buyerMessageCount: number;
  conversionRate: number;
  boostedViewCount: number;
  boostCount: number;
  activeBoostCount: number;
  boostedInquiryCount: number;
  boostConversionRate: number;
  savedByViewer: boolean;
};

type ListingSupplementalOptions = {
  includeAnalytics?: boolean;
  includeSellerRatings?: boolean;
};

const priorityRuleInclude = {
  boostPackage: {
    select: {
      id: true,
      slug: true,
      name: true,
    },
  },
  category: {
    select: {
      id: true,
      slug: true,
      name: true,
      parentId: true,
    },
  },
} satisfies Prisma.ListingPriorityRuleInclude;

const homepageBoostPlacementPriority = [
  BoostPlacement.HOMEPAGE_PROMOTION,
  BoostPlacement.TOP_LISTING,
  BoostPlacement.HIGHLIGHTED_LISTING,
  BoostPlacement.TIME_BASED_BOOST,
  BoostPlacement.CATEGORY_PRIORITY,
  BoostPlacement.SEARCH_TOP,
  BoostPlacement.CATEGORY_TOP,
  BoostPlacement.FEATURED,
];

const searchBoostPlacementPriority = [
  BoostPlacement.TOP_LISTING,
  BoostPlacement.HIGHLIGHTED_LISTING,
  BoostPlacement.TIME_BASED_BOOST,
  BoostPlacement.HOMEPAGE_PROMOTION,
  BoostPlacement.CATEGORY_PRIORITY,
  BoostPlacement.SEARCH_TOP,
  BoostPlacement.CATEGORY_TOP,
  BoostPlacement.FEATURED,
];

const categoryBoostPlacementPriority = [
  BoostPlacement.CATEGORY_TOP,
  BoostPlacement.CATEGORY_PRIORITY,
  BoostPlacement.TOP_LISTING,
  BoostPlacement.HIGHLIGHTED_LISTING,
  BoostPlacement.TIME_BASED_BOOST,
  BoostPlacement.HOMEPAGE_PROMOTION,
  BoostPlacement.SEARCH_TOP,
  BoostPlacement.FEATURED,
];

const pinnedListingPriorityScore = 1_000_000_000;
const listingQuotaSettingKey = 'seller_listing_quota';
const defaultFreeListingAllowance = 3;
const defaultListingFeeAmount = 25;
const defaultListingFeeCurrency = 'AED';
type ListingQuotaPolicy = {
  freeListingAllowance: number;
  listingFeeAmount: Prisma.Decimal;
  listingFeeCurrency: string;
  activeListingLimit?: number | null;
  pendingListingLimit?: number | null;
  freeQuotaCategoryIds?: string[];
  activeQuotaCategoryIds?: string[];
  pendingQuotaCategoryIds?: string[];
  tierName?: string;
  ruleSources?: Record<string, string | null>;
};

const defaultPriorityRules = [
  {
    name: 'Manual admin priority',
    target: ListingPriorityRuleTarget.MANUAL_ADMIN_PRIORITY,
    weight: 2000,
    sortOrder: 5,
  },
  {
    name: 'Boosted listings',
    target: ListingPriorityRuleTarget.BOOSTED_LISTING,
    weight: 1000,
    sortOrder: 10,
  },
  {
    name: 'Paid listings',
    target: ListingPriorityRuleTarget.PAID_LISTING,
    weight: 500,
    sortOrder: 20,
  },
  {
    name: 'Seller rating multiplier',
    target: ListingPriorityRuleTarget.SELLER_RATING,
    weight: 1,
    sortOrder: 25,
  },
  {
    name: 'VIP sellers',
    target: ListingPriorityRuleTarget.VIP_SELLER,
    weight: 300,
    sortOrder: 30,
  },
  {
    name: 'Verified sellers',
    target: ListingPriorityRuleTarget.VERIFIED_SELLER,
    weight: 200,
    sortOrder: 40,
  },
  {
    name: 'Authorized sellers',
    target: ListingPriorityRuleTarget.AUTHORIZED_SELLER,
    weight: 100,
    sortOrder: 50,
  },
] satisfies Prisma.ListingPriorityRuleCreateManyInput[];

function isAdminRole(role: string) {
  return role.toUpperCase() === 'ADMIN';
}

function toJsonValue(value: Record<string, unknown> | undefined) {
  return value as Prisma.InputJsonValue | undefined;
}

function hasModeratedListingChanges(dto: UpdateListingDto) {
  return [
    dto.title,
    dto.description,
    dto.price,
    dto.currency,
    dto.location,
    dto.latitude,
    dto.longitude,
    dto.categorySlug,
    dto.attributes,
    dto.images,
  ].some((value) => value !== undefined);
}

function getListingCategoryScope(listing: RankedListingWithIncludes) {
  return [
    ...(listing.categoryId ? [listing.categoryId] : []),
    ...(listing.category?.parentId ? [listing.category.parentId] : []),
  ];
}

function readPositiveInteger(value: unknown, fallback: number) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }

  return Math.floor(parsed);
}

function readPositiveDecimal(value: unknown, fallback: number) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed) || parsed < 0) {
    return new Prisma.Decimal(fallback);
  }

  return new Prisma.Decimal(parsed);
}

function readCurrency(value: unknown, fallback: string) {
  return typeof value === 'string' && value.trim()
    ? value.trim().toUpperCase()
    : fallback;
}

function readSettingObject(
  value: Prisma.JsonValue | null | undefined,
): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}

function getCurrentMonthStart() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

function normalizeCategorySchemaFields(
  schemaDefinition: Prisma.JsonValue | null | undefined,
) {
  if (
    !schemaDefinition ||
    typeof schemaDefinition !== 'object' ||
    Array.isArray(schemaDefinition)
  ) {
    return [] as CategorySchemaField[];
  }

  const fields = (schemaDefinition as Record<string, unknown>).fields;

  if (!Array.isArray(fields)) {
    return [] as CategorySchemaField[];
  }

  return fields.flatMap((field) => {
    if (!field || typeof field !== 'object' || Array.isArray(field)) {
      return [];
    }

    const rawField = field as Record<string, unknown>;
    const key =
      typeof rawField.key === 'string' ? rawField.key.trim() : undefined;
    const label =
      typeof rawField.label === 'string' ? rawField.label.trim() : undefined;
    const type =
      rawField.type === 'number' ||
      rawField.type === 'select' ||
      rawField.type === 'toggle'
        ? rawField.type
        : 'text';

    if (!key || !label) {
      return [];
    }

    return [
      {
        key,
        label,
        type,
        required: rawField.required === true,
        options: Array.isArray(rawField.options)
          ? rawField.options
              .map((option) =>
                typeof option === 'string' ? option.trim() : undefined,
              )
              .filter((option): option is string => Boolean(option))
          : undefined,
      } satisfies CategorySchemaField,
    ];
  });
}

export function validateSpin(
  attributes: Record<string, unknown> | undefined,
  images?: ReadonlyArray<{ url: string }>,
) {
  if (!attributes?.__spin) return;
  if (
    attributes.__spin !== true ||
    !images ||
    images.length < 8 ||
    images.length > MAX_LISTING_IMAGES ||
    new Set(images.map((image) => image.url)).size !== images.length
  )
    throw new BadRequestException(
      'A 360° spin needs 8 to 10 distinct photos in order.',
    );
}

// Preserve retired fields and legacy photos only on same-category edits.
function attributesForWrite(
  category: ListingCategory,
  submitted: Record<string, unknown> | undefined,
  existing?: { categoryId: string; attributes: Prisma.JsonValue | null } | null,
) {
  const old = existing?.categoryId === category.id ? existing.attributes : null;
  const previous =
    old && typeof old === 'object' && !Array.isArray(old) ? old : {};
  const keys = new Set(
    normalizeCategorySchemaFields(category.schemaDefinition).map((f) => f.key),
  );
  if (!submitted) return existing ? previous : undefined;
  if (keys.size) {
    for (const [key, value] of Object.entries(submitted)) {
      if (key === '__spin' && typeof value === 'boolean') continue;
      if (
        !keys.has(key) &&
        (!Object.hasOwn(previous, key) || previous[key] !== value)
      ) {
        throw new BadRequestException('Unknown category field: ' + key);
      }
    }
  }
  const retired = Object.fromEntries(
    Object.entries(previous).filter(([key]) => !keys.has(key)),
  );
  return { ...retired, ...submitted };
}

function hasMeaningfulAttributeValue(
  value: unknown,
  type: CategorySchemaField['type'],
) {
  if (type === 'toggle') {
    return typeof value === 'boolean';
  }

  if (type === 'number') {
    return typeof value === 'number' && Number.isFinite(value);
  }

  if (type === 'select' || type === 'text') {
    return typeof value === 'string' && value.trim().length > 0;
  }

  return value != null;
}

function parseAttributeFilterPayload(value: string | undefined) {
  if (!value) {
    return {};
  }

  try {
    const parsed = JSON.parse(value) as unknown;

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }

    return Object.fromEntries(
      Object.entries(parsed).flatMap(([key, rawValue]) => {
        const normalizedKey = key.trim();

        if (!normalizedKey) {
          return [];
        }

        if (
          typeof rawValue === 'string' ||
          typeof rawValue === 'number' ||
          typeof rawValue === 'boolean'
        ) {
          return [[normalizedKey, rawValue] as const];
        }

        return [];
      }),
    ) as Record<string, string | number | boolean>;
  } catch {
    return {};
  }
}

function hasCoordinateRadiusFilter(query: QueryListingsDto) {
  return (
    query.centerLatitude != null &&
    query.centerLongitude != null &&
    query.radiusKilometers != null
  );
}

function toRadians(value: number) {
  return (value * Math.PI) / 180;
}

function calculateDistanceKilometers(
  latitudeA: number,
  longitudeA: number,
  latitudeB: number,
  longitudeB: number,
) {
  const earthRadiusKilometers = 6371;
  const latitudeDelta = toRadians(latitudeB - latitudeA);
  const longitudeDelta = toRadians(longitudeB - longitudeA);
  const latitudeARadians = toRadians(latitudeA);
  const latitudeBRadians = toRadians(latitudeB);
  const haversine =
    Math.sin(latitudeDelta / 2) * Math.sin(latitudeDelta / 2) +
    Math.cos(latitudeARadians) *
      Math.cos(latitudeBRadians) *
      Math.sin(longitudeDelta / 2) *
      Math.sin(longitudeDelta / 2);

  return (
    earthRadiusKilometers *
    2 *
    Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine))
  );
}

function filterListingsByCoordinateRadius<
  T extends { latitude: number | null; longitude: number | null },
>(listings: T[], query: QueryListingsDto) {
  if (!hasCoordinateRadiusFilter(query)) {
    return listings;
  }

  return listings.filter((listing) => {
    if (listing.latitude == null || listing.longitude == null) {
      return false;
    }

    return (
      calculateDistanceKilometers(
        query.centerLatitude!,
        query.centerLongitude!,
        listing.latitude,
        listing.longitude,
      ) <= query.radiusKilometers! + 1e-9 // Allow sub-millimetre rounding at the boundary.
    );
  });
}

function normalizeAttributeComparisonValue(value: unknown) {
  if (typeof value === 'string') {
    return value.trim().toLowerCase();
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }

  if (typeof value === 'boolean') {
    return value;
  }

  return undefined;
}

function listingMatchesAttributeFilters(
  listing: { attributes: Prisma.JsonValue | null },
  attributeFilters: Record<string, string | number | boolean>,
) {
  const entries = Object.entries(attributeFilters);

  if (!entries.length) {
    return true;
  }

  if (
    !listing.attributes ||
    typeof listing.attributes !== 'object' ||
    Array.isArray(listing.attributes)
  ) {
    return false;
  }

  const attributes = listing.attributes as Record<string, unknown>;

  return entries.every(([key, filterValue]) => {
    const attributeValue = normalizeAttributeComparisonValue(attributes[key]);
    const comparableFilterValue =
      normalizeAttributeComparisonValue(filterValue);

    if (attributeValue === undefined || comparableFilterValue === undefined) {
      return false;
    }

    return attributeValue === comparableFilterValue;
  });
}

function isMissingAnalyticsStorageError(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.code === 'P2021' || error.code === 'P2022')
  );
}

function buildActiveBoostWhere(
  now: Date,
  placement?: BoostPlacement,
): Prisma.BoostListRelationFilter {
  return {
    some: {
      status: BoostStatus.ACTIVE,
      transaction: {
        status: TransactionStatus.SUCCEEDED,
        type: TransactionType.BOOST_PURCHASE,
      },
      startsAt: { lte: now },
      endsAt: { gt: now },
      ...(placement ? { placement } : {}),
    },
  };
}

function buildPaidListingTransactionWhere(): Prisma.TransactionListRelationFilter {
  return {
    some: {
      type: TransactionType.LISTING_FEE,
      status: TransactionStatus.SUCCEEDED,
    },
  };
}

function getBoostPlacementPriority(query: QueryListingsDto) {
  if (query.boostPlacement) {
    return [query.boostPlacement];
  }

  if (query.categorySlug) {
    return categoryBoostPlacementPriority;
  }

  if (query.search) {
    return searchBoostPlacementPriority;
  }

  return homepageBoostPlacementPriority;
}

function getPlacementBonus(
  listing: RankedListingWithIncludes,
  placements: BoostPlacement[],
) {
  const listingPlacements = new Set(
    listing.boosts.map((boost) => boost.placement),
  );
  const index = placements.findIndex((placement) =>
    listingPlacements.has(placement),
  );

  return index === -1 ? 0 : placements.length - index;
}

function getSellerPriorityTarget(listing: RankedListingWithIncludes) {
  if (!listing.seller) {
    return undefined;
  }

  const tier = listing.seller.sellerPriorityTier;

  if (tier === SellerPriorityTier.VIP) {
    return ListingPriorityRuleTarget.VIP_SELLER;
  }

  if (
    tier === SellerPriorityTier.VERIFIED ||
    listing.seller.emailVerified ||
    listing.seller.phoneVerified
  ) {
    return ListingPriorityRuleTarget.VERIFIED_SELLER;
  }

  if (tier === SellerPriorityTier.AUTHORIZED) {
    return ListingPriorityRuleTarget.AUTHORIZED_SELLER;
  }

  return undefined;
}

function getSellerReputationScore(listing: RankedListingWithIncludes) {
  return listing.seller?.reputationScore ?? 0;
}

function getSellerPriorityLabel(target: ListingPriorityRuleTarget) {
  if (target === ListingPriorityRuleTarget.VIP_SELLER) {
    return 'VIP seller';
  }

  if (target === ListingPriorityRuleTarget.VERIFIED_SELLER) {
    return 'Verified seller';
  }

  return 'Authorized seller';
}

function getAdminPriorityOverrideScore(
  listing: RankedListingWithIncludes,
  now: Date,
  rules: PriorityRuleWeights,
) {
  if (
    !listing.adminPriorityPromoted &&
    !listing.adminPriorityPinned &&
    listing.adminPriorityScore == null
  ) {
    return undefined;
  }

  if (listing.adminPriorityExpiresAt && listing.adminPriorityExpiresAt <= now) {
    return undefined;
  }

  if (listing.adminPriorityStartsAt && listing.adminPriorityStartsAt > now) {
    return undefined;
  }

  if (listing.adminPriorityPinned) {
    return pinnedListingPriorityScore + (listing.adminPriorityScore ?? 0);
  }

  return (
    listing.adminPriorityScore ??
    rules.general.get(ListingPriorityRuleTarget.MANUAL_ADMIN_PRIORITY) ??
    0
  );
}

function compareListingsByQuerySort(
  first: RankedListingWithIncludes,
  second: RankedListingWithIncludes,
  query: QueryListingsDto,
) {
  if (query.sort === 'distance') {
    const distance = (row: RankedListingWithIncludes) =>
      row.latitude == null || row.longitude == null ? Infinity :
      calculateDistanceKilometers(query.centerLatitude!, query.centerLongitude!, row.latitude, row.longitude);
    return distance(first) - distance(second);
  }
  if (query.sort === 'price_asc' || query.sort === 'price_desc') {
    const firstPrice = Number(first.price);
    const secondPrice = Number(second.price);
    const result = firstPrice - secondPrice;

    return query.sort === 'price_asc' ? result : -result;
  }

  return second.createdAt.getTime() - first.createdAt.getTime();
}

function addDays(date: Date, days: number) {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

function normalizeFingerprintValue(value: string | null | undefined) {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function getListingFingerprint(listing: {
  sellerId: string;
  categoryId: string;
  title: string;
  description: string;
  price: Prisma.Decimal | number | string;
  currency: string;
  location: string;
}) {
  return [
    listing.sellerId,
    listing.categoryId,
    normalizeFingerprintValue(listing.title),
    normalizeFingerprintValue(listing.description),
    listing.price.toString(),
    normalizeFingerprintValue(listing.currency),
    normalizeFingerprintValue(listing.location),
  ].join('|');
}

function withoutListHeavyAttributes<
  T extends { attributes: Prisma.JsonValue | null },
>(listing: T) {
  if (
    !listing.attributes ||
    typeof listing.attributes !== 'object' ||
    Array.isArray(listing.attributes) ||
    !('__photos' in listing.attributes)
  ) {
    return listing;
  }

  const attributes = { ...listing.attributes } as Record<string, unknown>;
  delete attributes.__photos;

  return {
    ...listing,
    attributes,
  };
}

function withoutRankingTransactions(listing: RankedListingWithIncludes) {
  const { transactions, ...listingWithoutTransactions } = listing;
  void transactions;

  return withoutListHeavyAttributes(listingWithoutTransactions);
}

@Injectable()
export class ListingsService implements OnModuleInit, OnModuleDestroy {
  private expiryTimer?: ReturnType<typeof setInterval>;
  private readonly logger = new Logger(ListingsService.name);
  private lastListingExpirySweepAt = 0;
  private listingExpirySweepPromise: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mediaService?: MediaService,
    private readonly notifications?: NotificationsService,
    private readonly paymentsService?: PaymentsService,
    private readonly sellerProfilesService?: SellerProfilesService,
    private readonly listingsIndexer?: ListingsIndexer,
    @Optional() private readonly marketplaceSearch?: MarketplaceSearch,
    @Optional() private readonly reviews?: ListingReviewService,
  ) {}

  private async synchronizeListingSearchProjection(
    listing: { id: string; status: ListingStatus },
    action: string,
    previousStatus?: ListingStatus,
  ) {
    if (!this.listingsIndexer) {
      this.logger.warn(
        `Listing Elasticsearch sync skipped for ${listing.id}: indexer is unavailable`,
      );
      return;
    }

    try {
      if (listing.status === ListingStatus.ACTIVE) {
        await this.listingsIndexer.indexListing(listing);
        this.logger.log(
          `Listing ${listing.id} indexed in Elasticsearch after ${action}`,
        );
        return;
      }

      if (previousStatus === ListingStatus.ACTIVE) {
        await this.listingsIndexer.deleteListing(listing.id);
        this.logger.log(
          `Listing ${listing.id} removed from Elasticsearch after ${action}`,
        );
        return;
      }

      this.logger.log(
        `Listing ${listing.id} Elasticsearch indexing skipped after ${action}: status is ${listing.status}`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to synchronize listing ${listing.id} with Elasticsearch after ${action}: ${this.getSafeElasticsearchErrorMessage(error)}`,
      );
    }
  }

  private async deleteListingSearchProjection(
    listingId: string,
    action: string,
  ) {
    if (!this.listingsIndexer) {
      this.logger.warn(
        `Listing Elasticsearch delete skipped for ${listingId}: indexer is unavailable`,
      );
      return;
    }

    try {
      await this.listingsIndexer.deleteListing(listingId);
      this.logger.log(
        `Listing ${listingId} deleted from Elasticsearch after ${action}`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to delete listing ${listingId} from Elasticsearch after ${action}: ${this.getSafeElasticsearchErrorMessage(error)}`,
      );
    }
  }

  private getSafeElasticsearchErrorMessage(error: unknown) {
    if (error instanceof Error) {
      return error.message.replace(/\/\/([^/@\s]+)@/g, '//[redacted]@');
    }

    return 'Unknown Elasticsearch error';
  }

  private async expireDueListings() {
    const now = Date.now();

    if (this.listingExpirySweepPromise) {
      await this.listingExpirySweepPromise;
      return;
    }

    if (now - this.lastListingExpirySweepAt < 60_000) {
      return;
    }

    this.lastListingExpirySweepAt = now;
    this.listingExpirySweepPromise = this.expireAndUnindexListings(
      new Date(now),
    )
      .catch((error) => {
        this.lastListingExpirySweepAt = 0;
        throw error;
      })
      .finally(() => {
        this.listingExpirySweepPromise = null;
      });

    await this.listingExpirySweepPromise;
  }

  private async expireAndUnindexListings(now: Date) {
    // Only remove rows actually expired by this sweep, even if a seller renewed one.
    const expired = await this.prisma.listing.updateManyAndReturn({
      where: { status: ListingStatus.ACTIVE, expiresAt: { lte: now } },
      data: { status: ListingStatus.EXPIRED },
      select: { id: true, sellerId: true, title: true, updatedAt: true },
    });
    for (let i = 0; i < expired.length; i += 10) {
      await Promise.all(
        expired
          .slice(i, i + 10)
          .map(async ({ id, sellerId, title, updatedAt }) => {
            await this.deleteListingSearchProjection(id, 'expiration');
            try {
              await this.notifications?.notifyListingStatusChanged({
                userId: sellerId,
                listingId: id,
                listingTitle: title,
                status: ListingStatus.EXPIRED,
                version: updatedAt,
              });
            } catch {
              this.logger.warn(
                'Could not deliver listing expiry alert for ' + id,
              );
            }
          }),
      );
    }
  }

  private getLifecycleDataForStatus(
    status: ListingStatus,
    category: ListingCategory,
  ): ListingLifecycleData {
    const now = new Date();

    if (status === ListingStatus.ACTIVE) {
      return {
        approvedAt: now,
        reviewedAt: now,
        rejectedAt: null,
        rejectionReason: null,
        publishedAt: now,
        expiresAt: addDays(now, category.listingExpiryDays),
        soldAt: null,
        removedAt: null,
      };
    }

    if (status === ListingStatus.SOLD) {
      return {
        soldAt: now,
      };
    }

    if (status === ListingStatus.REMOVED || status === ListingStatus.DELETED) {
      return {
        removedAt: now,
      };
    }

    if (status === ListingStatus.REJECTED) {
      return {
        rejectedAt: now,
        reviewedAt: now,
        approvedAt: null,
        publishedAt: null,
        expiresAt: null,
        soldAt: null,
      };
    }

    if (status === ListingStatus.PENDING) {
      return {
        submittedAt: now,
        approvedAt: null,
        rejectedAt: null,
        reviewedAt: null,
        reviewedById: null,
        rejectionReason: null,
        publishedAt: null,
        expiresAt: null,
        soldAt: null,
        removedAt: null,
      };
    }

    if (status === ListingStatus.DRAFT) {
      return {
        submittedAt: null,
        approvedAt: null,
        rejectedAt: null,
        reviewedAt: null,
        reviewedById: null,
        rejectionReason: null,
        publishedAt: null,
        expiresAt: null,
        soldAt: null,
        removedAt: null,
      };
    }

    return {};
  }

  private async resolveCategory(categorySlug: string) {
    const category = await this.prisma.category.findUnique({
      where: { slug: categorySlug },
    });

    if (!category || !category.isActive) {
      throw new NotFoundException('Category not found');
    }

    return category;
  }

  private async assertCategoryAllowsDirectListings(category: ListingCategory) {
    const activeChildCount = await this.prisma.category.count({
      where: {
        parentId: category.id,
        isActive: true,
      },
    });

    if (activeChildCount > 0) {
      throw new BadRequestException(
        'Choose a subcategory before submitting this listing',
      );
    }
  }

  private validateListingAttributesForCategory(
    category: ListingCategory,
    attributes: Record<string, unknown> | undefined,
  ) {
    const schemaFields = normalizeCategorySchemaFields(
      category.schemaDefinition,
    );

    if (!schemaFields.length) {
      return;
    }

    const safeAttributes = attributes ?? {};
    const errors: string[] = [];

    for (const field of schemaFields) {
      const value = safeAttributes[field.key];

      if (field.required && !hasMeaningfulAttributeValue(value, field.type)) {
        errors.push(`${field.label} is required`);
        continue;
      }

      if (value == null) {
        continue;
      }

      if (field.type === 'number') {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          errors.push(`${field.label} must be a valid number`);
        }
        continue;
      }

      if (field.type === 'toggle') {
        if (typeof value !== 'boolean') {
          errors.push(`${field.label} must be yes or no`);
        }
        continue;
      }

      if (typeof value !== 'string' || !value.trim()) {
        errors.push(`${field.label} must be a valid value`);
        continue;
      }

      if (field.type === 'select' && !field.options?.includes(value)) {
        errors.push(`${field.label} must match one of the allowed options`);
      }
    }

    if (errors.length) {
      throw new BadRequestException(errors[0]);
    }
  }

  private async validateListingSubmission(
    category: ListingCategory,
    attributes: Record<string, unknown> | undefined,
  ) {
    await this.assertCategoryAllowsDirectListings(category);
    this.validateListingAttributesForCategory(category, attributes);
  }

  private resolveBulkImportSeller(
    row: BulkImportListingRowDto,
    {
      existingSellerId,
      sellersByEmail,
      sellersById,
      sellersByPhone,
    }: {
      existingSellerId?: string | null;
      sellersByEmail: Map<string, BulkImportSeller>;
      sellersById: Map<string, BulkImportSeller>;
      sellersByPhone: Map<string, BulkImportSeller>;
    },
  ) {
    const sellerId = row.sellerId?.trim();

    if (sellerId) {
      const seller = sellersById.get(sellerId);

      if (!seller) {
        throw new NotFoundException(`Seller "${sellerId}" was not found`);
      }

      return seller;
    }

    const sellerEmail = row.sellerEmail?.trim().toLowerCase();

    if (sellerEmail) {
      const seller = sellersByEmail.get(sellerEmail);

      if (!seller) {
        throw new NotFoundException(
          `Seller email "${row.sellerEmail}" was not found`,
        );
      }

      return seller;
    }

    const sellerPhone = row.sellerPhone?.trim();

    if (sellerPhone) {
      const seller = sellersByPhone.get(sellerPhone);

      if (!seller) {
        throw new NotFoundException(
          `Seller phone "${row.sellerPhone}" was not found`,
        );
      }

      return seller;
    }

    if (existingSellerId) {
      return sellersById.get(existingSellerId) ?? null;
    }

    return null;
  }

  private normalizeBulkImportAttributes(
    category: BulkImportCategory,
    attributes: Record<string, unknown> | undefined,
  ) {
    if (!attributes) {
      return undefined;
    }

    const schema = normalizeCategorySchemaFields(category.schemaDefinition);

    const normalized = Object.entries(attributes).reduce<
      Record<string, unknown>
    >((acc, [key, rawValue]) => {
      if (
        rawValue == null ||
        (typeof rawValue === 'string' && !rawValue.trim())
      ) {
        return acc;
      }

      const field = schema.find((item) => item.key === key);

      if (!field) {
        acc[key] = this.normalizeLooseBulkImportValue(rawValue);
        return acc;
      }

      acc[key] = this.normalizeBulkImportAttributeValue(field, rawValue);
      return acc;
    }, {});

    return Object.keys(normalized).length ? normalized : undefined;
  }

  private normalizeBulkImportAttributeValue(
    field: CategorySchemaField,
    rawValue: unknown,
  ) {
    if (field.type === 'toggle') {
      if (typeof rawValue === 'boolean') {
        return rawValue;
      }

      if (typeof rawValue === 'string') {
        const normalized = rawValue.trim().toLowerCase();

        if (['true', 'yes', '1', 'y'].includes(normalized)) {
          return true;
        }

        if (['false', 'no', '0', 'n'].includes(normalized)) {
          return false;
        }
      }

      return rawValue;
    }

    if (field.type === 'number') {
      if (typeof rawValue === 'number') {
        return rawValue;
      }

      if (typeof rawValue === 'string') {
        const numeric = Number(rawValue.trim());
        return Number.isFinite(numeric) ? numeric : rawValue.trim();
      }
    }

    if (typeof rawValue === 'string') {
      return rawValue.trim();
    }

    return rawValue;
  }

  private normalizeLooseBulkImportValue(rawValue: unknown) {
    if (typeof rawValue !== 'string') {
      return rawValue;
    }

    const trimmed = rawValue.trim();
    const normalized = trimmed.toLowerCase();

    if (['true', 'yes', '1'].includes(normalized)) {
      return true;
    }

    if (['false', 'no', '0'].includes(normalized)) {
      return false;
    }

    const numeric = Number(trimmed);

    if (trimmed && Number.isFinite(numeric)) {
      return numeric;
    }

    return trimmed;
  }

  private buildBulkImportImages(images: ListingImageInputDto[] | undefined) {
    if (!images?.length) {
      return [];
    }

    const primaryIndex = Math.max(
      images.findIndex((image) => image.isPrimary),
      0,
    );

    return images
      .map((image, index) => ({
        url: image.url?.trim() ?? '',
        altText: image.altText?.trim() || undefined,
        sortOrder: index,
        isPrimary: index === primaryIndex,
      }))
      .filter((image) => image.url);
  }

  private async resolveDraftCategory(categorySlug?: string) {
    if (categorySlug) {
      return this.resolveCategory(categorySlug);
    }

    const category = await this.prisma.category.findFirst({
      where: { isActive: true },
      orderBy: [{ parentId: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
    });

    if (!category) {
      throw new NotFoundException('Category not found');
    }

    return category;
  }

  private async getCategorySlugScope(categorySlug: string) {
    const categories = await this.prisma.category.findMany({
      where: { isActive: true },
      select: {
        id: true,
        slug: true,
        parentId: true,
      },
    });
    const selected = categories.find(
      (category) => category.slug === categorySlug,
    );

    if (!selected) {
      return [categorySlug];
    }

    const childrenByParent = new Map<string, typeof categories>();

    for (const category of categories) {
      if (!category.parentId) {
        continue;
      }

      const children = childrenByParent.get(category.parentId) ?? [];
      children.push(category);
      childrenByParent.set(category.parentId, children);
    }

    const scopedSlugs = new Set<string>();
    const queue = [selected];

    while (queue.length) {
      const category = queue.shift();

      if (!category || scopedSlugs.has(category.slug)) {
        continue;
      }

      scopedSlugs.add(category.slug);
      queue.push(...(childrenByParent.get(category.id) ?? []));
    }

    return Array.from(scopedSlugs);
  }

  async onModuleInit() {
    await this.seedMarketplaceSettings();
    await this.seedDefaultPriorityRules();
    await this.seedDefaults();
    this.expiryTimer = setInterval(() => {
      void this.expireDueListings().catch(() =>
        this.logger.warn('Listing expiry sweep failed'),
      );
    }, 60000);
    this.expiryTimer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.expiryTimer);
  }

  async seedDefaults() {
    const listingCount = await this.prisma.listing.count();

    if (listingCount > 0) {
      return;
    }

    for (const seller of demoSellers) {
      const passwordHash = await bcryptLib.hash(seller.password, 10);

      await this.prisma.user.upsert({
        where: { email: seller.email },
        update: {
          displayName: seller.displayName,
          phone: seller.phone,
          phoneVerified: seller.phoneVerified,
          emailVerified: seller.emailVerified,
          role: seller.role,
          passwordHash,
        },
        create: {
          email: seller.email,
          displayName: seller.displayName,
          phone: seller.phone,
          phoneVerified: seller.phoneVerified,
          emailVerified: seller.emailVerified,
          role: seller.role,
          passwordHash,
        },
      });
    }

    for (const listing of defaultListings) {
      const seller = await this.prisma.user.findUnique({
        where: { email: listing.sellerEmail },
      });
      const category = await this.prisma.category.findUnique({
        where: { slug: listing.categorySlug },
      });

      if (!seller || !category) {
        continue;
      }

      await this.prisma.listing.create({
        data: {
          title: listing.title,
          description: listing.description,
          price: listing.price,
          currency: listing.currency,
          location: listing.location,
          latitude: null,
          longitude: null,
          status: listing.status,
          ...this.getLifecycleDataForStatus(listing.status, category),
          attributes: listing.attributes,
          sellerId: seller.id,
          categoryId: category.id,
          images: {
            create: listing.imageUrls.map((url: string, index: number) => ({
              url,
              altText: listing.title,
              sortOrder: index,
              isPrimary: index === 0,
            })),
          },
        },
      });
    }
  }

  async create(user: ActingUser, createListingDto: CreateListingDto) {
    const afterCommit: Array<() => Promise<void>> = [];
    const listing = isAdminRole(user.role)
      ? await this.createWithQuota(
          user,
          createListingDto,
          this.prisma,
          afterCommit,
        )
      : await withSellerQuotaLock(this.prisma, user.id, (tx) =>
          this.createWithQuota(user, createListingDto, tx, afterCommit),
        );
    for (const effect of afterCommit) await effect();
    return {
      ...(await this.attachSellerRatingSummary(listing)),
      feeDecision: await this.submissionFeeDecision(listing),
    };
  }

  private async createWithQuota(
    user: ActingUser,
    createListingDto: CreateListingDto,
    db: Prisma.TransactionClient,
    afterCommit: Array<() => Promise<void>>,
  ) {
    const isAdmin = isAdminRole(user.role);

    if (!isAdmin) {
      await this.requireSellerProfilesService().assertApprovedSeller(user.id);
    }

    const category = await this.resolveCategory(createListingDto.categorySlug);
    const attributes = attributesForWrite(
      category,
      createListingDto.attributes,
    );
    await this.validateListingSubmission(category, attributes);
    const clientDraftKey = createListingDto.clientDraftKey?.trim() || undefined;
    const images = await this.prepareListingImages(
      user.id,
      createListingDto.images,
    );
    validateSpin(attributes, images);
    const keyedListing = clientDraftKey
      ? await db.listing.findUnique({
          where: {
            sellerId_clientDraftKey: {
              sellerId: user.id,
              clientDraftKey,
            },
          },
          include: listingInclude,
        })
      : null;

    if (keyedListing && keyedListing.status !== ListingStatus.DRAFT) {
      this.logger.log(
        `Listing ${keyedListing.id} Elasticsearch indexing skipped after create: idempotent listing already exists`,
      );
      return withoutListHeavyAttributes(keyedListing);
    }

    const quotaPolicy = isAdmin
      ? await this.getListingQuotaPolicy()
      : await this.getListingQuotaPolicy(user.id, category.id);

    if (!isAdmin) {
      await this.assertSellerListingCapacity(
        user.id,
        quotaPolicy,
        undefined,
        db,
      );
    }
    const paymentMode = isAdmin
      ? (createListingDto.listingPaymentMode ?? ListingPaymentMode.FREE)
      : await this.resolveListingPaymentMode(
          user.id,
          createListingDto.listingPaymentMode,
          quotaPolicy,
          db,
        );
    if (
      isAdmin &&
      (paymentMode === ListingPaymentMode.PAID ||
        createListingDto.status === ListingStatus.APPROVED_UNPAID)
    ) {
      throw new BadRequestException(
        'Submit paid listings through seller review',
      );
    }
    const requestedStatus = isAdmin
      ? (createListingDto.status ?? ListingStatus.ACTIVE)
      : ListingStatus.PENDING;
    const status =
      requestedStatus === ListingStatus.ACTIVE &&
      paymentMode === ListingPaymentMode.PAID
        ? ListingStatus.PENDING
        : requestedStatus;
    const listingData: Prisma.ListingCreateArgs['data'] = {
      clientDraftKey,
      title: createListingDto.title,
      description: createListingDto.description,
      price: new Prisma.Decimal(createListingDto.price),
      currency: createListingDto.currency ?? 'AED',
      location: createListingDto.location,
      latitude: createListingDto.latitude ?? null,
      longitude: createListingDto.longitude ?? null,
      status,
      listingPaymentMode: paymentMode,
      ...this.getLifecycleDataForStatus(status, category),
      attributes: toJsonValue(attributes),
      sellerId: user.id,
      categoryId: category.id,
      images: images?.length
        ? { create: images.map((image) => this.toListingImageCreate(image)) }
        : undefined,
    };
    const matchingDraft =
      keyedListing ??
      (await db.listing.findFirst({
        where: {
          sellerId: user.id,
          status: ListingStatus.DRAFT,
          categoryId: category.id,
          title: createListingDto.title,
          description: createListingDto.description,
          price: new Prisma.Decimal(createListingDto.price),
          currency: createListingDto.currency ?? 'AED',
          location: createListingDto.location,
          latitude: createListingDto.latitude ?? null,
          longitude: createListingDto.longitude ?? null,
        },
        orderBy: { updatedAt: 'desc' },
        include: listingInclude,
      }));

    if (matchingDraft) {
      const updatedDraft = await db.listing.update({
        where: { id: matchingDraft.id, status: ListingStatus.DRAFT },
        data: {
          ...listingData,
          images: {
            deleteMany: {},
            create:
              images?.map((image) => this.toListingImageCreate(image)) ?? [],
          },
        },
        include: listingInclude,
      });

      afterCommit.push(async () => {
        await this.attachPreparedImagesToListing(updatedDraft.id, images);
        await this.synchronizeListingSearchProjection(
          updatedDraft,
          'create from matching draft',
          matchingDraft.status,
        );
      });

      return updatedDraft;
    }

    const listing = await db.listing.create({
      data: listingData,
      include: listingInclude,
    });

    afterCommit.push(async () => {
      await this.attachPreparedImagesToListing(listing.id, images);
      await this.synchronizeListingSearchProjection(listing, 'create');
    });

    return listing;
  }

  async bulkImport(user: ActingUser, dto: BulkImportListingsDto) {
    if (!hasAdminPermission(user.role, 'LISTINGS_MODERATE')) {
      throw new ForbiddenException('Listing moderation permission required');
    }
    const rows = dto.rows ?? [];

    if (!rows.length) {
      throw new BadRequestException('At least one listing row is required');
    }

    const [categories, sellers, existingListings] = await Promise.all([
      this.prisma.category.findMany({
        select: {
          id: true,
          slug: true,
          name: true,
          listingExpiryDays: true,
          schemaDefinition: true,
          parentId: true,
          isActive: true,
        },
      }),
      this.prisma.user.findMany({
        select: {
          id: true,
          email: true,
          phone: true,
        },
      }),
      this.prisma.listing.findMany({
        where: {
          id: {
            in: rows.flatMap((row) => (row.listingId ? [row.listingId] : [])),
          },
        },
        include: {
          images: true,
        },
      }),
    ]);

    const categoriesBySlug = new Map(
      categories.map((category) => [category.slug, category]),
    );
    const sellersById = new Map(sellers.map((seller) => [seller.id, seller]));
    const sellersByEmail = new Map(
      sellers.map((seller) => [seller.email.trim().toLowerCase(), seller]),
    );
    const sellersByPhone = new Map(
      sellers
        .filter((seller) => seller.phone)
        .map((seller) => [seller.phone?.trim() ?? '', seller]),
    );
    const existingListingsById = new Map(
      existingListings.map((listing) => [listing.id, listing]),
    );

    const summary = {
      created: 0,
      updated: 0,
      skipped: 0,
      processed: rows.length,
      failed: 0,
      errors: [] as string[],
    };

    for (const [index, row] of rows.entries()) {
      try {
        const existing = row.listingId
          ? (existingListingsById.get(row.listingId) ?? null)
          : null;

        if (existing && !dto.updateExisting) {
          summary.skipped += 1;
          continue;
        }

        if (row.listingId && !existing) {
          throw new BadRequestException(
            `Listing "${row.listingId}" was not found for updating`,
          );
        }

        const category = categoriesBySlug.get(row.categorySlug.trim());

        if (!category) {
          throw new NotFoundException(
            `Category "${row.categorySlug}" was not found`,
          );
        }

        if (!category.isActive) {
          throw new BadRequestException(
            `Category "${row.categorySlug}" is inactive`,
          );
        }

        const seller =
          this.resolveBulkImportSeller(row, {
            existingSellerId: existing?.sellerId ?? null,
            sellersByEmail,
            sellersById,
            sellersByPhone,
          }) ?? null;

        if (!seller) {
          throw new BadRequestException(
            'Seller ID, seller email, or seller phone is required',
          );
        }

        if (existing && seller.id !== existing.sellerId) {
          throw new BadRequestException(
            'Bulk edits cannot transfer listing ownership.',
          );
        }
        const fields = {
          title: row.title.trim(),
          description: row.description.trim(),
          price: row.price,
          currency: row.currency?.trim() || existing?.currency || 'AED',
          location: row.location.trim(),
          categorySlug: category.slug,
          attributes:
            row.attributes === undefined
              ? undefined
              : this.normalizeBulkImportAttributes(category, row.attributes),
          images: row.images,
        };
        if (!fields.title || !fields.description || !fields.location) {
          throw new BadRequestException(
            'Title, description and location are required.',
          );
        }
        if (existing) {
          const afterCommit: Array<() => Promise<void>> = [];
          await withSellerQuotaLock(this.prisma, seller.id, (tx) =>
            this.updateWithQuota(
              user,
              existing.id,
              fields,
              tx,
              afterCommit,
              seller.id,
              {
                category,
                updatedAt: existing.updatedAt,
              },
            ),
          );
          for (const effect of afterCommit) await effect();
          summary.updated += 1;
          continue;
        }

        await this.requireSellerProfilesService().assertApprovedSeller(
          seller.id,
        );
        const attributes = attributesForWrite(category, fields.attributes);
        await this.validateListingSubmission(category, attributes);
        const images = this.buildBulkImportImages(row.images);
        validateSpin(attributes, images);
        const createdListing = await withSellerQuotaLock(
          this.prisma,
          seller.id,
          async (tx) => {
            const policy = await this.getListingQuotaPolicy(
              seller.id,
              category.id,
            );
            const mode = await this.resolveListingPaymentMode(
              seller.id,
              undefined,
              policy,
              tx,
            );
            const status =
              mode === ListingPaymentMode.FREE
                ? ListingStatus.ACTIVE
                : ListingStatus.PENDING;
            if (status === ListingStatus.ACTIVE) {
              await this.assertActiveListingCapacity(tx, seller.id, policy);
            } else {
              await this.assertSellerListingCapacity(
                seller.id,
                policy,
                undefined,
                tx,
              );
            }
            return tx.listing.create({
              data: {
                title: fields.title,
                description: fields.description,
                price: new Prisma.Decimal(fields.price),
                currency: fields.currency,
                location: fields.location,
                status,
                listingPaymentMode: mode,
                attributes: toJsonValue(attributes),
                sellerId: seller.id,
                categoryId: category.id,
                submittedAt: new Date(),
                reviewedById: status === ListingStatus.ACTIVE ? user.id : null,
                ...this.getLifecycleDataForStatus(status, category),
                images: images.length ? { create: images } : undefined,
              },
              include: listingInclude,
            });
          },
        );
        summary.created += 1;
        await this.synchronizeListingSearchProjection(
          createdListing,
          'bulk import create',
        );
      } catch (error) {
        summary.failed += 1;
        summary.errors.push(
          `Row ${index + 2}: ${
            error instanceof Error ? error.message : 'Import failed'
          }`,
        );
      }
    }

    return summary;
  }

  async deleteAll(_user: { id: string }) {
    void _user;

    const listings = await this.prisma.listing.findMany({
      select: {
        id: true,
        status: true,
      },
    });
    const result = await this.prisma.listing.deleteMany({});

    await Promise.all(
      listings
        .filter((listing) => listing.status === ListingStatus.ACTIVE)
        .map((listing) =>
          this.deleteListingSearchProjection(listing.id, 'delete all'),
        ),
    );

    return {
      deleted: result.count,
    };
  }

  async saveDraft(user: ActingUser, draftDto: SaveListingDraftDto) {
    if (!isAdminRole(user.role)) {
      await this.requireSellerProfilesService().assertApprovedSeller(user.id);
    }

    const clientDraftKey = draftDto.clientDraftKey.trim();

    if (!clientDraftKey) {
      throw new BadRequestException('Draft key is required');
    }

    const existing = draftDto.listingId
      ? await this.prisma.listing.findUnique({
          where: { id: draftDto.listingId },
          include: { images: true },
        })
      : await this.prisma.listing.findUnique({
          where: {
            sellerId_clientDraftKey: {
              sellerId: user.id,
              clientDraftKey,
            },
          },
          include: { images: true },
        });

    if (existing && existing.sellerId !== user.id && !isAdminRole(user.role)) {
      throw new ForbiddenException('You can only update your own drafts');
    }

    if (existing && existing.status !== ListingStatus.DRAFT) {
      const publishedListing = await this.prisma.listing.findUnique({
        where: { id: existing.id },
        include: listingInclude,
      });

      if (publishedListing) {
        return withoutListHeavyAttributes(publishedListing);
      }

      throw new BadRequestException('Only draft listings can be auto-saved');
    }

    const category = draftDto.categorySlug
      ? await this.resolveCategory(draftDto.categorySlug)
      : existing
        ? await this.prisma.category.findUnique({
            where: { id: existing.categoryId },
          })
        : await this.resolveDraftCategory();

    if (!category) {
      throw new NotFoundException('Category not found');
    }

    const images = await this.prepareListingImages(
      user.id,
      draftDto.images,
      existing?.images ?? [],
    );
    const baseData = {
      clientDraftKey,
      title: draftDto.title ?? existing?.title ?? 'Untitled draft',
      description: draftDto.description ?? existing?.description ?? '',
      price:
        typeof draftDto.price === 'number'
          ? new Prisma.Decimal(draftDto.price)
          : (existing?.price ?? new Prisma.Decimal(0)),
      currency: draftDto.currency ?? existing?.currency ?? 'AED',
      location: draftDto.location ?? existing?.location ?? '',
      latitude:
        draftDto.latitude !== undefined
          ? draftDto.latitude
          : (existing?.latitude ?? null),
      longitude:
        draftDto.longitude !== undefined
          ? draftDto.longitude
          : (existing?.longitude ?? null),
      status: ListingStatus.DRAFT,
      listingPaymentMode:
        existing?.listingPaymentMode ?? ListingPaymentMode.FREE,
      ...this.getLifecycleDataForStatus(ListingStatus.DRAFT, category),
      attributes:
        draftDto.attributes === undefined
          ? undefined
          : toJsonValue(draftDto.attributes),
      categoryId: category.id,
    };

    if (existing) {
      const updatedDraft = await this.prisma.listing.update({
        where: { id: existing.id, status: ListingStatus.DRAFT },
        data: {
          ...baseData,
          images:
            images === undefined
              ? undefined
              : {
                  deleteMany: {},
                  create: images.map((image) =>
                    this.toListingImageCreate(image),
                  ),
                },
        },
        include: listingInclude,
      });

      await this.attachPreparedImagesToListing(updatedDraft.id, images);

      return updatedDraft;
    }

    const draft = await this.prisma.listing.create({
      data: {
        ...baseData,
        sellerId: user.id,
        images: images?.length
          ? { create: images.map((image) => this.toListingImageCreate(image)) }
          : undefined,
      },
      include: listingInclude,
    });

    await this.attachPreparedImagesToListing(draft.id, images);

    return draft;
  }

  async getMyListingQuota(userId: string, categorySlug?: string) {
    const category = categorySlug
      ? await this.resolveCategory(categorySlug)
      : undefined;
    const policy = await this.getListingQuotaPolicy(userId, category?.id);
    const [used, activeCount, pendingCount] = await Promise.all([
      this.countUsedFreeListings(userId, policy.freeQuotaCategoryIds),
      this.prisma.listing.count({
        where: {
          sellerId: userId,
          status: ListingStatus.ACTIVE,
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
          ...(policy.activeQuotaCategoryIds
            ? { categoryId: { in: policy.activeQuotaCategoryIds } }
            : {}),
        },
      }),
      this.prisma.listing.count({
        where: {
          sellerId: userId,
          status: {
            in: [ListingStatus.PENDING, ListingStatus.APPROVED_UNPAID],
          },
          ...(policy.pendingQuotaCategoryIds
            ? { categoryId: { in: policy.pendingQuotaCategoryIds } }
            : {}),
        },
      }),
    ]);
    const now = getCurrentMonthStart();
    const remaining = Math.max(policy.freeListingAllowance - used, 0);
    return {
      categoryId: category?.id ?? null,
      tierName: policy.tierName,
      ruleSources: policy.ruleSources,
      freeListingAllowance: policy.freeListingAllowance,
      freeListingUsed: used,
      freeListingRemaining: remaining,
      listingFeeAmount: policy.listingFeeAmount.toFixed(2),
      listingFeeCurrency: policy.listingFeeCurrency,
      paidListingFallbackEnabled: !policy.listingFeeAmount.isZero(),
      effectiveFeeAmount:
        remaining > 0 ? '0.00' : policy.listingFeeAmount.toFixed(2),
      activeListingLimit: policy.activeListingLimit ?? null,
      pendingListingLimit: policy.pendingListingLimit ?? null,
      activeListingCount: activeCount,
      pendingListingCount: pendingCount,
      canSubmit:
        (policy.activeListingLimit == null ||
          activeCount < policy.activeListingLimit) &&
        (policy.pendingListingLimit == null ||
          pendingCount < policy.pendingListingLimit),
      resetTimezone: 'UTC',
      periodStartsAt: now.toISOString(),
      resetsAt: new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
      ).toISOString(),
    };
  }

  async markListingPaymentSucceeded(
    user: ActingUser,
    listingId: string,
    dto: CompleteListingPaymentDto,
  ) {
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
      select: {
        id: true,
        sellerId: true,
        status: true,
      },
    });

    if (!listing || listing.status === ListingStatus.DELETED) {
      throw new NotFoundException('Listing not found');
    }

    if (!isAdminRole(user.role) && listing.sellerId !== user.id) {
      throw new ForbiddenException(
        'You can only complete payment for your own listing',
      );
    }

    const transaction = await this.prisma.transaction.findFirst({
      where: {
        listingId,
        userId: listing.sellerId,
        type: TransactionType.LISTING_FEE,
        status: TransactionStatus.PENDING,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!transaction) {
      throw new BadRequestException(
        'This listing does not have a pending listing-fee payment',
      );
    }

    return this.requirePaymentsService().completeListingFeePaymentForActor(
      user,
      transaction.id,
      dto,
    );
  }

  async publishDraft(
    user: ActingUser,
    id: string,
    createListingDto: CreateListingDto,
  ) {
    const afterCommit: Array<() => Promise<void>> = [];
    const owner = isAdminRole(user.role)
      ? await this.prisma.listing.findUnique({
          where: { id },
          select: { sellerId: true },
        })
      : null;
    const sellerId = owner?.sellerId ?? user.id;
    const listing = await withSellerQuotaLock(this.prisma, sellerId, (tx) =>
      this.publishDraftWithQuota(
        user,
        id,
        createListingDto,
        tx,
        afterCommit,
        sellerId,
      ),
    );
    for (const effect of afterCommit) await effect();
    return {
      ...(await this.attachSellerRatingSummary(listing)),
      feeDecision: await this.submissionFeeDecision(listing),
    };
  }

  private async publishDraftWithQuota(
    user: ActingUser,
    id: string,
    createListingDto: CreateListingDto,
    db: Prisma.TransactionClient,
    afterCommit: Array<() => Promise<void>>,
    sellerId: string,
  ) {
    const listing = await db.listing.findUnique({
      where: { id },
      include: { images: true },
    });

    if (!listing || listing.status === ListingStatus.DELETED) {
      throw new NotFoundException('Listing not found');
    }

    const isAdmin = isAdminRole(user.role) && sellerId === user.id;

    if (listing.sellerId !== sellerId) {
      throw new ForbiddenException('You can only publish your own drafts');
    }

    if (!isAdmin) {
      await this.requireSellerProfilesService().assertApprovedSeller(sellerId);
    }

    if (listing.status !== ListingStatus.DRAFT) {
      throw new BadRequestException('Only draft listings can be published');
    }

    const category = await this.resolveCategory(createListingDto.categorySlug);
    const attributes = attributesForWrite(
      category,
      createListingDto.attributes,
      listing,
    );
    await this.validateListingSubmission(category, attributes);
    const quotaPolicy = isAdmin
      ? await this.getListingQuotaPolicy()
      : await this.getListingQuotaPolicy(sellerId, category.id);
    if (!isAdmin) {
      await this.assertSellerListingCapacity(
        sellerId,
        quotaPolicy,
        listing.id,
        db,
      );
    }
    const images = await this.prepareListingImages(
      user.id,
      createListingDto.images,
      listing.images ?? [],
    );
    validateSpin(attributes, images ?? listing.images);
    const paymentMode = isAdmin
      ? (createListingDto.listingPaymentMode ?? listing.listingPaymentMode)
      : await this.resolveListingPaymentMode(
          sellerId,
          createListingDto.listingPaymentMode,
          quotaPolicy,
          db,
        );

    const status =
      isAdmin && paymentMode === ListingPaymentMode.FREE
        ? ListingStatus.ACTIVE
        : ListingStatus.PENDING;

    const updateData: Prisma.ListingUpdateArgs['data'] = {
      title: createListingDto.title,
      description: createListingDto.description,
      price: new Prisma.Decimal(createListingDto.price),
      currency: createListingDto.currency ?? 'AED',
      location: createListingDto.location,
      latitude: createListingDto.latitude ?? null,
      longitude: createListingDto.longitude ?? null,
      status,
      listingPaymentMode: paymentMode,
      ...this.getLifecycleDataForStatus(status, category),
      attributes: toJsonValue(attributes),
      categoryId: category.id,
      images:
        images === undefined
          ? undefined
          : {
              deleteMany: {},
              create:
                images?.map((image) => this.toListingImageCreate(image)) ?? [],
            },
    };
    const updatedDraft = await db.listing.update({
      where: { id, status: ListingStatus.DRAFT, updatedAt: listing.updatedAt },
      data: updateData,
      include: listingInclude,
    });

    afterCommit.push(async () => {
      await this.attachPreparedImagesToListing(updatedDraft.id, images);
      await this.synchronizeListingSearchProjection(
        updatedDraft,
        'publish draft',
        listing.status,
      );
    });

    return updatedDraft;
  }

  private listingWhere(
    query: QueryListingsDto,
    categorySlugs: string[] | undefined,
    now: Date,
    includeHidden = false,
    candidates?: Map<string, number>,
  ) {
    const hasCoordinateRadius = hasCoordinateRadiusFilter(query);
    const box = geoBounds(query.bounds);
    if (query.sort === 'distance' && (query.centerLatitude == null || query.centerLongitude == null)) {
      throw new BadRequestException('Distance sort requires a map center');
    }
    const where: Prisma.ListingWhereInput = {
      ...(includeHidden
        ? query.status
          ? { status: query.status }
          : {}
        : publicListingWhere(now)),
      ...(query.sellerId ? { sellerId: query.sellerId } : {}),
      ...(categorySlugs
        ? {
            category: {
              slug: { in: categorySlugs },
            },
          }
        : {}),
      ...(query.location && !box && !hasCoordinateRadius
        ? {
            location: {
              contains: query.location,
              mode: 'insensitive' as const,
            },
          }
        : {}),
      ...(query.minPrice != null || query.maxPrice != null
        ? {
            price: {
              ...(query.minPrice != null
                ? { gte: new Prisma.Decimal(query.minPrice) }
                : {}),
              ...(query.maxPrice != null
                ? { lte: new Prisma.Decimal(query.maxPrice) }
                : {}),
            },
          }
        : {}),
      ...(candidates
        ? { id: { in: [...candidates.keys()] } }
        : query.search
          ? {
              OR: [
                {
                  title: {
                    contains: query.search,
                    mode: 'insensitive' as const,
                  },
                },
                {
                  description: {
                    contains: query.search,
                    mode: 'insensitive' as const,
                  },
                },
                {
                  location: {
                    contains: query.search,
                    mode: 'insensitive' as const,
                  },
                },
              ],
            }
          : {}),
      ...(box ? {
        latitude: { gte: box.south, lte: box.north },
        longitude: { gte: box.west, lte: box.east },
      } : hasCoordinateRadius || query.sort === 'distance'
        ? { latitude: { not: null }, longitude: { not: null } }
        : {}),
    };

    return where;
  }

  async savedSearchMatches(userId: string, query: QueryListingsDto) {
    const categories = query.categorySlug
      ? await this.getCategorySlugScope(query.categorySlug)
      : undefined;
    const attrs = parseAttributeFilterPayload(query.attributeFilters);
    const rows = await this.prisma.listing.findMany({
      where: {
        ...this.listingWhere(query, categories, new Date()),
        sellerId: { not: userId },
        seller: { deactivatedAt: null },
      },
      select: {
        id: true, title: true, price: true, currency: true, updatedAt: true,
        attributes: true, latitude: true, longitude: true,
      },
    });
    return filterListingsByCoordinateRadius(rows, query).filter((row) =>
      listingMatchesAttributeFilters(row, attrs),
    );
  }

  async findAll(
    query: QueryListingsDto,
    includeHidden = false,
    reportSource?: (source: string) => void,
    useIndex = true,
  ) {
    if (query.radiusKilometers != null && !hasCoordinateRadiusFilter(query)) {
      throw new BadRequestException(
        'A radius requires both center coordinates',
      );
    }
    const scope = query.categorySlug
      ? this.getCategorySlugScope(query.categorySlug)
      : Promise.resolve(undefined);
    const [categorySlugs, priorityRules, candidates] = await Promise.all([
      scope,
      this.getActivePriorityRuleWeights(),
      useIndex && !includeHidden && query.sort && this.marketplaceSearch
        ? scope.then((categories) =>
            this.marketplaceSearch!.candidates(query, categories),
          )
        : undefined,
      this.expireDueListings(),
    ]);
    reportSource?.(candidates ? 'elasticsearch' : 'postgresql');
    const attributeFilters = parseAttributeFilterPayload(
      query.attributeFilters,
    );
    const hasAttributeFilters = Object.keys(attributeFilters).length > 0;
    const hasCoordinateRadius = hasCoordinateRadiusFilter(query);
    const supplements = {
      includeAnalytics: query.includeAnalytics !== false,
      includeSellerRatings: query.includeSellerRatings !== false,
    };
    const now = new Date();
    const take = query.take ?? 25;
    const where = this.listingWhere(query, categorySlugs, now, includeHidden, candidates);

    const orderBy: Prisma.ListingOrderByWithRelationInput =
      query.sort === 'price_asc'
        ? { price: 'asc' }
        : query.sort === 'price_desc'
          ? { price: 'desc' }
          : { createdAt: 'desc' };

    if (includeHidden) {
      const placements = getBoostPlacementPriority(query);
      const listings = await this.prisma.listing.findMany({
        where,
        orderBy,
        take: hasAttributeFilters || hasCoordinateRadius ? undefined : take,
        include: {
          ...rankedListingInclude,
          boosts: {
            where: buildActiveBoostWhere(now).some,
            orderBy: [{ startsAt: 'desc' as const }],
          },
        },
      });

      return this.attachSellerRatingSummaries(
        filterListingsByCoordinateRadius(listings, query)
          .filter((listing) =>
            listingMatchesAttributeFilters(listing, attributeFilters),
          )
          .slice(0, take)
          .map((listing) => ({
            ...withoutRankingTransactions(listing),
            priorityRanking: this.getListingPriorityBreakdown(
              listing,
              priorityRules,
              placements,
              now,
            ),
          })),
        undefined,
        supplements,
      );
    }

    const hasExplicitSearchFilters =
      Boolean(query.bounds) ||
      Boolean(query.sellerId) ||
      Boolean(query.categorySlug) ||
      Boolean(query.search) ||
      Boolean(query.location) ||
      hasCoordinateRadius ||
      query.minPrice != null ||
      query.maxPrice != null ||
      hasAttributeFilters ||
      query.sort !== undefined;

    const candidateTake = Math.max(take * 5, 50);
    const placements = getBoostPlacementPriority(query);
    const scores = new WeakMap<RankedListingWithIncludes, number>();
    const score = (listing: RankedListingWithIncludes) => {
      const cached = scores.get(listing);
      if (cached !== undefined) return cached;

      const value = this.getListingPriorityScore(
        listing,
        priorityRules,
        placements,
        now,
      );
      scores.set(listing, value);
      return value;
    };
    const compareRank = (
      first: RankedListingWithIncludes,
      second: RankedListingWithIncludes,
    ) => {
      // Recommended is rank-first; explicit customer sorts use rank only for ties.
      if (!query.sort || query.sort === 'recommended') {
        return (
          score(second) - score(first) ||
          compareListingsByQuerySort(first, second, query) ||
          first.id.localeCompare(second.id)
        );
      }

      return (
        compareListingsByQuerySort(first, second, query) ||
        score(second) - score(first) ||
        (query.sort.startsWith('price_')
          ? second.createdAt.getTime() - first.createdAt.getTime()
          : 0) ||
        first.id.localeCompare(second.id)
      );
    };

    if (hasExplicitSearchFilters) {
      // Retain only the best page while scanning. A later batch may contain
      // a higher priority match or another listing tied at the page boundary.
      // Price/date scans can stop after the page and its tie group.
      const batchSize =
        query.sort && query.sort !== 'recommended'
          ? Math.max(32, take + 1)
          : candidates
            ? candidates.size + 1
            : Math.max(150, take * 2);
      const matches: RankedListingWithIncludes[] = [];
      let cursor: string | undefined;
      while (true) {
        const batch: RankedListingWithIncludes[] =
          await this.prisma.listing.findMany({
            relationLoadStrategy: 'join',
            where,
            orderBy: [orderBy, { id: 'asc' }],
            take: batchSize,
            ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
            include: {
              ...(query.includeAnalytics === false &&
              query.includeSellerRatings === false
                ? searchCardInclude
                : rankedListingInclude),
              boosts: {
                where: buildActiveBoostWhere(now).some,
                orderBy: [{ startsAt: 'desc' as const }],
              },
            },
          });
        if (
          candidates &&
          batch.some(
            (row) => candidates.get(row.id) !== row.updatedAt.getTime(),
          )
        ) {
          // A concurrent edit can invalidate the keyword match after the index read.
          return this.findAll(query, false, reportSource, false);
        }
        matches.push(
          ...filterListingsByCoordinateRadius(batch, query).filter((listing) =>
            listingMatchesAttributeFilters(listing, attributeFilters),
          ),
        );
        matches.sort(compareRank).splice(take);
        if (batch.length < batchSize) break;
        const last = batch[batch.length - 1];
        if (
          query.sort &&
          query.sort !== 'recommended' &&
          query.sort !== 'distance' &&
          matches.length === take &&
          compareListingsByQuerySort(matches[take - 1], last, query) < 0
        )
          break;
        cursor = last.id;
      }

      return this.attachSellerRatingSummaries(
        matches.map((listing) => withoutRankingTransactions(listing)),
        undefined,
        supplements,
      );
    }

    const boostedListings: RankedListingWithIncludes[] = [];
    const boostedIds = new Set<string>();

    for (const placement of placements) {
      const placementBoostWhere = buildActiveBoostWhere(now, placement);
      const placementBoostedListings = await this.prisma.listing.findMany({
        where: {
          ...where,
          ...(boostedIds.size ? { id: { notIn: [...boostedIds] } } : {}),
          boosts: placementBoostWhere,
        },
        orderBy,
        take: candidateTake,
        include: {
          ...rankedListingInclude,
          boosts: {
            where: placementBoostWhere.some,
            orderBy: [{ endsAt: 'asc' as const }],
          },
        },
      });

      for (const listing of placementBoostedListings) {
        boostedIds.add(listing.id);
      }

      boostedListings.push(...placementBoostedListings);
    }

    const paidListings = await this.prisma.listing.findMany({
      where: {
        ...where,
        ...(boostedIds.size ? { id: { notIn: [...boostedIds] } } : {}),
        AND: [
          ...publicListingWhere(now).AND,
          {
            OR: [
              { paidPriorityEnabled: true },
              { transactions: buildPaidListingTransactionWhere() },
            ],
          },
        ],
      },
      orderBy,
      take: candidateTake,
      include: rankedListingInclude,
    });
    const rankedIds = new Set([
      ...boostedIds,
      ...paidListings.map((listing) => listing.id),
    ]);
    const categoryListings: RankedListingWithIncludes[] = [];

    for (const categoryId of priorityRules.categories.keys()) {
      const scopedCategoryListings = await this.prisma.listing.findMany({
        where: {
          ...where,
          ...(rankedIds.size ? { id: { notIn: [...rankedIds] } } : {}),
          AND: [
            ...publicListingWhere(now).AND,
            {
              OR: [{ categoryId }, { category: { parentId: categoryId } }],
            },
          ],
        },
        orderBy,
        take: candidateTake,
        include: rankedListingInclude,
      });

      for (const listing of scopedCategoryListings) {
        rankedIds.add(listing.id);
      }

      categoryListings.push(...scopedCategoryListings);
    }

    const manualPriorityListings = await this.prisma.listing.findMany({
      where: {
        ...where,
        ...(rankedIds.size ? { id: { notIn: [...rankedIds] } } : {}),
        AND: [
          ...publicListingWhere(now).AND,
          {
            OR: [
              { adminPriorityPromoted: true },
              { adminPriorityPinned: true },
              { adminPriorityScore: { not: null } },
            ],
          },
          {
            OR: [
              { adminPriorityStartsAt: null },
              { adminPriorityStartsAt: { lte: now } },
            ],
          },
          {
            OR: [
              { adminPriorityExpiresAt: null },
              { adminPriorityExpiresAt: { gt: now } },
            ],
          },
        ],
      },
      orderBy: [
        { adminPriorityPromoted: 'desc' },
        { adminPriorityPinned: 'desc' },
        { adminPriorityScore: 'desc' },
        orderBy,
      ],
      take: candidateTake,
      include: rankedListingInclude,
    });

    for (const listing of manualPriorityListings) {
      rankedIds.add(listing.id);
    }

    const reputationListings = await this.prisma.listing.findMany({
      where: {
        ...where,
        ...(rankedIds.size ? { id: { notIn: [...rankedIds] } } : {}),
      },
      orderBy: [{ seller: { reputationScore: 'desc' } }, orderBy],
      take: candidateTake,
      include: rankedListingInclude,
    });

    for (const listing of reputationListings) {
      rankedIds.add(listing.id);
    }

    const normalListings = await this.prisma.listing.findMany({
      where: {
        ...where,
        id: { notIn: [...rankedIds] },
      },
      orderBy,
      take: candidateTake,
      include: rankedListingInclude,
    });

    const listings = [
      ...boostedListings,
      ...paidListings,
      ...categoryListings,
      ...manualPriorityListings,
      ...reputationListings,
      ...normalListings,
    ]
      .sort(compareRank)
      .filter((listing) =>
        listingMatchesAttributeFilters(listing, attributeFilters),
      )
      .slice(0, take);

    return this.attachSellerRatingSummaries(
      listings.map((listing) => withoutRankingTransactions(listing)),
      undefined,
      supplements,
    );
  }

  async findOne(id: string) {
    await this.expireDueListings();

    const listing = await this.prisma.listing.findUnique({
      where: { id, ...publicListingWhere() },
      include: listingInclude,
    });

    if (
      !listing ||
      listing.status !== ListingStatus.ACTIVE ||
      (listing.expiresAt && listing.expiresAt <= new Date())
    ) {
      throw new NotFoundException('Listing not found');
    }

    return this.attachSellerRatingSummary(listing);
  }

  async appeal(sellerId: string, id: string, note: string, version: string) {
    await this.requireSellerProfilesService().assertApprovedSeller(sellerId);
    const ad = await this.prisma.listing.findFirst({
      where: { id, sellerId, status: 'REJECTED' },
    });
    if (!ad) throw new NotFoundException('Rejected listing not found');
    const policy = await this.getListingQuotaPolicy(sellerId, ad.categoryId);
    return withSellerQuotaLock(this.prisma, sellerId, async (tx) => {
      await this.assertSellerListingCapacity(sellerId, policy, id, tx);
      const mode = await this.resolveListingPaymentMode(
        sellerId,
        ad.listingPaymentMode,
        policy,
        tx,
        id,
      );
      return this.reviews!.appeal(sellerId, id, note, version, tx, mode);
    });
  }

  async recommendations(userId?: string, id?: string) {
    const groups = await this.reviews!.picks(userId, id);
    const items = await this.prisma.listing.findMany({
      where: {
        ...publicListingWhere(),
        category: { isActive: true },
        seller: { deactivatedAt: null },
        id: { in: Object.values(groups).flat() },
      },
      select: {
        id: true,
        title: true,
        price: true,
        currency: true,
        location: true,
        latitude: true,
        longitude: true,
        createdAt: true,
        description: true,
        status: true,
        attributes: true,
        categoryId: true,
        sellerId: true,
        category: { select: { slug: true, name: true, parentId: true } },
        images: {
          orderBy: listingInclude.images.orderBy,
          select: { url: true },
        },
        seller: {
          select: {
            id: true,
            displayName: true,
            createdAt: true,
            avatarUrl: true,
            sellerProfile: {
              select: { status: true, verifiedSellerStatus: true },
            },
          },
        },
        publishedAt: true,
        expiresAt: true,
      },
    });
    const byId = new Map(
      items.map((row) => [row.id, withoutListHeavyAttributes(row)]),
    );
    return Object.fromEntries(
      Object.entries(groups).map(([name, ids]) => [
        name,
        ids.map((key) => byId.get(key)).filter(Boolean),
      ]),
    );
  }

  async recordView(
    id: string,
    dto: RecordListingViewDto = {},
    viewerId?: string,
  ) {
    const now = new Date();
    const listing = await this.prisma.listing.findUnique({
      where: { id, ...publicListingWhere(now) },
      select: {
        id: true,
        status: true,
        boosts: {
          where: {
            status: BoostStatus.ACTIVE,
            transaction: {
              status: TransactionStatus.SUCCEEDED,
              type: TransactionType.BOOST_PURCHASE,
            },
            startsAt: { lte: now },
            endsAt: { gt: now },
          },
          orderBy: [{ startsAt: 'desc' }],
          take: 1,
          select: { id: true },
        },
      },
    });

    if (!listing || listing.status !== ListingStatus.ACTIVE) {
      throw new NotFoundException('Listing not found');
    }

    const listingViewClient = (
      this.prisma as PrismaService & {
        listingView?: { create?: (args: unknown) => Promise<unknown> };
      }
    ).listingView;

    if (!listingViewClient?.create) {
      return { recorded: false };
    }

    try {
      await listingViewClient.create({
        data: {
          listingId: listing.id,
          ...(viewerId ? { viewerId } : {}),
          boostId: listing.boosts[0]?.id,
          source: dto.source?.trim() || undefined,
        },
      });
    } catch (error) {
      if (isMissingAnalyticsStorageError(error)) {
        this.logger.warn(
          'Listing analytics tables are missing. Run Prisma migrations.',
        );
        return { recorded: false };
      }

      throw error;
    }

    return { recorded: true };
  }

  async findOneForUser(user: ActingUser, id: string) {
    const listing = await this.prisma.listing.findUnique({
      where: { id },
      include: listingInclude,
    });

    if (!listing || listing.status === ListingStatus.DELETED) {
      throw new NotFoundException('Listing not found');
    }

    if (
      !hasAdminPermission(user.role, 'LISTINGS_MODERATE') &&
      listing.sellerId !== user.id
    ) {
      throw new ForbiddenException('You can only view your own draft listings');
    }

    return this.attachSellerRatingSummary(listing);
  }

  async update(
    user: ActingUser,
    id: string,
    updateListingDto: UpdateListingDto,
  ) {
    if (
      hasAdminPermission(user.role, 'LISTINGS_MODERATE') &&
      (updateListingDto.status === ListingStatus.ACTIVE ||
        updateListingDto.status === ListingStatus.REJECTED)
    ) {
      if (
        hasModeratedListingChanges(updateListingDto) ||
        updateListingDto.reviewAction
      ) {
        throw new BadRequestException(
          'Save listing content before approving it',
        );
      }
      return this.moderate(user, id, { status: updateListingDto.status });
    }
    const afterCommit: Array<() => Promise<void>> = [];
    // Staff edits consume the listing owner's quota, never the staff member's.
    const owner = hasAdminPermission(user.role, 'LISTINGS_MODERATE')
      ? await this.prisma.listing.findUnique({
          where: { id },
          select: { sellerId: true },
        })
      : null;
    const sellerId = owner?.sellerId ?? user.id;
    const listing = await withSellerQuotaLock(this.prisma, sellerId, (tx) =>
      this.updateWithQuota(
        user,
        id,
        updateListingDto,
        tx,
        afterCommit,
        sellerId,
      ),
    );
    for (const effect of afterCommit) await effect();
    return this.attachSellerRatingSummary(listing);
  }

  private async updateWithQuota(
    user: ActingUser,
    id: string,
    updateListingDto: UpdateListingDto,
    db: Prisma.TransactionClient,
    afterCommit: Array<() => Promise<void>>,
    sellerId: string,
    bulk?: { category: ListingCategory; updatedAt: Date },
  ) {
    const listing = await db.listing.findUnique({
      where: { id },
      include: { images: true },
    });

    if (!listing || listing.status === ListingStatus.DELETED) {
      throw new NotFoundException('Listing not found');
    }

    if (
      listing.sellerId !== sellerId ||
      (bulk && listing.updatedAt.getTime() !== bulk.updatedAt.getTime())
    ) {
      throw new ForbiddenException(
        'The listing changed or is not available to you.',
      );
    }
    const isAdmin =
      listing.sellerId !== user.id &&
      hasAdminPermission(user.role, 'LISTINGS_MODERATE');

    let categoryId = listing.categoryId;
    let lifecycleCategory: ListingCategory | undefined;

    if (updateListingDto.categorySlug) {
      const category =
        bulk?.category ??
        (await this.resolveCategory(updateListingDto.categorySlug));

      categoryId = category.id;
      lifecycleCategory = category;
    }

    const { status, reviewAction } = updateListingDto;
    const changed = hasModeratedListingChanges(updateListingDto);
    const expired =
      listing.status === ListingStatus.EXPIRED ||
      ((listing.status === ListingStatus.ACTIVE ||
        listing.status === ListingStatus.PAUSED) &&
        !!listing.expiresAt &&
        listing.expiresAt <= new Date());
    if (
      listing.status === ListingStatus.REMOVED ||
      listing.status === ListingStatus.SOLD
    ) {
      throw new BadRequestException(
        'Closed listings cannot be edited or resubmitted.',
      );
    }
    if (
      reviewAction &&
      (status ||
        changed ||
        (reviewAction === 'RENEW'
          ? !expired
          : listing.status !== ListingStatus.PAUSED || expired))
    ) {
      throw new BadRequestException(
        'Refresh My listings and choose an available action.',
      );
    }
    if (status && isAdmin)
      throw new BadRequestException('Use moderation to change listing status');
    if (
      changed &&
      status &&
      status !== ListingStatus.ACTIVE &&
      status !== ListingStatus.PENDING
    ) {
      throw new BadRequestException(
        'Submit edits separately from status changes.',
      );
    }
    const shouldResubmitForModeration = changed || !!reviewAction;
    if (
      !shouldResubmitForModeration &&
      status !== ListingStatus.REMOVED &&
      !(
        status === ListingStatus.PAUSED &&
        listing.status === ListingStatus.ACTIVE &&
        !expired
      ) &&
      !(
        status === ListingStatus.SOLD &&
        (listing.status === ListingStatus.ACTIVE ||
          listing.status === ListingStatus.PAUSED ||
          listing.status === ListingStatus.EXPIRED)
      )
    ) {
      throw new BadRequestException('This status change is not available');
    }
    if (shouldResubmitForModeration) {
      if (listing.status === ListingStatus.DRAFT)
        throw new BadRequestException('Publish drafts using the draft form.');
      await this.requireSellerProfilesService().assertApprovedSeller(sellerId);
    }
    const nextStatus = shouldResubmitForModeration
      ? ListingStatus.PENDING
      : status;
    const lifecycleTargetCategory =
      lifecycleCategory ??
      (await db.category.findUnique({
        where: { id: categoryId },
      }));
    if (
      !lifecycleTargetCategory ||
      (shouldResubmitForModeration && !lifecycleTargetCategory.isActive)
    ) {
      throw new BadRequestException(
        'Select an active listing category before submitting.',
      );
    }

    const mergedAttributes = shouldResubmitForModeration
      ? attributesForWrite(
          lifecycleTargetCategory,
          updateListingDto.attributes,
          listing,
        )
      : undefined;
    if (shouldResubmitForModeration) {
      await this.validateListingSubmission(
        lifecycleTargetCategory,
        mergedAttributes,
      );
    }

    let paymentMode: ListingPaymentMode | undefined;
    if (shouldResubmitForModeration) {
      const resubmissionPolicy = await this.getListingQuotaPolicy(
        sellerId,
        categoryId,
      );
      await this.assertSellerListingCapacity(
        sellerId,
        resubmissionPolicy,
        id,
        db,
      );
      paymentMode = await this.resolveListingPaymentMode(
        sellerId,
        undefined,
        resubmissionPolicy,
        db,
        id,
      );
      await cancelListingPaymentRequests(db, id);
    }
    const images =
      bulk && updateListingDto.images?.length
        ? this.buildBulkImportImages(updateListingDto.images)
        : await this.prepareListingImages(
            user.id,
            bulk ? undefined : updateListingDto.images,
            listing.images ?? [],
          );
    validateSpin(mergedAttributes, images ?? listing.images);
    const updatedListing = await db.listing.update({
      where: { id, status: listing.status, updatedAt: listing.updatedAt },
      data: {
        ...(listing.status === ListingStatus.ACTIVE &&
        (updateListingDto.price !== undefined ||
          updateListingDto.currency !== undefined)
          ? {
              alertPrice: {
                upsert: {
                  create: { price: listing.price, currency: listing.currency },
                  update: { price: listing.price, currency: listing.currency },
                },
              },
            }
          : {}),
        ...(listing.status === ListingStatus.APPROVED_UNPAID && nextStatus
          ? {
              transactions: {
                updateMany: {
                  where: {
                    type: TransactionType.LISTING_FEE,
                    status: TransactionStatus.PENDING,
                  },
                  data: { status: TransactionStatus.CANCELLED },
                },
              },
            }
          : {}),
        title: updateListingDto.title,
        description: updateListingDto.description,
        price:
          typeof updateListingDto.price === 'number'
            ? new Prisma.Decimal(updateListingDto.price)
            : undefined,
        currency: updateListingDto.currency,
        location: updateListingDto.location,
        latitude: updateListingDto.latitude,
        longitude: updateListingDto.longitude,
        status: nextStatus,
        listingPaymentMode: paymentMode,
        // Earlier receipts stay in history but cannot fund a new term or category.
        feeCycleStartedAt:
          shouldResubmitForModeration &&
          (expired || categoryId !== listing.categoryId)
            ? new Date()
            : undefined,
        ...(nextStatus
          ? this.getLifecycleDataForStatus(nextStatus, lifecycleTargetCategory)
          : {}),
        attributes: toJsonValue(mergedAttributes),
        categoryId,
        images:
          images === undefined
            ? undefined
            : {
                deleteMany: {},
                create: images.map((image) => this.toListingImageCreate(image)),
              },
      },
      include: listingInclude,
    });

    afterCommit.push(async () => {
      await this.attachPreparedImagesToListing(updatedListing.id, images);
      await this.synchronizeListingSearchProjection(
        updatedListing,
        'update',
        listing.status,
      );
    });

    return updatedListing;
  }

  async findMine(userId: string) {
    await this.expireDueListings();

    const listings = await this.prisma.listing.findMany({
      where: {
        sellerId: userId,
        status: {
          not: ListingStatus.DELETED,
        },
      },
      orderBy: { createdAt: 'desc' },
      include: listingInclude,
    });

    const publishedFingerprints = new Set(
      listings
        .filter((listing) => listing.status !== ListingStatus.DRAFT)
        .map((listing) => getListingFingerprint(listing)),
    );
    const visibleListings = listings.filter(
      (listing) =>
        listing.status !== ListingStatus.DRAFT ||
        !publishedFingerprints.has(getListingFingerprint(listing)),
    );

    const appeals = this.reviews
      ? await this.prisma.listingReviewEvent.findMany({
          where: {
            actorId: userId,
            action: 'APPEAL',
            listingId: { in: visibleListings.map((l) => l.id) },
          },
          select: { appealKey: true },
        })
      : [];
    const appealed = new Set(appeals.map((row) => row.appealKey));
    return this.attachSellerRatingSummaries(
      visibleListings.map((listing) => ({
        ...withoutListHeavyAttributes(listing),
        appealed: appealed.has(appealKey(listing)),
      })),
    );
  }

  async findSaved(userId: string) {
    const savedListingClient = (
      this.prisma as PrismaService & {
        savedListing?: {
          findMany?: (
            args: unknown,
          ) => Promise<Array<{ listing: ListingWithIncludes }>>;
        };
      }
    ).savedListing;

    if (!savedListingClient?.findMany) {
      return [];
    }

    let savedRows: Array<{ listing: ListingWithIncludes }>;

    try {
      savedRows = await savedListingClient.findMany({
        where: {
          userId,
          listing: publicListingWhere(),
        },
        orderBy: { createdAt: 'desc' },
        include: {
          listing: {
            include: listingInclude,
          },
        },
      });
    } catch (error) {
      if (isMissingAnalyticsStorageError(error)) {
        this.logger.warn(
          'Saved listing table is missing. Run Prisma migrations.',
        );
        return [];
      }

      throw error;
    }

    return this.attachSellerRatingSummaries(
      savedRows.map((row) => withoutListHeavyAttributes(row.listing)),
      userId,
    );
  }

  async saveListing(userId: string, listingId: string) {
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId, ...publicListingWhere() },
      include: listingInclude,
    });

    if (!listing || listing.status !== ListingStatus.ACTIVE) {
      throw new NotFoundException('Listing not found');
    }

    if (listing.sellerId === userId) {
      throw new BadRequestException('You cannot save your own listing');
    }

    const savedListingClient = (
      this.prisma as PrismaService & {
        savedListing?: { upsert?: (args: unknown) => Promise<unknown> };
      }
    ).savedListing;

    if (!savedListingClient?.upsert) {
      throw new BadRequestException('Saved listings are not configured');
    }

    try {
      await savedListingClient.upsert({
        where: {
          userId_listingId: {
            userId,
            listingId,
          },
        },
        create: {
          userId,
          listingId,
        },
        update: {},
      });
    } catch (error) {
      if (isMissingAnalyticsStorageError(error)) {
        this.logger.warn(
          'Saved listing table is missing. Run Prisma migrations.',
        );
        return this.attachSellerRatingSummary(listing, userId);
      }

      throw error;
    }

    return this.attachSellerRatingSummary(listing, userId);
  }

  async unsaveListing(userId: string, listingId: string) {
    const savedListingClient = (
      this.prisma as PrismaService & {
        savedListing?: { deleteMany?: (args: unknown) => Promise<unknown> };
      }
    ).savedListing;

    if (!savedListingClient?.deleteMany) {
      return { saved: false };
    }

    try {
      await savedListingClient.deleteMany({
        where: {
          userId,
          listingId,
        },
      });
    } catch (error) {
      if (!isMissingAnalyticsStorageError(error)) {
        throw error;
      }
    }

    return { saved: false };
  }

  async remove(user: ActingUser, id: string) {
    const listing = await this.prisma.listing.findUnique({
      where: { id },
    });

    if (!listing || listing.status === ListingStatus.DELETED) {
      throw new NotFoundException('Listing not found');
    }

    if (
      !hasAdminPermission(user.role, 'LISTINGS_MODERATE') &&
      listing.sellerId !== user.id
    ) {
      throw new ForbiddenException('You can only delete your own listings');
    }

    const deletedListing = await this.prisma.listing.update({
      where: { id, status: listing.status, updatedAt: listing.updatedAt },
      data: {
        transactions: {
          updateMany: {
            where: {
              type: TransactionType.LISTING_FEE,
              status: TransactionStatus.PENDING,
            },
            data: { status: TransactionStatus.CANCELLED },
          },
        },
        status: ListingStatus.DELETED,
        removedAt: new Date(),
      },
      include: listingInclude,
    });

    await this.synchronizeListingSearchProjection(
      deletedListing,
      'remove',
      listing.status,
    );

    return this.attachSellerRatingSummary(deletedListing);
  }

  private async getModerationResult(id: string) {
    const listing = await this.prisma.listing.findUnique({
      where: { id },
      include: listingInclude,
    });
    if (!listing) throw new NotFoundException('Listing not found');
    return {
      ...(await this.attachSellerRatingSummary(listing)),
      feeDecision: await this.getListingFeeDecision(id),
      approvalStatus:
        listing.status === ListingStatus.APPROVED_UNPAID
          ? 'APPROVED_PENDING_PAYMENT'
          : listing.status,
    };
  }

  async moderate(user: { id: string }, id: string, dto: ModerateListingDto) {
    const listing = await this.prisma.listing.findUnique({
      where: { id },
      include: {
        category: true,
      },
    });

    if (!listing) {
      throw new NotFoundException('Listing not found');
    }

    if (dto.expectedStatus && listing.status !== dto.expectedStatus) {
      throw new BadRequestException(
        'Listing status changed. Refresh the moderation queue.',
      );
    }
    const approve = dto.status === ListingStatus.ACTIVE;
    if (approve && listing.category?.isActive === false) {
      throw new BadRequestException(
        'Select an active category before approval.',
      );
    }
    const awaiting = ListingStatus.APPROVED_UNPAID;
    const pending = listing.status === ListingStatus.PENDING;
    const resume = approve && listing.status === ListingStatus.PAUSED;
    if (
      dto.status === listing.status ||
      (approve &&
        (listing.status === awaiting || (pending && listing.approvedAt)))
    ) {
      return this.getModerationResult(id);
    }
    const allowed =
      (approve && (pending || resume)) ||
      (dto.status === ListingStatus.REJECTED &&
        (pending || listing.status === awaiting)) ||
      (dto.status === ListingStatus.PAUSED &&
        listing.status === ListingStatus.ACTIVE) ||
      dto.status === ListingStatus.DELETED ||
      (dto.status === ListingStatus.REMOVED &&
        listing.status !== ListingStatus.DELETED);
    if (
      !allowed ||
      (resume && listing.expiresAt && listing.expiresAt <= new Date())
    ) {
      throw new BadRequestException(
        'This listing cannot make that moderation transition',
      );
    }
    if (approve) {
      await this.requireSellerProfilesService().assertApprovedSeller(
        listing.sellerId,
      );
    }
    const review =
      this.reviews &&
      ((pending && (approve || dto.status === ListingStatus.REJECTED)) ||
        (dto.version && dto.status === ListingStatus.PAUSED))
        ? await this.reviews.inspect(id)
        : null;
    if (review) {
      if (
        review.version !== listing.updatedAt.toISOString() ||
        (dto.version && dto.version !== review.version)
      )
        throw new BadRequestException(
          'Listing changed. Refresh the review queue.',
        );
      if (
        (review.level !== 'Standard' || review.appeal) &&
        (!dto.version || !dto.reason?.trim())
      )
        throw new BadRequestException(
          'Open the risk review queue and record a reason for this decision.',
        );
      if (
        dto.label &&
        (!review.flags.length || (dto.label === 'FALSE_ALERT') !== approve)
      )
        throw new BadRequestException('Check the decision label.');
    }
    const paid =
      approve && listing.listingPaymentMode === ListingPaymentMode.PAID;
    const policy = approve
      ? await this.getListingQuotaPolicy(listing.sellerId, listing.categoryId)
      : null;
    const result = await withSellerQuotaLock(
      this.prisma,
      listing.sellerId,
      async (tx) => {
        if (pending && !listing.approvedAt && paid)
          await refundListingWalletCharges(
            tx,
            id,
            listing.sellerId,
            true,
            listing.feeCycleStartedAt,
          );
        const settled =
          paid &&
          (await tx.transaction.findFirst({
            where: {
              ...settledListingFee,
              ...(listing.feeCycleStartedAt
                ? { createdAt: { gte: listing.feeCycleStartedAt } }
                : {}),
              listingId: id,
              userId: listing.sellerId,
            },
            select: { id: true },
          }));
        const status =
          paid && !settled && policy?.listingFeeAmount.gt(0)
            ? awaiting
            : dto.status;
        if (status === ListingStatus.ACTIVE && policy)
          await this.assertActiveListingCapacity(
            tx,
            listing.sellerId,
            policy,
            id,
          );
        const now = new Date();
        // Compare and set before creating any fee, refund, notification or projection.
        const claim = await tx.listing.updateMany({
          where: { id, status: listing.status, updatedAt: listing.updatedAt },
          data: {
            status,
            ...(paid && !settled && status === ListingStatus.ACTIVE
              ? { listingPaymentMode: ListingPaymentMode.FREE }
              : {}),
            ...(status === awaiting
              ? {
                  approvedAt: now,
                  publishedAt: null,
                  expiresAt: null,
                  rejectedAt: null,
                }
              : resume
                ? {}
                : this.getLifecycleDataForStatus(status, listing.category)),
            reviewedById: user.id,
            reviewedAt: now,
            rejectionReason:
              status === ListingStatus.REJECTED
                ? dto.reason?.trim() || null
                : null,
          },
        });
        if (!claim.count) return null;
        if (review)
          await tx.listingReviewEvent.create({
            data: {
              listingId: id,
              actorId: user.id,
              action: dto.label || (approve ? 'APPROVED' : dto.status),
              note: dto.reason?.trim() || '',
              evidence: {
                score: review.score,
                level: review.level,
                flags: review.flags,
                matches: review.matches.map((m) => ({
                  id: m.id,
                  titlePercent: m.titlePercent,
                  descriptionPercent: m.descriptionPercent,
                  photo: m.kind ?? null,
                })),
                version: review.version,
              },
            },
          });
        let request = null as {
          id: string;
          amount: Prisma.Decimal;
          currency: string;
        } | null;
        if (status === awaiting && policy) {
          await cancelListingPaymentRequests(tx, id);
          request = await tx.transaction.create({
            data: {
              userId: listing.sellerId,
              listingId: id,
              type: TransactionType.LISTING_FEE,
              status: TransactionStatus.PENDING,
              provider: 'wallet',
              amount: policy.listingFeeAmount,
              currency: policy.listingFeeCurrency,
              metadata: {
                billingVersion: listingApprovalBillingVersion,
                approvedById: user.id,
                approvedAt: now.toISOString(),
                reason: 'listing_approved',
              },
            },
          });
        } else if (
          status === ListingStatus.REJECTED ||
          status === ListingStatus.DELETED ||
          status === ListingStatus.REMOVED
        ) {
          await cancelListingPaymentRequests(tx, id);
          if (status === ListingStatus.REJECTED)
            await refundListingWalletCharges(
              tx,
              id,
              listing.sellerId,
              false,
              listing.submittedAt ?? listing.feeCycleStartedAt,
            );
        }
        return { status, request, approvedAt: now };
      },
    );
    if (!result) {
      const current = await this.getModerationResult(id);
      if (
        current.status === dto.status ||
        (approve && current.status === awaiting)
      )
        return current;
      throw new BadRequestException(
        'Listing changed during review. Refresh and review it again.',
      );
    }
    const moderatedListing = { ...listing, status: result.status };
    if (result.request) {
      try {
        const input = {
          transactionId: result.request.id,
          listingId: id,
          userId: listing.sellerId,
          listingTitle: listing.title,
          amount: result.request.amount,
          currency: result.request.currency,
        };
        if (
          this.paymentsService?.providerName &&
          this.paymentsService.providerName !== 'dev'
        ) {
          await this.paymentsService.createListingFeePaymentIntent({
            ...input,
            metadata: {
              billingVersion: listingApprovalBillingVersion,
              approvedById: user.id,
              approvedAt: result.approvedAt.toISOString(),
              reason: 'listing_approved',
            },
          });
        } else {
          await this.notifications?.notifyPaymentRequested({
            ...input,
            type: TransactionType.LISTING_FEE,
          });
        }
      } catch {
        this.logger.warn(
          `Could not prepare listing fee checkout or notification for ${id}`,
        );
      }
    }

    const updatedListing = await this.prisma.listing.findUnique({
      where: { id: moderatedListing.id },
      include: listingInclude,
    });

    if (!updatedListing) {
      throw new NotFoundException('Listing not found');
    }

    try {
      await this.notifications?.notifyListingStatusChanged({
        userId: updatedListing.sellerId,
        actorId: user.id,
        listingId: id,
        listingTitle: updatedListing.title,
        version: updatedListing.updatedAt,
        status: result.status,
        body:
          dto.status === ListingStatus.ACTIVE &&
          result.status === ListingStatus.APPROVED_UNPAID
            ? 'Your listing is approved. Complete payment to publish it.'
            : undefined,
        metadata: {
          approvalStatus:
            result.approvedAt && result.status === ListingStatus.APPROVED_UNPAID
              ? 'APPROVED_PENDING_PAYMENT'
              : result.status,
          deepLink:
            result.status === ListingStatus.ACTIVE
              ? '/listings/' + id
              : result.status === ListingStatus.APPROVED_UNPAID
                ? '/listings/' + id + '/checkout'
                : '/my-listings',
        },
      });
    } catch {
      this.logger.warn(
        `Could not persist listing review notification for ${id}`,
      );
    }
    await this.synchronizeListingSearchProjection(
      updatedListing,
      'moderation',
      listing.status,
    );
    return {
      ...(await this.attachSellerRatingSummary(updatedListing)),
      feeDecision: await this.getListingFeeDecision(id),
      approvalStatus:
        result.approvedAt && result.status === ListingStatus.APPROVED_UNPAID
          ? 'APPROVED_PENDING_PAYMENT'
          : result.status,
    };
  }

  private async assertActiveListingCapacity(
    tx: Prisma.TransactionClient,
    sellerId: string,
    policy: ListingQuotaPolicy,
    ignoreId?: string,
  ) {
    if (policy.activeListingLimit == null) return;
    const active = await tx.listing.count({
      where: {
        sellerId,
        status: ListingStatus.ACTIVE,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        ...(ignoreId ? { id: { not: ignoreId } } : {}),
        ...(policy.activeQuotaCategoryIds
          ? { categoryId: { in: policy.activeQuotaCategoryIds } }
          : {}),
      },
    });
    if (active >= policy.activeListingLimit)
      throw new ForbiddenException(
        'Your seller tier has reached its active listing limit',
      );
  }

  private submissionFeeDecision(listing: {
    id: string;
    status: ListingStatus;
    currency: string;
    approvedAt?: Date | null;
  }) {
    if (listing.approvedAt) return this.getListingFeeDecision(listing.id);
    return Promise.resolve({
      status:
        listing.status === ListingStatus.ACTIVE
          ? 'FREE'
          : listing.status === ListingStatus.REJECTED
            ? 'REJECTED'
            : 'AWAITING_APPROVAL',
      requiresCheckout: false,
      amount: '0.00',
      currency: listing.currency,
      transactionId: null,
      checkoutPath: null,
      availableMethods: [],
    });
  }

  async getListingFeeDecision(id: string) {
    const listing = await this.prisma.listing.findUnique({ where: { id } });
    if (!listing) throw new NotFoundException('Listing not found');
    const payment = await this.prisma.transaction.findFirst({
      where: {
        listingId: id,
        ...(listing.feeCycleStartedAt
          ? { createdAt: { gte: listing.feeCycleStartedAt } }
          : {}),
        type: TransactionType.LISTING_FEE,
        status: {
          in: [TransactionStatus.PENDING, TransactionStatus.SUCCEEDED],
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    const metadata = readSettingObject(payment?.metadata);
    const approvedPayment =
      payment &&
      payment.userId === listing.sellerId &&
      (metadata.billingVersion === listingApprovalBillingVersion ||
        metadata.reason === 'listing_approved' ||
        metadata.verifiedListingPayment === true)
        ? payment
        : null;
    const rejected = listing.status === ListingStatus.REJECTED;
    const canPay =
      (listing.status === ListingStatus.APPROVED_UNPAID ||
        listing.status === ListingStatus.PENDING) &&
      Boolean(listing.approvedAt) &&
      approvedPayment?.status === TransactionStatus.PENDING;
    return {
      status: rejected
        ? 'REJECTED'
        : canPay
          ? 'PAYMENT_REQUIRED'
          : approvedPayment?.status === TransactionStatus.SUCCEEDED
            ? 'PAID'
            : listing.status === ListingStatus.ACTIVE
              ? 'FREE'
              : 'AWAITING_APPROVAL',
      requiresCheckout: Boolean(canPay),
      amount: rejected
        ? '0.00'
        : (approvedPayment?.amount.toFixed(2) ?? '0.00'),
      currency: approvedPayment?.currency ?? listing.currency,
      transactionId: approvedPayment?.id ?? null,
      checkoutPath: canPay ? `/listings/${id}/checkout` : null,
      availableMethods: canPay
        ? [approvedPayment?.providerRef ? 'GATEWAY' : 'WALLET']
        : [],
    };
  }

  async getListingFeeDecisionForActor(user: ActingUser, id: string) {
    const listing = await this.prisma.listing.findUnique({
      where: { id },
      select: { sellerId: true },
    });
    if (!listing || (!isAdminRole(user.role) && listing.sellerId !== user.id))
      throw new NotFoundException('Listing not found');
    return this.getListingFeeDecision(id);
  }

  async payListingFeeFromWallet(user: ActingUser, id: string) {
    await this.requireSellerProfilesService().assertApprovedSeller(user.id);
    const listing = await withSellerQuotaLock(
      this.prisma,
      user.id,
      async (tx) => {
        const item = await tx.listing.findUnique({
          where: { id },
          include: { category: true },
        });
        if (!item || item.sellerId !== user.id)
          throw new NotFoundException('Listing not found');
        const payment = await tx.transaction.findFirst({
          where: {
            listingId: id,
            ...(item.feeCycleStartedAt
              ? { createdAt: { gte: item.feeCycleStartedAt } }
              : {}),
            userId: user.id,
            type: TransactionType.LISTING_FEE,
            status: {
              in: [TransactionStatus.PENDING, TransactionStatus.SUCCEEDED],
            },
          },
          orderBy: { createdAt: 'desc' },
        });
        if (
          item.status === ListingStatus.ACTIVE &&
          payment?.status === TransactionStatus.SUCCEEDED
        )
          return item;
        if (
          (item.status !== ListingStatus.APPROVED_UNPAID &&
            item.status !== ListingStatus.PENDING) ||
          !item.approvedAt ||
          !payment ||
          payment.status !== TransactionStatus.PENDING ||
          payment.providerRef ||
          (readSettingObject(payment.metadata).billingVersion !==
            listingApprovalBillingVersion &&
            !(
              item.status === ListingStatus.APPROVED_UNPAID &&
              readSettingObject(payment.metadata).reason === 'listing_approved'
            ))
        )
          throw new BadRequestException(
            'Only an approved listing with a pending payment request can be paid',
          );
        const policy = await this.getListingQuotaPolicy(
          user.id,
          item.categoryId,
        );
        await this.assertActiveListingCapacity(tx, user.id, policy, id);
        const [wallet] = await tx.walletAccount.updateManyAndReturn({
          where: {
            userId: user.id,
            currency: payment.currency,
            balance: { gte: payment.amount },
          },
          data: { balance: { decrement: payment.amount } },
        });
        if (!wallet)
          throw new BadRequestException(
            'Insufficient wallet balance or wallet currency mismatch',
          );
        await tx.walletLedger.create({
          data: {
            walletId: wallet.id,
            transactionId: payment.id,
            type: 'LISTING_FEE',
            amount: payment.amount.negated(),
            currency: payment.currency,
            balanceAfter: wallet.balance,
            metadata: {
              listingId: id,
              billingVersion: listingApprovalBillingVersion,
            },
          },
        });
        await tx.transaction.update({
          where: {
            id: payment.id,
            status: TransactionStatus.PENDING,
            providerRef: null,
          },
          data: {
            status: TransactionStatus.SUCCEEDED,
            provider: 'wallet',
            providerRef: `wallet-approved:${payment.id}`,
            metadata: {
              ...readSettingObject(payment.metadata),
              paidAt: new Date().toISOString(),
            },
          },
        });
        return tx.listing.update({
          where: { id, status: item.status, updatedAt: item.updatedAt },
          data: {
            status: ListingStatus.ACTIVE,
            ...this.getLifecycleDataForStatus(
              ListingStatus.ACTIVE,
              item.category,
            ),
            approvedAt: item.approvedAt,
          },
        });
      },
    );
    const updated = await this.prisma.listing.findUnique({
      where: { id: listing.id },
      include: listingInclude,
    });
    if (!updated) throw new NotFoundException('Listing not found');
    await this.synchronizeListingSearchProjection(
      updated,
      'approved listing payment',
    );
    const feeDecision = await this.getListingFeeDecision(id);
    if (feeDecision.status === 'PAID' && feeDecision.transactionId) {
      try {
        await this.notifications?.notifyTransactionStatusChanged({
          userId: user.id,
          listingId: id,
          listingTitle: updated.title,
          transactionId: feeDecision.transactionId,
          type: TransactionType.LISTING_FEE,
          status: TransactionStatus.SUCCEEDED,
          amount: feeDecision.amount,
          currency: feeDecision.currency,
          provider: 'wallet',
        });
      } catch {
        this.logger.warn('Could not deliver wallet listing receipt for ' + id);
      }
    }
    return { listing: updated, feeDecision };
  }

  async reconcileLegacyListingCharges(limit = 100, sellerId?: string) {
    const candidates = await this.prisma.listing.findMany({
      where: {
        ...(sellerId ? { sellerId } : {}),
        status: { in: [ListingStatus.PENDING, ListingStatus.REJECTED] },
        approvedAt: null,
        transactions: {
          some: {
            type: TransactionType.LISTING_FEE,
            OR: [
              { status: TransactionStatus.SUCCEEDED, provider: 'wallet' },
              { status: TransactionStatus.PENDING },
            ],
          },
        },
      },
      select: { id: true, sellerId: true },
      take: Math.min(limit, 100),
    });
    const results: Array<{
      listingId: string;
      refunded?: number;
      error?: string;
    }> = [];
    for (const candidate of candidates) {
      try {
        const refunded = await withSellerQuotaLock(
          this.prisma,
          candidate.sellerId,
          async (tx) => {
            const item = await tx.listing.findUnique({
              where: { id: candidate.id },
            });
            if (
              !item ||
              item.approvedAt ||
              ![ListingStatus.PENDING, ListingStatus.REJECTED].includes(
                item.status as 'PENDING' | 'REJECTED',
              )
            )
              return 0;
            const count = await refundListingWalletCharges(
              tx,
              item.id,
              item.sellerId,
              true,
              item.feeCycleStartedAt,
            );
            await cancelListingPaymentRequests(tx, item.id);
            return count;
          },
        );
        results.push({ listingId: candidate.id, refunded });
      } catch {
        results.push({
          listingId: candidate.id,
          error: 'Charge requires manual reconciliation; no changes committed',
        });
      }
    }
    return { processed: results.length, results };
  }

  async updatePriorityOverride(
    id: string,
    dto: UpdateListingPriorityOverrideDto,
  ) {
    if (
      dto.startsAt &&
      dto.expiresAt &&
      dto.startsAt.getTime() >= dto.expiresAt.getTime()
    ) {
      throw new BadRequestException(
        'Priority end time must be after the start time',
      );
    }

    const listing = await this.prisma.listing.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!listing) {
      throw new NotFoundException('Listing not found');
    }

    const updatedListing = await this.prisma.listing.update({
      where: { id },
      data: {
        paidPriorityEnabled: dto.paid ?? false,
        adminPriorityPromoted: dto.promoted ?? false,
        adminPriorityPinned: dto.pinned ?? false,
        adminPriorityScore: dto.score ?? null,
        adminPriorityStartsAt: dto.startsAt ?? null,
        adminPriorityExpiresAt: dto.expiresAt ?? null,
      },
      include: listingInclude,
    });

    await this.synchronizeListingSearchProjection(
      updatedListing,
      'priority override update',
    );

    return this.attachSellerRatingSummary(updatedListing);
  }

  async listPriorityRules() {
    return this.prisma.listingPriorityRule.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: priorityRuleInclude,
    });
  }

  async createPriorityRule(dto: CreatePriorityRuleDto) {
    const scope = await this.resolvePriorityRuleScope(
      dto.target,
      dto.boostPackageId,
      dto.categoryId,
    );
    const existingRule = await this.prisma.listingPriorityRule.findFirst({
      where: { target: dto.target, ...scope },
      select: { id: true },
    });

    if (existingRule) {
      return this.prisma.listingPriorityRule.update({
        where: { id: existingRule.id },
        data: {
          name: dto.name,
          weight: dto.weight,
          isActive: dto.isActive ?? true,
          sortOrder: dto.sortOrder ?? 0,
        },
        include: priorityRuleInclude,
      });
    }

    return this.prisma.listingPriorityRule.create({
      data: {
        name: dto.name,
        target: dto.target,
        ...scope,
        weight: dto.weight,
        isActive: dto.isActive ?? true,
        sortOrder: dto.sortOrder ?? 0,
      },
      include: priorityRuleInclude,
    });
  }

  async updatePriorityRule(id: string, dto: UpdatePriorityRuleDto) {
    const rule = await this.prisma.listingPriorityRule.findUnique({
      where: { id },
    });

    if (!rule) {
      throw new NotFoundException('Priority rule not found');
    }

    const target = dto.target ?? rule.target;
    const scope = await this.resolvePriorityRuleScope(
      target,
      dto.boostPackageId ??
        (target === ListingPriorityRuleTarget.BOOST_PACKAGE
          ? (rule.boostPackageId ?? undefined)
          : undefined),
      dto.categoryId ??
        (target === ListingPriorityRuleTarget.CATEGORY_PRIORITY
          ? (rule.categoryId ?? undefined)
          : undefined),
    );
    const duplicateRule = await this.prisma.listingPriorityRule.findFirst({
      where: {
        target,
        ...scope,
        id: { not: id },
      },
      select: { id: true },
    });

    if (duplicateRule) {
      throw new BadRequestException(
        'A priority rule already exists for that target and scope',
      );
    }

    return this.prisma.listingPriorityRule.update({
      where: { id },
      data: {
        ...dto,
        target,
        ...scope,
      },
      include: priorityRuleInclude,
    });
  }

  async deletePriorityRule(id: string) {
    const rule = await this.prisma.listingPriorityRule.findUnique({
      where: { id },
    });

    if (!rule) {
      throw new NotFoundException('Priority rule not found');
    }

    return this.prisma.listingPriorityRule.update({
      where: { id },
      data: { isActive: false },
      include: priorityRuleInclude,
    });
  }

  private async resolveListingPaymentMode(
    sellerId: string,
    requestedMode: ListingPaymentMode | undefined,
    policy: ListingQuotaPolicy,
    db: Prisma.TransactionClient = this.prisma,
    ignoreListingId?: string,
  ) {
    if (policy.listingFeeAmount.isZero()) {
      return ListingPaymentMode.FREE;
    }
    if (requestedMode === ListingPaymentMode.PAID) {
      return ListingPaymentMode.PAID;
    }

    const usedFreeListings = await this.countUsedFreeListings(
      sellerId,
      policy.freeQuotaCategoryIds,
      db,
      ignoreListingId,
    );

    return usedFreeListings < policy.freeListingAllowance
      ? ListingPaymentMode.FREE
      : ListingPaymentMode.PAID;
  }

  private async countUsedFreeListings(
    sellerId: string,
    categoryIds?: string[],
    db: Prisma.TransactionClient = this.prisma,
    ignoreListingId?: string,
  ) {
    return db.listing.count({
      where: {
        sellerId,
        ...(ignoreListingId ? { id: { not: ignoreListingId } } : {}),
        listingPaymentMode: ListingPaymentMode.FREE,
        ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
        OR: [
          { submittedAt: { gte: getCurrentMonthStart() } },
          { submittedAt: null, createdAt: { gte: getCurrentMonthStart() } },
        ],
        status: {
          notIn: [
            ListingStatus.DRAFT,
            ListingStatus.DELETED,
            ListingStatus.REMOVED,
            ListingStatus.REJECTED,
          ],
        },
      },
    });
  }

  private async getListingQuotaPolicy(
    sellerId?: string,
    categoryId?: string,
  ): Promise<ListingQuotaPolicy> {
    if (sellerId && this.sellerProfilesService) {
      const sellerPolicy =
        await this.sellerProfilesService.getSellerListingPolicy(
          sellerId,
          categoryId,
        );

      return {
        freeListingAllowance: sellerPolicy.monthlyFreeListingLimit,
        listingFeeAmount: new Prisma.Decimal(sellerPolicy.paidListingFee),
        listingFeeCurrency: sellerPolicy.currency,
        activeListingLimit: sellerPolicy.activeListingLimit,
        pendingListingLimit: sellerPolicy.pendingListingLimit,
        freeQuotaCategoryIds: sellerPolicy.freeQuotaCategoryIds,
        activeQuotaCategoryIds: sellerPolicy.activeQuotaCategoryIds,
        pendingQuotaCategoryIds: sellerPolicy.pendingQuotaCategoryIds,
        tierName: sellerPolicy.tierName,
        ruleSources: sellerPolicy.ruleSources,
      };
    }

    const envAllowance = readPositiveInteger(
      process.env.FREE_LISTING_ALLOWANCE,
      defaultFreeListingAllowance,
    );
    const envFeeAmount = readPositiveDecimal(
      process.env.LISTING_FEE_AMOUNT,
      defaultListingFeeAmount,
    );
    const envFeeCurrency = readCurrency(
      process.env.LISTING_FEE_CURRENCY,
      defaultListingFeeCurrency,
    );

    try {
      const setting = await this.prisma.marketplaceSetting.findUnique({
        where: { key: listingQuotaSettingKey },
      });
      const value = readSettingObject(setting?.value);

      return {
        freeListingAllowance: readPositiveInteger(
          value.freeListingAllowance,
          envAllowance,
        ),
        listingFeeAmount:
          value.listingFeeAmount == null
            ? envFeeAmount
            : readPositiveDecimal(value.listingFeeAmount, Number(envFeeAmount)),
        listingFeeCurrency: readCurrency(
          value.listingFeeCurrency,
          envFeeCurrency,
        ),
        activeListingLimit: null,
        pendingListingLimit: null,
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2021'
      ) {
        this.logger.warn(
          'Marketplace settings table is missing. Run Prisma migrations.',
        );

        return {
          freeListingAllowance: envAllowance,
          listingFeeAmount: envFeeAmount,
          listingFeeCurrency: envFeeCurrency,
          activeListingLimit: null,
          pendingListingLimit: null,
        };
      }

      throw error;
    }
  }

  private async seedMarketplaceSettings() {
    try {
      await this.prisma.marketplaceSetting.upsert({
        where: { key: listingQuotaSettingKey },
        update: {},
        create: {
          key: listingQuotaSettingKey,
          value: {
            freeListingAllowance: readPositiveInteger(
              process.env.FREE_LISTING_ALLOWANCE,
              defaultFreeListingAllowance,
            ),
            listingFeeAmount: Number(
              readPositiveDecimal(
                process.env.LISTING_FEE_AMOUNT,
                defaultListingFeeAmount,
              ),
            ),
            listingFeeCurrency: readCurrency(
              process.env.LISTING_FEE_CURRENCY,
              defaultListingFeeCurrency,
            ),
          },
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2021'
      ) {
        this.logger.warn(
          'Marketplace settings table is missing. Run Prisma migrations.',
        );
        return;
      }

      throw error;
    }
  }

  private requirePaymentsService() {
    if (!this.paymentsService) {
      throw new BadRequestException('Listing payments are not configured');
    }

    return this.paymentsService;
  }

  private requireSellerProfilesService() {
    if (!this.sellerProfilesService) {
      throw new BadRequestException('Seller profiles are not configured');
    }

    return this.sellerProfilesService;
  }

  private async assertSellerListingCapacity(
    sellerId: string,
    policy: ListingQuotaPolicy & {
      activeListingLimit?: number | null;
      pendingListingLimit?: number | null;
    },
    ignoreListingId?: string,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const [activeCount, pendingCount] = await Promise.all([
      db.listing.count({
        where: {
          sellerId,
          status: ListingStatus.ACTIVE,
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
          ...(policy.activeQuotaCategoryIds
            ? { categoryId: { in: policy.activeQuotaCategoryIds } }
            : {}),
          ...(ignoreListingId ? { id: { not: ignoreListingId } } : {}),
        },
      }),
      db.listing.count({
        where: {
          sellerId,
          status: {
            in: [ListingStatus.PENDING, ListingStatus.APPROVED_UNPAID],
          },
          ...(policy.pendingQuotaCategoryIds
            ? { categoryId: { in: policy.pendingQuotaCategoryIds } }
            : {}),
          ...(ignoreListingId ? { id: { not: ignoreListingId } } : {}),
        },
      }),
    ]);

    if (
      typeof policy.activeListingLimit === 'number' &&
      activeCount >= policy.activeListingLimit
    ) {
      throw new ForbiddenException(
        'Your seller tier has reached its active listing limit',
      );
    }

    if (
      typeof policy.pendingListingLimit === 'number' &&
      pendingCount >= policy.pendingListingLimit
    ) {
      throw new ForbiddenException(
        'Your seller tier has reached its pending listing limit',
      );
    }
  }

  private async attachSellerRatingSummary<T extends ListingWithSeller>(
    listing: T,
    viewerId?: string,
    options?: ListingSupplementalOptions,
  ) {
    const [listingWithSummary] = await this.attachSellerRatingSummaries(
      [listing],
      viewerId,
      options,
    );

    return listingWithSummary;
  }

  private async attachSellerRatingSummaries<T extends ListingWithSeller>(
    listings: T[],
    viewerId?: string,
    options?: ListingSupplementalOptions,
  ) {
    if (!listings.length) {
      return listings;
    }

    const includeAnalytics = options?.includeAnalytics !== false;

    const [summaries, engagementStats] = await Promise.all([
      options?.includeSellerRatings === false
        ? Promise.resolve(new Map<string, SellerRatingSummary>())
        : this.getSellerRatingSummaryMap(
            listings.map((listing) => listing.sellerId),
          ),
      includeAnalytics
        ? this.getListingEngagementStatsMap(listings, viewerId)
        : Promise.resolve(new Map<string, ListingEngagementStats>()),
    ]);

    return listings.map((listing) => {
      const summary = summaries.get(listing.sellerId) ?? {
        averageRating: null,
        ratingCount: 0,
        reviewCount: 0,
      };
      const analytics =
        engagementStats.get(listing.id) ??
        this.getEmptyListingEngagementStats(false);

      return {
        ...listing,
        analytics,
        seller: listing.seller
          ? {
              ...listing.seller,
              ...(options?.includeSellerRatings !== false ? summary : {}),
              sellerProfile: listing.seller.sellerProfile
                ? {
                    ...listing.seller.sellerProfile,
                    badgeAssignments:
                      listing.seller.sellerProfile.status === 'APPROVED'
                        ? listing.seller.sellerProfile.badgeAssignments.filter(
                            (assignment) =>
                              assignment.badgeType.isActive &&
                              !assignment.badgeType.isHidden &&
                              (!assignment.expiresAt ||
                                assignment.expiresAt > new Date()),
                          )
                        : [],
                  }
                : listing.seller.sellerProfile,
            }
          : listing.seller,
      };
    });
  }

  private getEmptyListingEngagementStats(
    savedByViewer: boolean,
  ): ListingEngagementStats {
    return {
      viewCount: 0,
      saveCount: 0,
      inquiryCount: 0,
      messageCount: 0,
      buyerMessageCount: 0,
      conversionRate: 0,
      boostedViewCount: 0,
      boostCount: 0,
      activeBoostCount: 0,
      boostedInquiryCount: 0,
      boostConversionRate: 0,
      savedByViewer,
    };
  }

  private async getListingEngagementStatsMap<T extends ListingWithSeller>(
    listings: T[],
    viewerId?: string,
  ) {
    const listingIds = [...new Set(listings.map((listing) => listing.id))];
    const stats = new Map<string, ListingEngagementStats>();
    const sellerByListing = new Map(
      listings.map((listing) => [listing.id, listing.sellerId]),
    );

    for (const listingId of listingIds) {
      stats.set(listingId, this.getEmptyListingEngagementStats(false));
    }

    if (!listingIds.length) {
      return stats;
    }

    const prismaWithAnalytics = this.prisma as PrismaService & {
      listingView?: {
        groupBy?: (
          args: unknown,
        ) => Promise<Array<{ listingId: string; _count: { _all: number } }>>;
      };
      savedListing?: {
        groupBy?: (
          args: unknown,
        ) => Promise<Array<{ listingId: string; _count: { _all: number } }>>;
        findMany?: (args: unknown) => Promise<Array<{ listingId: string }>>;
      };
      conversation?: {
        findMany?: (args: unknown) => Promise<
          Array<{
            listingId: string | null;
            createdAt: Date;
            messages: Array<{ senderId: string }>;
          }>
        >;
      };
      boost?: {
        findMany?: (args: unknown) => Promise<
          Array<{
            id: string;
            listingId: string;
            status: BoostStatus;
            startsAt: Date;
            endsAt: Date;
          }>
        >;
      };
    };

    let viewRows: Array<{ listingId: string; _count: { _all: number } }>;
    let boostedViewRows: Array<{
      listingId: string;
      _count: { _all: number };
    }>;
    let saveRows: Array<{ listingId: string; _count: { _all: number } }>;
    let viewerSavedRows: Array<{ listingId: string }>;
    let conversations: Array<{
      listingId: string | null;
      createdAt: Date;
      messages: Array<{ senderId: string }>;
    }>;
    let boosts: Array<{
      id: string;
      listingId: string;
      status: BoostStatus;
      startsAt: Date;
      endsAt: Date;
    }>;

    try {
      [
        viewRows,
        boostedViewRows,
        saveRows,
        viewerSavedRows,
        conversations,
        boosts,
      ] = await Promise.all([
        prismaWithAnalytics.listingView?.groupBy
          ? prismaWithAnalytics.listingView.groupBy({
              by: ['listingId'],
              where: { listingId: { in: listingIds } },
              _count: { _all: true },
            })
          : Promise.resolve([]),
        prismaWithAnalytics.listingView?.groupBy
          ? prismaWithAnalytics.listingView.groupBy({
              by: ['listingId'],
              where: {
                listingId: { in: listingIds },
                boostId: { not: null },
              },
              _count: { _all: true },
            })
          : Promise.resolve([]),
        prismaWithAnalytics.savedListing?.groupBy
          ? prismaWithAnalytics.savedListing.groupBy({
              by: ['listingId'],
              where: { listingId: { in: listingIds } },
              _count: { _all: true },
            })
          : Promise.resolve([]),
        viewerId && prismaWithAnalytics.savedListing?.findMany
          ? prismaWithAnalytics.savedListing.findMany({
              where: {
                userId: viewerId,
                listingId: { in: listingIds },
              },
              select: { listingId: true },
            })
          : Promise.resolve([]),
        prismaWithAnalytics.conversation?.findMany
          ? prismaWithAnalytics.conversation.findMany({
              where: { listingId: { in: listingIds } },
              select: {
                listingId: true,
                createdAt: true,
                messages: {
                  where: { deletedAt: null },
                  select: { senderId: true },
                },
              },
            })
          : Promise.resolve([]),
        prismaWithAnalytics.boost?.findMany
          ? prismaWithAnalytics.boost.findMany({
              where: { listingId: { in: listingIds } },
              select: {
                id: true,
                listingId: true,
                status: true,
                startsAt: true,
                endsAt: true,
              },
            })
          : Promise.resolve([]),
      ]);
    } catch (error) {
      if (isMissingAnalyticsStorageError(error)) {
        this.logger.warn(
          'Listing analytics tables are missing. Returning zero analytics.',
        );
        return stats;
      }

      throw error;
    }

    for (const row of viewRows) {
      const listingStats = stats.get(row.listingId);
      if (listingStats) {
        listingStats.viewCount = row._count._all;
      }
    }

    for (const row of boostedViewRows) {
      const listingStats = stats.get(row.listingId);
      if (listingStats) {
        listingStats.boostedViewCount = row._count._all;
      }
    }

    for (const row of saveRows) {
      const listingStats = stats.get(row.listingId);
      if (listingStats) {
        listingStats.saveCount = row._count._all;
      }
    }

    for (const row of viewerSavedRows) {
      const listingStats = stats.get(row.listingId);
      if (listingStats) {
        listingStats.savedByViewer = true;
      }
    }

    const boostsByListing = new Map<string, typeof boosts>();

    for (const boost of boosts) {
      const listingBoosts = boostsByListing.get(boost.listingId) ?? [];
      listingBoosts.push(boost);
      boostsByListing.set(boost.listingId, listingBoosts);

      const listingStats = stats.get(boost.listingId);
      if (listingStats) {
        listingStats.boostCount += 1;
        if (boost.status === BoostStatus.ACTIVE) {
          listingStats.activeBoostCount += 1;
        }
      }
    }

    for (const conversation of conversations) {
      if (!conversation.listingId) {
        continue;
      }

      const listingStats = stats.get(conversation.listingId);
      if (!listingStats) {
        continue;
      }

      const sellerId = sellerByListing.get(conversation.listingId);
      const listingBoosts = boostsByListing.get(conversation.listingId) ?? [];
      const startedDuringBoost = listingBoosts.some(
        (boost) =>
          boost.startsAt <= conversation.createdAt &&
          boost.endsAt >= conversation.createdAt,
      );

      listingStats.inquiryCount += 1;
      listingStats.messageCount += conversation.messages.length;
      listingStats.buyerMessageCount += conversation.messages.filter(
        (message) => message.senderId !== sellerId,
      ).length;

      if (startedDuringBoost) {
        listingStats.boostedInquiryCount += 1;
      }
    }

    for (const listingStats of stats.values()) {
      listingStats.conversionRate = this.toPercent(
        listingStats.inquiryCount,
        listingStats.viewCount,
      );
      listingStats.boostConversionRate = this.toPercent(
        listingStats.boostedInquiryCount,
        listingStats.boostedViewCount,
      );
    }

    return stats;
  }

  private toPercent(numerator: number, denominator: number) {
    if (!denominator) {
      return 0;
    }

    return Number(((numerator / denominator) * 100).toFixed(1));
  }

  private async getSellerRatingSummaryMap(sellerIds: string[]) {
    const uniqueSellerIds = [...new Set(sellerIds)].filter(Boolean);
    const summaries = new Map<string, SellerRatingSummary>();

    if (!uniqueSellerIds.length || !this.prisma.sellerRating?.groupBy) {
      return summaries;
    }

    const aggregateRows = await this.prisma.sellerRating.groupBy({
      by: ['sellerId'],
      where: {
        sellerId: { in: uniqueSellerIds },
        reviewStatus: SellerReviewStatus.APPROVED,
      },
      _avg: { stars: true },
      _count: { _all: true, review: true },
    });
    for (const row of aggregateRows) {
      summaries.set(row.sellerId, {
        averageRating: this.roundRating(row._avg.stars),
        ratingCount: row._count._all,
        reviewCount: row._count.review,
      });
    }

    return summaries;
  }

  private roundRating(average: number | null) {
    return average == null ? null : Number(average.toFixed(1));
  }

  private async prepareListingImages(
    userId: string,
    images: ListingImageInputDto[] | undefined,
    existingImages: ExistingListingImage[] = [],
  ) {
    if (images === undefined) {
      return undefined;
    }

    if (images.length > MAX_LISTING_IMAGES) {
      throw new BadRequestException(
        `A listing can have up to ${MAX_LISTING_IMAGES} images`,
      );
    }

    if (!images.length) {
      return [];
    }

    const assetIds = images.flatMap((image) =>
      image.assetId ? [image.assetId] : [],
    );
    if (new Set(assetIds).size !== assetIds.length) {
      throw new BadRequestException('Each uploaded photo can only appear once');
    }

    const primaryIndex = Math.max(
      images.findIndex((image) => image.isPrimary),
      0,
    );

    return Promise.all(
      images.map(async (image, index) => {
        const resolvedImage = await this.resolveListingImage(
          userId,
          image,
          existingImages,
        );

        return {
          ...resolvedImage,
          altText: image.altText?.trim() || undefined,
          sortOrder: index,
          isPrimary: index === primaryIndex,
        } satisfies PreparedListingImage;
      }),
    );
  }

  private async resolveListingImage(
    userId: string,
    image: ListingImageInputDto,
    existingImages: ExistingListingImage[],
  ) {
    if (image.assetId) {
      const asset = await this.requireMediaService().getOwnedListingImageAsset(
        userId,
        image.assetId,
      );

      return { url: asset.url, mediaAssetId: asset.id };
    }

    const url = image.url?.trim();

    if (!url) {
      throw new BadRequestException('Listing image is missing an upload');
    }

    if (url.startsWith('data:image/')) {
      const asset =
        await this.requireMediaService().createListingImageAssetFromDataUrl(
          userId,
          url,
        );

      return { url: asset.url, mediaAssetId: asset.id };
    }

    const existingImage = existingImages.find((item) => item.url === url);

    if (existingImage) {
      return {
        url: existingImage.url,
        mediaAssetId: existingImage.mediaAssetId ?? undefined,
      };
    }

    throw new BadRequestException(
      'Upload listing images before attaching them',
    );
  }

  private toListingImageCreate(image: PreparedListingImage) {
    return {
      url: image.url,
      altText: image.altText,
      sortOrder: image.sortOrder,
      isPrimary: image.isPrimary,
      mediaAsset: image.mediaAssetId
        ? { connect: { id: image.mediaAssetId } }
        : undefined,
    };
  }

  private async attachPreparedImagesToListing(
    listingId: string,
    images: PreparedListingImage[] | undefined,
  ) {
    if (images === undefined) {
      return;
    }

    const assetIds =
      images?.flatMap((image) =>
        image.mediaAssetId ? [image.mediaAssetId] : [],
      ) ?? [];

    await this.mediaService?.attachImagesToListing(listingId, assetIds);
  }

  private requireMediaService() {
    if (!this.mediaService) {
      throw new BadRequestException('Image uploads are not configured');
    }

    return this.mediaService;
  }

  private async seedDefaultPriorityRules() {
    if (!this.prisma.listingPriorityRule) {
      return;
    }

    try {
      for (const rule of defaultPriorityRules) {
        const existingRule = await this.prisma.listingPriorityRule.findFirst({
          where: {
            target: rule.target,
            boostPackageId: null,
            categoryId: null,
          },
        });

        if (!existingRule) {
          await this.prisma.listingPriorityRule.create({ data: rule });
        }
      }
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2021'
      ) {
        this.logger.warn(
          'Listing priority rules table is missing. Run Prisma migrations.',
        );
        return;
      }

      throw error;
    }
  }

  private async getActivePriorityRuleWeights(): Promise<PriorityRuleWeights> {
    if (!this.prisma.listingPriorityRule) {
      return {
        general: new Map(
          defaultPriorityRules.map((rule) => [rule.target, rule.weight]),
        ),
        boostPackages: new Map<string, number>(),
        categories: new Map<string, number>(),
      };
    }

    try {
      const rules = await this.prisma.listingPriorityRule.findMany({
        where: { isActive: true },
        orderBy: [{ sortOrder: 'asc' }],
      });

      return {
        general: new Map(
          rules
            .filter(
              (rule) =>
                rule.target !== ListingPriorityRuleTarget.BOOST_PACKAGE &&
                rule.target !== ListingPriorityRuleTarget.CATEGORY_PRIORITY,
            )
            .map((rule) => [rule.target, rule.weight]),
        ),
        boostPackages: new Map(
          rules.flatMap((rule) =>
            rule.target === ListingPriorityRuleTarget.BOOST_PACKAGE &&
            rule.boostPackageId
              ? ([[rule.boostPackageId, rule.weight]] as const)
              : [],
          ),
        ),
        categories: new Map(
          rules.flatMap((rule) =>
            rule.target === ListingPriorityRuleTarget.CATEGORY_PRIORITY &&
            rule.categoryId
              ? ([[rule.categoryId, rule.weight]] as const)
              : [],
          ),
        ),
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2021'
      ) {
        return {
          general: new Map(
            defaultPriorityRules.map((rule) => [rule.target, rule.weight]),
          ),
          boostPackages: new Map<string, number>(),
          categories: new Map<string, number>(),
        };
      }

      throw error;
    }
  }

  private getListingPriorityScore(
    listing: RankedListingWithIncludes,
    rules: PriorityRuleWeights,
    placements: BoostPlacement[],
    now: Date,
  ) {
    return this.getListingPriorityBreakdown(listing, rules, placements, now)
      .score;
  }

  private getListingPriorityBreakdown(
    listing: RankedListingWithIncludes,
    rules: PriorityRuleWeights,
    placements: BoostPlacement[],
    now: Date,
  ): ListingPriorityBreakdown {
    const adminOverrideScore = getAdminPriorityOverrideScore(
      listing,
      now,
      rules,
    );

    if (adminOverrideScore !== undefined) {
      const factor = listing.adminPriorityPinned
        ? {
            key: 'admin_pin',
            label: 'Pinned admin override',
            score: adminOverrideScore,
            detail: 'Absolute priority override',
          }
        : listing.adminPriorityScore != null
          ? {
              key: 'admin_score',
              label: 'Admin custom score',
              score: adminOverrideScore,
            }
          : {
              key: 'manual_admin_priority',
              label: 'Manual admin priority',
              score: adminOverrideScore,
            };

      return {
        score: adminOverrideScore,
        factors: [factor],
        overrideApplied: true,
      };
    }

    const factors: PriorityScoreFactor[] = [];
    const packageWeights = listing.boosts.flatMap((boost) => {
      if (!boost.packageId) {
        return [];
      }

      const weight = rules.boostPackages.get(boost.packageId);
      return weight === undefined ? [] : [weight];
    });
    const activeBoostWeight = listing.boosts.length
      ? (rules.general.get(ListingPriorityRuleTarget.BOOSTED_LISTING) ?? 0)
      : 0;
    if (activeBoostWeight) {
      factors.push({
        key: 'boosted_listing',
        label: 'Boosted listing',
        score: activeBoostWeight,
      });
    }
    const packageWeight = packageWeights.length
      ? Math.max(...packageWeights)
      : 0;
    if (packageWeight) {
      factors.push({
        key: 'boost_package',
        label: 'Boost package rule',
        score: packageWeight,
      });
    }
    const sellerTarget = getSellerPriorityTarget(listing);
    const sellerWeight = sellerTarget
      ? (rules.general.get(sellerTarget) ?? 0)
      : 0;
    if (sellerTarget && sellerWeight) {
      factors.push({
        key: 'seller_tier',
        label: getSellerPriorityLabel(sellerTarget),
        score: sellerWeight,
      });
    }
    const paidListingWeight =
      listing.paidPriorityEnabled || listing.transactions.length
        ? (rules.general.get(ListingPriorityRuleTarget.PAID_LISTING) ?? 0)
        : 0;
    if (paidListingWeight) {
      factors.push({
        key: 'paid_listing',
        label: 'Paid listing',
        score: paidListingWeight,
      });
    }
    const categoryWeight = Math.max(
      0,
      ...getListingCategoryScope(listing).map(
        (categoryId) => rules.categories.get(categoryId) ?? 0,
      ),
    );
    if (categoryWeight) {
      factors.push({
        key: 'category',
        label: 'Category rule',
        score: categoryWeight,
        detail: listing.category?.name,
      });
    }
    const reputationScore = getSellerReputationScore(listing);
    const sellerRatingMultiplier =
      rules.general.get(ListingPriorityRuleTarget.SELLER_RATING) ?? 1;
    const sellerRatingScore = reputationScore * sellerRatingMultiplier;
    if (sellerRatingScore) {
      factors.push({
        key: 'seller_rating',
        label: 'Seller rating',
        score: sellerRatingScore,
        detail: `${reputationScore} x ${sellerRatingMultiplier}`,
      });
    }
    const placementBonus = getPlacementBonus(listing, placements);
    if (placementBonus) {
      factors.push({
        key: 'boost_placement',
        label: 'Boost placement',
        score: placementBonus,
      });
    }

    const score =
      activeBoostWeight +
      packageWeight +
      paidListingWeight +
      sellerWeight +
      categoryWeight +
      sellerRatingScore +
      placementBonus;

    return {
      score,
      factors:
        factors.length > 0
          ? factors
          : [{ key: 'none', label: 'No active priority factors', score: 0 }],
      overrideApplied: false,
    };
  }

  private async resolvePriorityRuleScope(
    target: ListingPriorityRuleTarget,
    boostPackageId: string | undefined,
    categoryId: string | undefined,
  ) {
    const normalizedPackageId = boostPackageId?.trim() || null;
    const normalizedCategoryId = categoryId?.trim() || null;

    if (target === ListingPriorityRuleTarget.BOOST_PACKAGE) {
      if (normalizedCategoryId) {
        throw new BadRequestException(
          'Boost package rules cannot select a category',
        );
      }

      if (!normalizedPackageId) {
        throw new BadRequestException(
          'Boost package rules must select a boost package',
        );
      }

      const boostPackage = await this.prisma.boostPackage.findUnique({
        where: { id: normalizedPackageId },
        select: { id: true },
      });

      if (!boostPackage) {
        throw new NotFoundException('Boost package not found');
      }

      return { boostPackageId: normalizedPackageId, categoryId: null };
    }

    if (target === ListingPriorityRuleTarget.CATEGORY_PRIORITY) {
      if (normalizedPackageId) {
        throw new BadRequestException(
          'Category priority rules cannot select a boost package',
        );
      }

      if (!normalizedCategoryId) {
        throw new BadRequestException(
          'Category priority rules must select a category',
        );
      }

      const category = await this.prisma.category.findUnique({
        where: { id: normalizedCategoryId },
        select: { id: true },
      });

      if (!category) {
        throw new NotFoundException('Category not found');
      }

      return { boostPackageId: null, categoryId: normalizedCategoryId };
    }

    if (normalizedPackageId || normalizedCategoryId) {
      throw new BadRequestException(
        'Only scoped priority rules may select a package or category',
      );
    }

    return { boostPackageId: null, categoryId: null };
  }
}
