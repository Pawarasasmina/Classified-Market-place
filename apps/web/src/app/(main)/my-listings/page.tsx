import {T} from "@/components/marketplace/language";
import {Quality} from "@/components/marketplace/quality";
import {attributeError} from "@/lib/listing-attributes";
import {fetchCategories} from "@/lib/marketplace-api";
import { Appeal } from "@/components/marketplace/insight-forms";
import { BoostPicker } from "@/components/marketplace/boost-picker";
import Link from "next/link";
import { ListingImage } from "@/components/marketplace/listing-image";
import { arePaidSellerActionsEnabled } from "@/lib/seller-pilot";
import { SellerDashboardEvents } from "@/components/marketplace/seller-dashboard-events";
import { SellerReadonlySnapshot } from "@/components/marketplace/seller-readonly-snapshot";
import {
  deleteListingAction,
  updateListingStatusAction,
  walletTopUpAction,
} from "@/app/(main)/actions";
import { SellerOnboardingPanel, SellerRequestedDocuments } from "@/components/marketplace/seller-onboarding-panel";
import { SellerRatingSummary } from "@/components/marketplace/seller-rating-summary";
import { requireSessionContext } from "@/lib/auth-dal";
import {
  fetchBoostPackages,
  fetchBoostHistory,
  fetchMyListingQuota,
  fetchMyListings,
  fetchMySellerProfile,
  fetchMyTransactions,
  fetchMyWallet,
  fetchReceivedSellerRatings,
  fetchSellerRatingSummary,
} from "@/lib/marketplace-api";
import type {
  ApiSellerRating,
  ApiSellerBadgeAssignment,
  ApiSellerProfileEnvelope,
  ApiSellerPriorityTier,
  MarketplaceListing,
  MarketplaceTransaction,
  SessionUser,
} from "@/lib/marketplace";
import { humanizeBoostPlacement } from "@/lib/marketplace";

const walletActivityPreviewLimit = 3;
// Purchases require an explicit opt-in after the free pilot.
const paidActionsEnabled = arePaidSellerActionsEnabled();

function getCurrentBadges(badges: ApiSellerBadgeAssignment[]) {
  const now = Date.now();
  return badges.filter((assignment) => assignment.badgeType.isActive && !assignment.badgeType.isHidden && (!assignment.expiresAt || new Date(assignment.expiresAt).getTime() > now));
}

function formatPackagePrice(price: string | number, currency: string) {
  const amount = Number(price);

  return `${currency} ${Number.isNaN(amount) ? price : amount.toLocaleString()}`;
}

function formatWalletDate(value: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Recently";
  }

  return new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "short",
  }).format(date);
}

function formatReviewDate(value: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Recently";
  }

  return new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

function formatWalletLedgerType(type: string) {
  return formatEnumLabel(type);
}

function formatEnumLabel(value: string | null | undefined) {
  if (!value) {
    return "Not available";
  }

  return value
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function getAffordableBoostPackageCount({
  balance,
  boostPackages,
  currency,
}: {
  balance: string | number;
  boostPackages: Awaited<ReturnType<typeof fetchBoostPackages>>;
  currency: string;
}) {
  const walletBalance = Number(balance);

  if (!Number.isFinite(walletBalance)) {
    return 0;
  }

  return boostPackages.filter((boostPackage) => {
    const price = Number(boostPackage.price);

    return (
      boostPackage.currency === currency &&
      Number.isFinite(price) &&
      price <= walletBalance
    );
  }).length;
}

function isBoostPackageAvailableForListing(
  boostPackage: Awaited<ReturnType<typeof fetchBoostPackages>>[number],
  listing: MarketplaceListing,
) {
  const categoryIds =
    boostPackage.categories?.map((item) => item.categoryId) ?? [];

  if (categoryIds.length === 0) {
    return true;
  }

  return categoryIds.some(
    (categoryId) =>
      categoryId === listing.categoryId ||
      categoryId === listing.parentCategoryId,
  );
}

function getBoostPackageScopeLabel(
  boostPackage: Awaited<ReturnType<typeof fetchBoostPackages>>[number],
) {
  const categories = boostPackage.categories ?? [];

  if (categories.length === 0) {
    return "All categories";
  }

  const categoryNames = categories
    .map((item) => item.category?.name)
    .filter(Boolean);

  if (categoryNames.length <= 2) {
    return categoryNames.join(", ");
  }

  return `${categoryNames.slice(0, 2).join(", ")} +${categoryNames.length - 2}`;
}

function getBoostOptionSummaries({
  boostPackages,
  listings,
  wallet,
}: {
  boostPackages: Awaited<ReturnType<typeof fetchBoostPackages>>;
  listings: MarketplaceListing[];
  wallet: Awaited<ReturnType<typeof fetchMyWallet>>;
}) {
  const activeUnboostedListings = listings.filter(
    (listing) => listing.status === "Active" && !listing.isBoosted,
  );
  const walletBalance = Number(wallet.balance);

  return boostPackages.map((boostPackage) => {
    const price = Number(boostPackage.price);
    const eligibleListings = activeUnboostedListings.filter((listing) =>
      getAvailablePackages(boostPackages, listing).includes(boostPackage),
    );
    const walletAffordable =
      boostPackage.currency === wallet.currency &&
      Number.isFinite(price) &&
      Number.isFinite(walletBalance) &&
      price <= walletBalance;

    return {
      boostPackage,
      eligibleListings,
      walletAffordable,
    };
  });
}

function getFreeListingBalanceDetail({
  freeListingAllowance,
  freeListingRemaining,
  freeListingUsed,
}: Awaited<ReturnType<typeof fetchMyListingQuota>>) {
  if (freeListingAllowance === 0) {
    return "No free listing allowance";
  }

  if (freeListingRemaining === 0) {
    return `${freeListingUsed} used this month`;
  }

  return `${freeListingUsed} used this month`;
}

function getListingPaymentTone(
  status: MarketplaceTransaction["status"] | "INCLUDED" | "MANUAL_PAID",
) {
  switch (status) {
    case "SUCCEEDED":
    case "MANUAL_PAID":
      return "border-[rgba(31,122,95,0.28)] bg-[rgba(31,122,95,0.12)] text-[var(--success)]";
    case "PENDING":
      return "border-[var(--accent-strong)] bg-[var(--accent-soft)] text-[var(--accent-strong)]";
    case "FAILED":
    case "CANCELLED":
    case "REFUNDED":
      return "border-[rgba(217,93,57,0.24)] bg-[var(--brand-soft)] text-[var(--brand-strong)]";
    default:
      return "border-[var(--line)] bg-[var(--surface-strong)] text-[var(--muted)]";
  }
}

function getListingPaymentLabel(
  status: MarketplaceTransaction["status"] | "INCLUDED" | "MANUAL_PAID",
) {
  switch (status) {
    case "SUCCEEDED":
      return "Paid";
    case "PENDING":
      return "Payment pending";
    case "FAILED":
      return "Payment failed";
    case "CANCELLED":
      return "Payment cancelled";
    case "REFUNDED":
      return "Refunded";
    case "MANUAL_PAID":
      return "Paid priority";
    default:
      return "Included";
  }
}

function getLatestListingFeeTransactions(
  transactions: MarketplaceTransaction[],
) {
  const byListing = new Map<string, MarketplaceTransaction>();

  for (const transaction of transactions) {
    if (!transaction.listingId || byListing.has(transaction.listingId)) {
      continue;
    }

    byListing.set(transaction.listingId, transaction);
  }

  return byListing;
}

function isRenewableListing(listing: MarketplaceListing) {
  return listing.status === "Expired" || (
    ["Paused", "Active"].includes(listing.status) &&
    !!listing.expiresAt && new Date(listing.expiresAt).getTime() <= Date.now()
  );
}

function getListingPaymentInfo(
  listing: MarketplaceListing,
  listingFeeTransactions: Map<string, MarketplaceTransaction>,
) {
  if (listing.status === "Rejected" || listing.status === "Draft") {
    return { amountLabel: "No payment due", createdLabel: null, detail: listing.status === "Rejected" ? "Rejected ads do not require payment. Update and resubmit for review." : "Finish and submit your draft before any fee decision.", label: "No fee due", tone: "text-[var(--muted)]", transaction: undefined };
  }
  if (listing.status === 'Pending' && !listing.approvedAt) {
    return { amountLabel: 'No payment due before approval', createdLabel: null, detail: 'Awaiting admin review', label: 'Under review', tone: 'text-[var(--muted)]', transaction: undefined };
  }
  const transaction = listingFeeTransactions.get(listing.id);
  const status = transaction
    ? transaction.status
    : listing.status === "Approved unpaid"
      ? "PENDING"
      : listing.paidPriorityEnabled
        ? "MANUAL_PAID"
        : "INCLUDED";

  return {
    amountLabel:
      transaction?.amountLabel ??
      (listing.listingPaymentMode === "PAID"
        ? "Listing fee required"
        : undefined) ??
      (listing.paidPriorityEnabled ? "Manual priority" : "No listing fee"),
    createdLabel: transaction?.createdLabel,
    detail: !transaction && listing.listingPaymentMode === "PAID" && listing.status !== "Approved unpaid"
      ? listing.status === "Pending" ? "Fee assessed after approval. No payment due yet." : "No payment requested."
      : transaction
      ? `${transaction.amountLabel} / ${transaction.statusLabel}`
      : listing.listingPaymentMode === "PAID"
        ? "Waiting for payment confirmation"
        : listing.paidPriorityEnabled
          ? "Admin-paid priority is enabled"
          : "Covered by free listing allowance",
    label: !transaction && listing.listingPaymentMode === "PAID" && listing.status !== "Approved unpaid"
      ? "No payment due" : getListingPaymentLabel(status),
    status,
    tone: getListingPaymentTone(status),
    transaction,
  };
}

function getListingPaymentSummary(
  listings: MarketplaceListing[],
  listingFeeTransactions: Map<string, MarketplaceTransaction>,
) {
  return listings.reduce(
    (summary, listing) => {
      const info = getListingPaymentInfo(listing, listingFeeTransactions);

      if (info.label === "Under review") {
        summary.underReview += 1;
      } else if (info.label === "No fee due") {
        summary.noFeeDue += 1;
      } else if (info.status === "SUCCEEDED" || info.status === "MANUAL_PAID") {
        summary.paid += 1;
      } else if (info.status === "PENDING") {
        summary.pending += 1;
      } else if (
        info.status === "FAILED" ||
        info.status === "CANCELLED" ||
        info.status === "REFUNDED"
      ) {
        summary.needsAttention += 1;
      } else if (listing.listingPaymentMode !== "PAID") {
        summary.included += 1;
      }

      return summary;
    },
    {
      included: 0,
      underReview: 0,
      noFeeDue: 0,
      needsAttention: 0,
      paid: 0,
      pending: 0,
    },
  );
}

function getReviewStatusLabel(status: ApiSellerRating["reviewStatus"]) {
  switch (status) {
    case "APPROVED":
      return "Approved";
    case "PENDING":
      return "Pending";
    case "REJECTED":
      return "Rejected";
    case "HIDDEN":
      return "Hidden";
    default:
      return "Rating only";
  }
}

function getReviewStatusTone(status: ApiSellerRating["reviewStatus"]) {
  switch (status) {
    case "APPROVED":
      return "border-[rgba(31,122,95,0.28)] bg-[rgba(31,122,95,0.12)] text-[var(--success)]";
    case "PENDING":
      return "border-[var(--accent-strong)] bg-[var(--accent-soft)] text-[var(--accent-strong)]";
    case "REJECTED":
    case "HIDDEN":
      return "border-[rgba(217,93,57,0.24)] bg-[var(--brand-soft)] text-[var(--brand-strong)]";
    default:
      return "border-[var(--line)] bg-[var(--surface-strong)] text-[var(--muted)]";
  }
}

function getReviewStatusCounts(reviews: ApiSellerRating[]) {
  return reviews.reduce(
    (counts, review) => {
      if (review.review) {
        const status = review.reviewStatus ?? "PENDING";
        counts[status] += 1;
      } else {
        counts.ratingOnly += 1;
      }

      return counts;
    },
    {
      APPROVED: 0,
      HIDDEN: 0,
      PENDING: 0,
      REJECTED: 0,
      ratingOnly: 0,
    },
  );
}

function getRatingDistribution(reviews: ApiSellerRating[]) {
  const distribution = new Map<number, number>();

  for (let stars = 1; stars <= 5; stars += 1) {
    distribution.set(stars, 0);
  }

  for (const review of reviews) {
    distribution.set(review.stars, (distribution.get(review.stars) ?? 0) + 1);
  }

  return [5, 4, 3, 2, 1].map((stars) => ({
    count: distribution.get(stars) ?? 0,
    stars,
  }));
}

function getSellerRatingInsight({
  ratingSummary,
  reviews,
}: {
  ratingSummary: Awaited<ReturnType<typeof fetchSellerRatingSummary>>;
  reviews: ApiSellerRating[];
}) {
  const pendingReviews = reviews.filter(
    (review) => review.review && review.reviewStatus === "PENDING",
  ).length;

  if (pendingReviews > 0) {
    return `${pendingReviews} written reviews are pending moderation.`;
  }

  if (!ratingSummary.ratingCount) {
    return "Ratings and written reviews will appear after customers submit feedback.";
  }

  if (
    ratingSummary.averageRating != null &&
    ratingSummary.averageRating >= 4.5
  ) {
    return "Strong customer feedback is helping your seller reputation.";
  }

  return "Keep responding quickly and closing clean transactions to improve seller trust.";
}

function humanizeSellerTier(tier: ApiSellerPriorityTier) {
  switch (tier) {
    case "VIP":
      return "VIP seller";
    case "VERIFIED":
      return "Verified seller";
    case "AUTHORIZED":
      return "Authorized seller";
    default:
      return "Standard seller";
  }
}

function getSellerTypeDescription(tier: ApiSellerPriorityTier) {
  switch (tier) {
    case "VIP":
      return "Highest seller priority with premium placement signals.";
    case "VERIFIED":
      return "Admin-verified seller profile with stronger marketplace trust.";
    case "AUTHORIZED":
      return "Authorized seller profile with approved selling privileges.";
    default:
      return "Standard seller profile with normal marketplace placement.";
  }
}

function getSellerStatusTone(tier: ApiSellerPriorityTier) {
  if (tier === "VIP" || tier === "VERIFIED") {
    return "text-[var(--success)]";
  }

  if (tier === "AUTHORIZED") {
    return "text-[var(--accent-strong)]";
  }

  return "text-[var(--muted)]";
}

function getSellerBadgeTone(tone: "accent" | "brand" | "success" | "muted") {
  switch (tone) {
    case "success":
      return "border-[rgba(31,122,95,0.28)] bg-[rgba(31,122,95,0.12)] text-[var(--success)]";
    case "accent":
      return "border-[var(--accent-strong)] bg-[var(--accent-soft)] text-[var(--accent-strong)]";
    case "brand":
      return "border-[rgba(217,93,57,0.24)] bg-[var(--brand-soft)] text-[var(--brand-strong)]";
    default:
      return "border-[var(--line)] bg-[var(--surface-strong)] text-[var(--muted)]";
  }
}

function buildSellerBadges({
  activeCount,
  boostedCount,
  ratingSummary,
  reviewCount,
  user,
}: {
  activeCount: number;
  boostedCount: number;
  ratingSummary: Awaited<ReturnType<typeof fetchSellerRatingSummary>>;
  reviewCount: number;
  user: SessionUser;
}) {
  const badges: Array<{
    label: string;
    detail: string;
    tone: "accent" | "brand" | "success" | "muted";
  }> = [];

  if (user.sellerPriorityTier !== "NONE") {
    badges.push({
      label: humanizeSellerTier(user.sellerPriorityTier),
      detail: "Seller type",
      tone: user.sellerPriorityTier === "AUTHORIZED" ? "accent" : "success",
    });
  }

  if (user.emailVerified && user.phoneVerified) {
    badges.push({
      label: "Contact details verified",
      detail: "Email and phone",
      tone: "success",
    });
  } else if (user.emailVerified || user.phoneVerified) {
    badges.push({
      label: "Basic verification",
      detail: user.emailVerified ? "Email verified" : "Phone verified",
      tone: "brand",
    });
  }

  if (
    ratingSummary.ratingCount >= 5 &&
    ratingSummary.averageRating != null &&
    ratingSummary.averageRating >= 4.5
  ) {
    badges.push({
      label: "Top rated",
      detail: `${ratingSummary.averageRating.toFixed(1)} average`,
      tone: "success",
    });
  } else if (ratingSummary.ratingCount > 0) {
    badges.push({
      label: "Customer rated",
      detail: `${ratingSummary.ratingCount} ratings`,
      tone: "brand",
    });
  }

  if (reviewCount > 0) {
    badges.push({
      label: "Customer reviewed",
      detail: `${reviewCount} written reviews`,
      tone: "brand",
    });
  }

  if (activeCount >= 5) {
    badges.push({
      label: "Active seller",
      detail: `${activeCount} active listings`,
      tone: "accent",
    });
  } else if (activeCount > 0) {
    badges.push({
      label: "Listed seller",
      detail: `${activeCount} active`,
      tone: "brand",
    });
  }

  if (boostedCount > 0) {
    badges.push({
      label: "Promoting listings",
      detail: `${boostedCount} boosted`,
      tone: "accent",
    });
  }

  if (user.avatarUrl && user.bio && user.location) {
    badges.push({
      label: "Profile complete",
      detail: "Photo, bio, location",
      tone: "success",
    });
  }

  return badges.length
    ? badges
    : [
        {
          label: "New seller",
          detail: "Build trust signals",
          tone: "muted" as const,
        },
      ];
}

function buildProfileStatusItems({
  activeCount,
  boostedCount,
  ratingSummary,
  reviewCount,
  user,
}: {
  activeCount: number;
  boostedCount: number;
  ratingSummary: Awaited<ReturnType<typeof fetchSellerRatingSummary>>;
  reviewCount: number;
  user: SessionUser;
}) {
  return [
    {
      label: "Email verified",
      complete: user.emailVerified,
      detail: user.emailVerified ? "Confirmed" : "Verify your email",
    },
    {
      label: "Phone verified",
      complete: user.phoneVerified,
      detail: user.phoneVerified ? "Confirmed" : "Add and verify a phone",
    },
    {
      label: "Public profile",
      complete: Boolean(user.avatarUrl && user.bio && user.location),
      detail:
        user.avatarUrl && user.bio && user.location
          ? "Photo, bio, and location ready"
          : "Add photo, bio, and location",
    },
    {
      label: "Active listings",
      complete: activeCount > 0,
      detail: activeCount ? `${activeCount} active` : "Publish a listing",
    },
    {
      label: "Customer feedback",
      complete: ratingSummary.ratingCount > 0,
      detail: ratingSummary.ratingCount
        ? `${ratingSummary.ratingCount} ratings / ${reviewCount} reviews`
        : "No ratings yet",
    },
    {
      label: "Promotion signal",
      complete: boostedCount > 0 || user.sellerPriorityTier !== "NONE",
      detail:
        user.sellerPriorityTier !== "NONE"
          ? humanizeSellerTier(user.sellerPriorityTier)
          : boostedCount
            ? `${boostedCount} boosted`
            : paidActionsEnabled ? "Boost listings or earn a seller tier" : "Paid promotions unavailable during the free pilot",
    },
  ];
}

function SellerProfileStatus({
  activeCount,
  boostedCount,
  listingsCount,
  ratingSummary,
  receivedReviewCount,
  user,
}: {
  activeCount: number;
  boostedCount: number;
  listingsCount: number;
  ratingSummary: Awaited<ReturnType<typeof fetchSellerRatingSummary>>;
  receivedReviewCount: number;
  user: SessionUser;
}) {
  const statusItems = buildProfileStatusItems({
    activeCount,
    boostedCount,
    ratingSummary,
    reviewCount: receivedReviewCount,
    user,
  });
  const completedCount = statusItems.filter((item) => item.complete).length;
  const completionPercent = Math.round(
    (completedCount / statusItems.length) * 100,
  );
  const tierLabel = humanizeSellerTier(user.sellerPriorityTier);
  const priorityActive = user.sellerPriorityTier !== "NONE";
  const sellerBadges = buildSellerBadges({
    activeCount,
    boostedCount,
    ratingSummary,
    reviewCount: receivedReviewCount,
    user,
  });
  const statusMessage = priorityActive
    ? `${tierLabel} priority is active for your marketplace profile.`
    : "Your seller profile is live as a standard seller.";

  return (
    <section className="panel grid gap-5 lg:grid-cols-[1.05fr_1.65fr] lg:items-start">
      <div>
        <p className="section-eyebrow">Seller profile status</p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <h2 className="text-2xl font-bold">{tierLabel}</h2>
          <span
            className={`rounded-md border border-[var(--line)] bg-[var(--surface-strong)] px-3 py-1 text-xs font-black uppercase tracking-wide ${getSellerStatusTone(
              user.sellerPriorityTier,
            )}`}
          >
            {priorityActive ? "Priority active" : "Standard"}
          </span>
        </div>
        <p className="mt-2 text-sm font-bold text-[var(--foreground)]">
          Seller type: {tierLabel}
        </p>
        <p className="mt-3 text-sm leading-6 text-[var(--muted)]">
          {statusMessage} {getSellerTypeDescription(user.sellerPriorityTier)}
        </p>
        <div className="mt-4 grid gap-2 text-sm sm:grid-cols-3">
          <div>
            <p className="text-[var(--muted)]">Profile readiness</p>
            <p className="mt-1 text-2xl font-bold">{completionPercent}%</p>
          </div>
          <div>
            <p className="text-[var(--muted)]">Reputation score</p>
            <p className="mt-1 text-2xl font-bold">
              {ratingSummary.reputationScore}
            </p>
          </div>
          <div>
            <p className="text-[var(--muted)]">Listings</p>
            <p className="mt-1 text-2xl font-bold">{listingsCount}</p>
          </div>
        </div>
        <div className="mt-4">
          <Link
            href="/profile"
            className="action-secondary px-3 py-2 text-sm font-bold"
          >
            Update profile
          </Link>
        </div>
      </div>

      <div className="grid gap-4">
        <div>
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-black uppercase tracking-wide text-[var(--muted)]">
              Profile activity and trust signals
            </p>
            <span className="text-xs font-bold text-[var(--muted)]">
              {sellerBadges.length} active
            </span>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {sellerBadges.map((badge) => (
              <span
                key={`${badge.label}-${badge.detail}`}
                className={`rounded-md border px-3 py-2 text-xs font-black ${getSellerBadgeTone(
                  badge.tone,
                )}`}
                title={badge.detail}
              >
                {badge.label}
                <span className="ml-2 font-bold opacity-75">
                  {badge.detail}
                </span>
              </span>
            ))}
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          {statusItems.map((item) => (
            <div
              key={item.label}
              className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] p-3"
            >
              <div className="flex items-start justify-between gap-3">
                <p className="font-black">{item.label}</p>
                <span
                  className={`rounded-md px-2 py-1 text-[0.65rem] font-black uppercase tracking-wide ${
                    item.complete
                      ? "bg-[rgba(31,122,95,0.12)] text-[var(--success)]"
                      : "bg-[var(--surface)] text-[var(--muted)]"
                  }`}
                >
                  {item.complete ? "Done" : "Todo"}
                </span>
              </div>
              <p className="mt-2 text-sm leading-5 text-[var(--muted)]">
                {item.detail}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function SellerWalletBalance({
  boostPackages,
  wallet,
}: {
  boostPackages: Awaited<ReturnType<typeof fetchBoostPackages>>;
  wallet: Awaited<ReturnType<typeof fetchMyWallet>>;
}) {
  const recentLedger =
    wallet.ledger?.slice(0, walletActivityPreviewLimit) ?? [];
  const affordableBoostPackageCount = getAffordableBoostPackageCount({
    balance: wallet.balance,
    boostPackages,
    currency: wallet.currency,
  });

  return (
    <section className="panel grid gap-5 lg:grid-cols-[1fr_1.35fr] lg:items-start">
      <div>
        <p className="section-eyebrow">Seller wallet</p>
        <h2 className="mt-2 text-2xl font-bold">Wallet balance</h2>
        <p className="mt-3 text-3xl font-bold">
          {formatPackagePrice(wallet.balance, wallet.currency)}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <span className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] px-3 py-2 text-xs font-black uppercase tracking-wide text-[var(--muted)]">
            Currency {wallet.currency}
          </span>
          <span className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] px-3 py-2 text-xs font-black uppercase tracking-wide text-[var(--muted)]">
            {affordableBoostPackageCount} boost packages affordable
          </span>
        </div>
        <div className="mt-5 flex flex-wrap gap-2">
          <Link
            href="/transactions"
            className="action-secondary px-3 py-2 text-sm font-bold"
          >
            View payment history
          </Link>
          <Link
            href="/sell"
            className="action-primary px-3 py-2 text-sm font-black"
          >
            Create listing
          </Link>
        </div>
        {paidActionsEnabled ? <form
          action={walletTopUpAction}
          className="mt-5 grid gap-2 sm:max-w-sm"
        >
          <label className="grid gap-1 text-xs font-bold text-[var(--muted)]">
            Top-up amount
            <div className="grid grid-cols-[1fr_5rem] gap-2">
              <input
                name="amount"
                type="number"
                min="1"
                step="1"
                defaultValue="100"
                className="surface-input rounded-md px-3 py-2 text-sm font-bold"
              />
              <input
                name="currency"
                defaultValue={wallet.currency}
                maxLength={3}
                className="surface-input rounded-md px-3 py-2 text-sm font-bold uppercase"
              />
            </div>
          </label>
          <button className="action-primary px-3 py-2 text-sm font-black">
            Top up wallet
          </button>
        </form> : <p className="mt-4 text-sm text-[var(--muted)]">Free pilot: wallet top-ups and purchases are unavailable.</p>}
      </div>

      <div>
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-black uppercase tracking-wide text-[var(--muted)]">
            Wallet activity
          </p>
          <span className="text-xs font-bold text-[var(--muted)]">
            Latest {recentLedger.length}
          </span>
        </div>
        <div className="mt-3 grid gap-2">
          {recentLedger.length ? (
            recentLedger.map((entry) => {
              const amount = Number(entry.amount);
              const isCredit = Number.isFinite(amount) && amount >= 0;

              return (
                <div
                  key={entry.id}
                  className="grid gap-3 rounded-md border border-[var(--line)] bg-[var(--surface-strong)] p-3 sm:grid-cols-[1fr_auto] sm:items-center"
                >
                  <div>
                    <p className="font-black">
                      {formatWalletLedgerType(entry.type)}
                    </p>
                    <p className="mt-1 text-sm text-[var(--muted)]">
                      {formatWalletDate(entry.createdAt)} / Balance after{" "}
                      {formatPackagePrice(entry.balanceAfter, entry.currency)}
                    </p>
                  </div>
                  <p
                    className={`text-lg font-black ${
                      isCredit
                        ? "text-[var(--success)]"
                        : "text-[var(--brand-strong)]"
                    }`}
                  >
                    {isCredit ? "+" : ""}
                    {formatPackagePrice(entry.amount, entry.currency)}
                  </p>
                </div>
              );
            })
          ) : (
            <div className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] p-4 text-sm font-bold text-[var(--muted)]">
              No wallet activity yet.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function SellerListingPaymentStatus({
  listingFeeTransactions,
  listings,
}: {
  listingFeeTransactions: Map<string, MarketplaceTransaction>;
  listings: MarketplaceListing[];
}) {
  const summary = getListingPaymentSummary(listings, listingFeeTransactions);
  const paidSpend = Array.from(listingFeeTransactions.values())
    .filter((transaction) => transaction.status === "SUCCEEDED")
    .reduce((total, transaction) => total + transaction.amountValue, 0);
  const previewListings = listings.slice(0, 5);

  return (
    <section className="panel grid gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="section-eyebrow">Listing payment status</p>
          <h2 className="mt-2 text-2xl font-bold">Payment overview</h2>
          <p className="mt-2 text-sm leading-6 text-[var(--muted)]">
            Track listing-fee payments, included listings, and payments that
            need attention.
          </p>
        </div>
        <Link
          href="/transactions?type=LISTING_FEE"
          className="action-secondary px-3 py-2 text-sm font-bold"
        >
          View listing payments
        </Link>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {[
          ["Paid", summary.paid],
          ["Included", summary.included],
          ["Under review", summary.underReview],
          ["No fee due", summary.noFeeDue],
          ["Pending", summary.pending],
          ["Needs attention", summary.needsAttention],
          ["Listing fee spend", `AED ${paidSpend.toLocaleString()}`],
        ].map(([label, value]) => (
          <div
            key={label}
            className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] p-3"
          >
            <p className="text-sm text-[var(--muted)]">{label}</p>
            <p className="mt-2 text-2xl font-bold">{value}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-2">
        {previewListings.length ? (
          previewListings.map((listing) => {
            const info = getListingPaymentInfo(listing, listingFeeTransactions);

            return (
              <div
                key={listing.id}
                className="grid gap-3 rounded-md border border-[var(--line)] bg-[var(--surface-strong)] p-3 md:grid-cols-[1fr_auto] md:items-center"
              >
                <div>
                  <p className="font-black">{listing.title}</p>
                  <p className="mt-1 text-sm text-[var(--muted)]">
                    {info.detail}
                    {info.createdLabel ? ` / ${info.createdLabel}` : ""}
                  </p>
                </div>
                <span
                  className={`rounded-md border px-3 py-2 text-xs font-black uppercase tracking-wide ${info.tone}`}
                >
                  {info.label}
                </span>
              </div>
            );
          })
        ) : (
          <div className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] p-4 text-sm font-bold text-[var(--muted)]">
            Listing payment status will appear after you create a listing.
          </div>
        )}
      </div>
    </section>
  );
}

function SellerRatingsAndReviews({
  ratingSummary,
  reviews,
}: {
  ratingSummary: Awaited<ReturnType<typeof fetchSellerRatingSummary>>;
  reviews: ApiSellerRating[];
}) {
  const writtenReviews = reviews.filter((review) => review.review);
  const latestWrittenReviews = [...writtenReviews]
    .sort(
      (first, second) =>
        new Date(second.updatedAt).getTime() -
        new Date(first.updatedAt).getTime(),
    )
    .slice(0, 4);
  const statusCounts = getReviewStatusCounts(reviews);
  const distribution = getRatingDistribution(reviews);
  const highestDistributionCount = Math.max(
    1,
    ...distribution.map((item) => item.count),
  );
  const reviewStatusPills: Array<{
    count: number;
    label: string;
    status: ApiSellerRating["reviewStatus"];
  }> = [
    { count: statusCounts.APPROVED, label: "Approved", status: "APPROVED" },
    { count: statusCounts.PENDING, label: "Pending", status: "PENDING" },
    { count: statusCounts.REJECTED, label: "Rejected", status: "REJECTED" },
    { count: statusCounts.HIDDEN, label: "Hidden", status: "HIDDEN" },
    { count: statusCounts.ratingOnly, label: "Rating only", status: undefined },
  ];

  return (
    <section className="panel grid gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="section-eyebrow">Ratings and reviews</p>
          <h2 className="mt-2 text-2xl font-black">Customer feedback</h2>
          <p className="mt-2 text-sm leading-6 text-[var(--muted)]">
            {getSellerRatingInsight({ ratingSummary, reviews })}
          </p>
        </div>
        <SellerRatingSummary
          averageRating={ratingSummary.averageRating}
          ratingCount={ratingSummary.ratingCount}
          reviewCount={ratingSummary.reviewCount}
          className="text-lg font-black"
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {[
          [
            "Average rating",
            ratingSummary.averageRating != null
              ? ratingSummary.averageRating.toFixed(1)
              : "New",
          ],
          ["Ratings", ratingSummary.ratingCount],
          ["Written reviews", ratingSummary.reviewCount],
          ["Reputation", ratingSummary.reputationScore],
          ["Pending review", statusCounts.PENDING],
        ].map(([label, value]) => (
          <div
            key={label}
            className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] p-3"
          >
            <p className="text-sm text-[var(--muted)]">{label}</p>
            <p className="mt-2 text-2xl font-black">{value}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[0.95fr_1.35fr]">
        <div className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] p-4">
          <p className="text-sm font-black uppercase tracking-wide text-[var(--muted)]">
            Rating distribution
          </p>
          <div className="mt-4 grid gap-3">
            {distribution.map((item) => (
              <div
                key={item.stars}
                className="grid grid-cols-[4.5rem_1fr_2rem] items-center gap-3 text-sm"
              >
                <span className="font-bold text-[var(--muted)]">
                  {item.stars} stars
                </span>
                <div className="h-2 overflow-hidden rounded-full bg-[var(--surface)]">
                  <div
                    className="h-full rounded-full bg-[var(--brand)]"
                    style={{
                      width: `${(item.count / highestDistributionCount) * 100}%`,
                    }}
                  />
                </div>
                <span className="text-right font-black">{item.count}</span>
              </div>
            ))}
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            {reviewStatusPills.map((item) => (
              <span
                key={item.label}
                className={`rounded-md border px-2 py-1 text-xs font-black ${getReviewStatusTone(
                  item.status,
                )}`}
              >
                {item.label}: {item.count}
              </span>
            ))}
          </div>
        </div>

        <div className="grid gap-3">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-black uppercase tracking-wide text-[var(--muted)]">
              Latest written reviews
            </p>
            <span className="text-xs font-bold text-[var(--muted)]">
              {latestWrittenReviews.length} shown
            </span>
          </div>
          {latestWrittenReviews.length ? (
            latestWrittenReviews.map((review) => (
              <article
                key={review.id}
                className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-black">
                    {review.rater?.displayName ?? "Customer"} / {review.stars}{" "}
                    out of 5
                  </p>
                  <span
                    className={`rounded-md border px-2 py-1 text-xs font-black ${getReviewStatusTone(
                      review.reviewStatus,
                    )}`}
                  >
                    {getReviewStatusLabel(review.reviewStatus)}
                  </span>
                </div>
                <p className="mt-2 text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                  {formatReviewDate(review.updatedAt)}
                </p>
                <p className="mt-3 text-sm leading-6 text-[var(--foreground)]">
                  {review.review}
                </p>
                {review.listing ? (
                  <Link
                    href={`/listings/${review.listing.id}`}
                    className="mt-3 inline-block text-xs font-bold text-[var(--brand-strong)]"
                  >
                    Review for {review.listing.title}
                  </Link>
                ) : null}
              </article>
            ))
          ) : (
            <div className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] p-4 text-sm font-bold text-[var(--muted)]">
              Written customer reviews will appear here after a customer submits
              feedback.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function SellerBoostOptions({
  boostPackages,
  listings,
  wallet,
}: {
  boostPackages: Awaited<ReturnType<typeof fetchBoostPackages>>;
  listings: MarketplaceListing[];
  wallet: Awaited<ReturnType<typeof fetchMyWallet>>;
}) {
  const optionSummaries = getBoostOptionSummaries({
    boostPackages,
    listings,
    wallet,
  });
  const activeUnboostedCount = listings.filter(
    (listing) => listing.status === "Active" && !listing.isBoosted,
  ).length;
  const walletReadyCount = optionSummaries.filter(
    (option) => option.walletAffordable && option.eligibleListings.length > 0,
  ).length;

  return (
    <section className="panel grid gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="section-eyebrow">Boost options</p>
          <h2 className="mt-2 text-2xl font-bold">Available boost packages</h2>
          <p className="mt-2 text-sm leading-6 text-[var(--muted)]">
            Compare active packages against your eligible listings and wallet
            balance.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] px-3 py-2 text-xs font-black uppercase tracking-wide text-[var(--muted)]">
            {activeUnboostedCount} eligible listings
          </span>
          <span className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] px-3 py-2 text-xs font-black uppercase tracking-wide text-[var(--muted)]">
            {walletReadyCount} wallet-ready
          </span>
        </div>
      </div>

      {optionSummaries.length ? (
        <div className="grid gap-3 lg:grid-cols-3">
          {optionSummaries.map(
            ({ boostPackage, eligibleListings, walletAffordable }) => (
              <article
                key={boostPackage.id}
                className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-black">{boostPackage.name}</h3>
                    <p className="mt-1 text-sm font-bold text-[var(--muted)]">
                      {humanizeBoostPlacement(boostPackage.placement)}
                    </p>
                  </div>
                  <span
                    className={`rounded-md border px-2 py-1 text-xs font-black uppercase tracking-wide ${
                      walletAffordable
                        ? "border-[rgba(31,122,95,0.28)] bg-[rgba(31,122,95,0.12)] text-[var(--success)]"
                        : "border-[var(--line)] bg-[var(--surface)] text-[var(--muted)]"
                    }`}
                  >
                    {walletAffordable ? "Wallet ready" : "Gateway"}
                  </span>
                </div>
                {boostPackage.description ? (
                  <p className="mt-3 text-sm leading-5 text-[var(--muted)]">
                    {boostPackage.description}
                  </p>
                ) : null}
                <div className="mt-4 grid gap-2 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-bold text-[var(--muted)]"><T>Price</T></span>
                    <span className="font-black">
                      {formatPackagePrice(
                        boostPackage.price,
                        boostPackage.currency,
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-bold text-[var(--muted)]">
                      Duration
                    </span>
                    <span className="font-black">
                      {boostPackage.durationDays} days
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-bold text-[var(--muted)]">
                      Eligible
                    </span>
                    <span className="font-black">
                      {eligibleListings.length} listings
                    </span>
                  </div>
                </div>
                <p className="mt-3 text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                  {getBoostPackageScopeLabel(boostPackage)}
                </p>
                <Link
                  href="#seller-listings"
                  className="action-secondary mt-4 px-3 py-2 text-center text-sm font-bold"
                >
                  Boost listing
                </Link>
              </article>
            ),
          )}
        </div>
      ) : (
        <div className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] p-4 text-sm font-bold text-[var(--muted)]">
          No boost packages are active right now.
        </div>
      )}
    </section>
  );
}

function getAvailablePackages(
  boostPackages: Awaited<ReturnType<typeof fetchBoostPackages>>,
  listing: Awaited<ReturnType<typeof fetchMyListings>>[number],
) {
  const candidates = boostPackages.filter((p) =>
    isBoostPackageAvailableForListing(p, listing),
  );
  const scope = (p: (typeof candidates)[number]) =>
    p.categories?.some((c) => c.categoryId === listing.categoryId)
      ? 2
      : p.categories?.length
        ? 1
        : 0;
  return candidates.filter(
    (p) =>
      !candidates.some(
        (q) =>
          q.placement === p.placement &&
          q.durationDays === p.durationDays &&
          scope(q) > scope(p),
      ),
  );
}

function SellerOnboardingInsights({
  envelope,
  user,
}: {
  envelope: ApiSellerProfileEnvelope;
  user: SessionUser;
}) {
  const profile = envelope.sellerProfile;
  const requiredFields = envelope.formDefinition.fields.filter(
    (field) => field.required,
  );
  const answeredRequiredFields = requiredFields.filter((field) => {
    const value = profile?.formAnswers?.[field.key];

    if (Array.isArray(value)) {
      return value.length > 0;
    }

    return value !== undefined && value !== null && `${value}`.trim() !== "";
  }).length;
  const missingFields = profile?.missingRequiredFields ?? [];
  const documentRequests = profile?.documentRequests ?? [];
  const documentSubmissions = profile?.documentSubmissions ?? [];
  const submittedRequiredDocuments = documentSubmissions.filter(
    (submission) =>
      submission.status === "SUBMITTED" || submission.status === "APPROVED",
  ).length;
  const unresolvedDocuments = profile?.unresolvedRequiredDocuments ?? [];
  const readinessItems = [
    {
      complete: Boolean(profile),
      detail: profile ? formatEnumLabel(profile.status) : "Not started",
      label: "Seller profile",
    },
    {
      complete:
        requiredFields.length === 0 ||
        answeredRequiredFields === requiredFields.length,
      detail: `${answeredRequiredFields}/${requiredFields.length} complete`,
      label: "Required answers",
    },
    {
      complete:
        documentRequests.length === 0 || unresolvedDocuments.length === 0,
      detail: documentRequests.length
        ? `${submittedRequiredDocuments}/${documentRequests.length} submitted`
        : "No documents requested",
      label: "Documents",
    },
    {
      complete: user.emailVerified && user.phoneVerified,
      detail:
        user.emailVerified && user.phoneVerified
          ? "Email and phone verified"
          : "Verify email and phone",
      label: "Account trust",
    },
  ];
  const completedItems = readinessItems.filter((item) => item.complete).length;
  const readinessPercent = Math.round(
    (completedItems / readinessItems.length) * 100,
  );
  const reviewTimeline = [
    {
      detail: profile?.requestedAt
        ? formatReviewDate(profile.requestedAt)
        : "Create seller profile",
      label: "Requested",
    },
    {
      detail: profile?.submittedAt
        ? formatReviewDate(profile.submittedAt)
        : missingFields.length
          ? `${missingFields.length} fields missing`
          : "Ready when submitted",
      label: "Submitted",
    },
    {
      detail: profile?.reviewedAt
        ? formatReviewDate(profile.reviewedAt)
        : "Admin review pending",
      label: "Reviewed",
    },
  ];
  const stats = profile?.stats;
  const unlocks = [
    {
      detail: "Create, edit, pause, mark sold, or remove ads from one place.",
      label: "Ad management",
    },
    {
      detail: "Promote eligible listings with wallet or checkout payments.",
      label: "Boost tools",
    },
    {
      detail: "Track views, saves, inquiries, conversion, and customer ratings.",
      label: "Performance data",
    },
  ];

  return (
    <section className="seller-onboarding-insights">
      <article className="panel seller-onboarding-readiness">
        <div>
          <p className="section-eyebrow">Approval readiness</p>
          <h2>Seller setup data</h2>
          <p>
            Your profile is {readinessPercent}% ready for listing tools based
            on required answers, documents, and account trust signals.
          </p>
        </div>
        <div className="seller-onboarding-progress">
          <span style={{ width: `${readinessPercent}%` }} />
        </div>
        <div className="seller-onboarding-data-grid">
          {readinessItems.map((item) => (
            <div key={item.label} className="seller-onboarding-data-card">
              <strong>{item.label}</strong>
              <span>{item.detail}</span>
              <em>{item.complete ? "Complete" : "Needs action"}</em>
            </div>
          ))}
        </div>
      </article>

      <article className="panel seller-onboarding-queue">
        <div>
          <p className="section-eyebrow">Review queue</p>
          <h2>Approval timeline</h2>
        </div>
        <div className="seller-onboarding-timeline">
          {reviewTimeline.map((item) => (
            <div key={item.label}>
              <strong>{item.label}</strong>
              <span>{item.detail}</span>
            </div>
          ))}
        </div>
        <div className="seller-onboarding-summary">
          <span>
            Tier
            <strong>{profile?.privilegeTier?.name ?? "Free"}</strong>
          </span>
          <span>
            Verified seller
            <strong>{formatEnumLabel(profile?.verifiedSellerStatus)}</strong>
          </span>
          <span>
            Draft stats
            <strong>
              {stats
                ? `${stats.totalListings} ads / ${stats.conversations} chats`
                : "Available after approval"}
            </strong>
          </span>
        </div>
      </article>

      <article className="panel seller-onboarding-actions">
        <div>
          <p className="section-eyebrow">What unlocks next</p>
          <h2>Seller tools preview</h2>
        </div>
        <div className="seller-onboarding-unlocks">
          {unlocks.map((item) => (
            <div key={item.label}>
              <strong>{item.label}</strong>
              <span>{item.detail}</span>
            </div>
          ))}
        </div>
        {missingFields.length ? (
          <div className="seller-onboarding-alert">
            Add {missingFields.join(", ")} to move this profile forward.
          </div>
        ) : (
          <div className="seller-onboarding-alert seller-onboarding-alert--ready">
            Required profile answers are ready. Submit for admin review when
            you are done checking the details.
          </div>
        )}
      </article>
    </section>
  );
}

type MyListingsPageProps = {
  searchParams: Promise<{
    listing?: string;
    boostError?: string;
    category?: string;
    message?: string;
  }>;
};

export default async function MyListingsPage(props: MyListingsPageProps) {
  const searchParams = await props.searchParams;
  const { accessToken, user } = await requireSessionContext("/my-listings");
  const sellerProfileEnvelope = await fetchMySellerProfile(accessToken);

  if (sellerProfileEnvelope.sellerProfile?.status !== "APPROVED") {
    return (
      <div className="page seller-dashboard-page seller-dashboard-onboarding grid gap-4">
        <section className="panel seller-dashboard-hero seller-dashboard-hero--onboarding">
          <div className="seller-dashboard-hero__copy">
            <p className="section-eyebrow">My ads</p>
            <div className="seller-dashboard-hero__title-row">
              <h1 className="seller-dashboard-hero__title"><T>My listings</T></h1>
              <span className="seller-dashboard-hero__count">
                {sellerProfileEnvelope.sellerProfile ? `Seller ${formatEnumLabel(sellerProfileEnvelope.sellerProfile.status)}` : "Seller setup required"}
              </span>
            </div>
            <p className="seller-dashboard-hero__text">
              {sellerProfileEnvelope.sellerProfile?.status === "SUSPENDED" ? "Seller access is suspended. Review the admin notes below and contact support to resolve it. Existing records remain available for review." : "Complete your seller profile and resolve any review notes to unlock posting after admin approval."}
            </p>
          </div>
          <div className="seller-dashboard-hero__actions">
            <div className="seller-dashboard-hero__meta">
              <span>Profile review</span>
              <span>Listing tools locked</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link
                href="/profile"
                className="action-secondary px-4 py-2.5 text-sm font-semibold"
              >
                Account profile
              </Link>
              <Link
                href="/"
                className="action-primary px-4 py-2.5 text-sm font-semibold"
              >
                Browse marketplace
              </Link>
            </div>
          </div>
        </section>
        <SellerOnboardingPanel
          envelope={sellerProfileEnvelope}
          returnTo="/my-listings"
          title="Seller approval workflow"
        />
        <SellerOnboardingInsights
          envelope={sellerProfileEnvelope}
          user={user}
        />
        <SellerDashboardEvents accessToken={accessToken} />
        {sellerProfileEnvelope.sellerProfile ? <SellerReadonlySnapshot accessToken={accessToken} sellerId={user.id} /> : null}
      </div>
    );
  }

  const [
    listings,
    boostPackages,
    { history, now: campaignTime },
    wallet,
    defaultListingQuota,
    ratingSummary,
    listingFeeTransactions,
    receivedReviews,qualityCategories,
  ] = await Promise.all([
    fetchMyListings(accessToken),
    paidActionsEnabled ? fetchBoostPackages() : Promise.resolve([]),
    fetchBoostHistory(accessToken),
    fetchMyWallet(accessToken),
    fetchMyListingQuota(accessToken),
    fetchSellerRatingSummary(user.id),
    fetchMyTransactions(accessToken, {
      take: 100,
      type: "LISTING_FEE",
    }),
    fetchReceivedSellerRatings(accessToken).catch(() => null),
    fetchCategories().catch(()=>[]),
  ]);
  const quotaCategories = [...new Map(listings.map((listing) => [listing.categorySlug, listing.subcategory])).entries()];
  const selectedQuotaCategory = quotaCategories.some(([slug]) => slug === searchParams.category) ? searchParams.category : undefined;
  const listingQuota = selectedQuotaCategory ? await fetchMyListingQuota(accessToken, selectedQuotaCategory) : defaultListingQuota;
  const activeCount = listings.filter(
    (listing) => listing.status === "Active",
  ).length;
  const pendingCount = listings.filter(
    (listing) => listing.status === "Pending",
  ).length;
  const draftCount = listings.filter(
    (listing) => listing.status === "Draft",
  ).length;
  const soldCount = listings.filter((listing) => listing.status === "Sold").length;
  const rejectedCount = listings.filter(
    (listing) => listing.status === "Rejected",
  ).length;
  const boostedCount = listings.filter((listing) => listing.isBoosted).length;
  const totalViews = listings.reduce(
    (sum, listing) => sum + listing.viewCountValue,
    0,
  );
  const totalSaves = listings.reduce(
    (sum, listing) => sum + listing.saveCount,
    0,
  );
  const totalInquiries = listings.reduce(
    (sum, listing) => sum + listing.chatCount,
    0,
  );
  const totalBoostedViews = listings.reduce(
    (sum, listing) => sum + listing.boostedViewCount,
    0,
  );
  const sellerConversionRate = totalViews
    ? Number(((totalInquiries / totalViews) * 100).toFixed(1))
    : 0;
  const latestListingFeeTransactions = getLatestListingFeeTransactions(
    listingFeeTransactions,
  );
  const paymentSummary = getListingPaymentSummary(
    listings,
    latestListingFeeTransactions,
  );
  const attentionCount = rejectedCount + paymentSummary.pending + paymentSummary.needsAttention;

  return (
    <div className="page seller-dashboard-page grid gap-4">
      {searchParams.boostError ? (
        <div role="alert" className="panel border-red-300 text-red-600">
          {searchParams.boostError}
        </div>
      ) : null}
      {searchParams.message ? <p role="alert" className="panel text-sm">{searchParams.message}</p> : null}
      {searchParams.listing === "submitted" ? (
        <section className="panel border-[var(--panel-line)] bg-[var(--surface-strong)] px-5 py-4">
          <p className="section-eyebrow">Listing submitted</p>
          <p className="mt-2 text-sm font-semibold text-[var(--foreground)]">
            Your listing was sent for admin approval and is now visible in your seller workspace.
          </p>
        </section>
      ) : null}

      <section className="panel seller-dashboard-hero">
        <div className="seller-dashboard-hero__copy">
          <p className="section-eyebrow">My ads</p>
          <div className="seller-dashboard-hero__title-row">
            <h1 className="seller-dashboard-hero__title"><T>My listings</T></h1>
            <span className="seller-dashboard-hero__count">
              {listings.length} total
            </span>
          </div>
          <p className="seller-dashboard-hero__text">
            Manage your ads, respond to buyer interest, and promote the listings
            that need more visibility.
          </p>
        </div>
        <div className="seller-dashboard-hero__actions">
          <div className="seller-dashboard-hero__meta">
            <span>{activeCount} live ads</span>
            <span>{pendingCount} under review</span>
            <span>{totalInquiries.toLocaleString()} inquiries</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/wallet"
              className="action-secondary px-4 py-2.5 text-sm font-semibold"
            >
              <T>Wallet</T>
            </Link>
            <Link
              href="/profile"
              className="action-secondary px-4 py-2.5 text-sm font-semibold"
            >
              Seller profile
            </Link>
            <Link
              href="/sell"
              className="action-primary px-4 py-2.5 text-sm font-semibold"
            >
              Post an ad
            </Link>
          </div>
        </div>
      </section>

      <section className="seller-dashboard-tabs" aria-label="Listing status">
        {[
          ["All ads", listings.length],
          ["Live", activeCount],
          ["Under review", pendingCount],
          ["Drafts", draftCount],
          ["Sold", soldCount],
          ["Needs attention", attentionCount],
        ].map(([label, value]) => (
          <div key={label} className="seller-dashboard-tab">
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </section>

      <section className="seller-dashboard-stats">
        {[
          ["Active listings", activeCount.toLocaleString(), "Live now"],
          ["Total views", totalViews.toLocaleString(), "Across all listings"],
          ["Saved by buyers", totalSaves.toLocaleString(), "Shortlisted items"],
          ["Conversion", `${sellerConversionRate}%`, "Inquiry rate"],
          [
            "Free quota",
            `${listingQuota.freeListingRemaining}/${listingQuota.freeListingAllowance}`,
            getFreeListingBalanceDetail(listingQuota),
          ],
          ["Boosted reach", totalBoostedViews.toLocaleString(), "Views from boosts"],
        ].map(([label, value, detail]) => (
          <div key={label} className="seller-dashboard-stat">
            <p className="seller-dashboard-stat__label">{label}</p>
            <p className="seller-dashboard-stat__value">{value}</p>
            <p className="seller-dashboard-stat__detail">{detail}</p>
          </div>
        ))}
        <div className="seller-dashboard-stat seller-dashboard-stat--rating">
          <p className="seller-dashboard-stat__label">Seller rating</p>
          <SellerRatingSummary
            averageRating={ratingSummary.averageRating}
            ratingCount={ratingSummary.ratingCount}
            reviewCount={ratingSummary.reviewCount}
            className="seller-dashboard-rating"
          />
          <p className="seller-dashboard-stat__detail">
            {ratingSummary.reviewCount} public reviews
          </p>
        </div>
      </section>

      <SellerProfileStatus
        activeCount={activeCount}
        boostedCount={boostedCount}
        listingsCount={listings.length}
        ratingSummary={ratingSummary}
        receivedReviewCount={(receivedReviews ?? []).filter((review) => review.review).length}
        user={user}
      />

      <section className="panel grid gap-3" aria-label="Seller access and quota">
        <h2 className="text-xl font-bold">Approval, badges and quota</h2>
        <p>Seller application: Approved</p>
        <p className="text-sm">Seller plan: {sellerProfileEnvelope.sellerProfile?.privilegeTier?.name ?? listingQuota.tierName ?? "Standard"}. Verification status: {formatEnumLabel(sellerProfileEnvelope.sellerProfile?.verifiedSellerStatus)}.</p>
        <div className="flex flex-wrap gap-2">
          {getCurrentBadges(sellerProfileEnvelope.sellerProfile?.badges ?? []).map((assignment) => (
            <span key={assignment.id} className="rounded-md border border-[var(--line)] px-3 py-1">{assignment.badgeType.label}</span>
          ))}
        </div>
        {!getCurrentBadges(sellerProfileEnvelope.sellerProfile?.badges ?? []).length ? <p className="text-sm text-[var(--muted)]">No active admin-assigned seller badges.</p> : null}
        <form className="flex flex-wrap items-end gap-2" action="/my-listings">
          <label className="grid gap-1 text-sm">Quota category
            <select name="category" defaultValue={selectedQuotaCategory ?? ""} className="surface-input p-2">
              <option value="">Seller default quota pool</option>
              {quotaCategories.map(([slug, name]) => <option key={slug} value={slug}>{name}</option>)}
            </select>
          </label>
          <button className="action-secondary px-3 py-2 text-sm">Show quota</button>
        </form>
        <p className="text-sm text-[var(--muted)]">{selectedQuotaCategory ? "Effective rules for the selected category, including inherited limits." : "Default quota pool. Category overrides may differ; select an ad category or check its quota when posting."}</p>
        <p className="text-sm">Free listings: {listingQuota.freeListingRemaining} remaining of {listingQuota.freeListingAllowance}; {listingQuota.freeListingUsed} used.</p>
        <p className="text-sm">Active ads: {listingQuota.activeListingCount ?? activeCount} / {listingQuota.activeListingLimit ?? "No cap"}. Pending ads: {listingQuota.pendingListingCount ?? pendingCount} / {listingQuota.pendingListingLimit ?? "No cap"}.</p>
        {listingQuota.resetsAt ? <p className="text-sm text-[var(--muted)]">Quota resets: {new Date(listingQuota.resetsAt).toLocaleString("en-GB", { timeZone: listingQuota.resetTimezone ?? "UTC" })} ({listingQuota.resetTimezone ?? "UTC"}).</p> : null}
        {listingQuota.activeListingLimit != null && (listingQuota.activeListingCount ?? activeCount) >= listingQuota.activeListingLimit ? <p className="text-sm font-semibold">Active ad limit reached. Next action: pause, mark sold, or remove an active ad before submitting another ad in this quota pool.</p> : null}
        {listingQuota.pendingListingLimit != null && (listingQuota.pendingListingCount ?? pendingCount) >= listingQuota.pendingListingLimit ? <p className="text-sm font-semibold">Pending ad limit reached. Next action: wait for moderation or remove an unneeded pending ad in this quota pool.</p> : null}
        {!paidActionsEnabled ? <p className="text-sm text-[var(--muted)]">Free pilot: paid listing checkout, top-ups and boost purchases are hidden. Existing payment requests remain visible; contact support about an approved ad waiting for payment.</p> : null}
      </section>
      <SellerDashboardEvents accessToken={accessToken} />

      <SellerRequestedDocuments profile={sellerProfileEnvelope.sellerProfile} returnTo="/my-listings" />

      <section id="seller-listings" className="grid gap-3">
        <Link href="/my-listings/analytics" className="action-primary w-fit px-4 py-2 font-bold"><T>Listing performance</T></Link>
        <div className="panel seller-listings-overview">
          <div>
            <p className="section-eyebrow"><T>Your ads</T></p>
            <h2 className="seller-listings-overview__title">
              <T>Listings inventory</T>
            </h2>
          </div>
          <div className="seller-listings-overview__chips">
            <span className="seller-listings-overview__chip">
              {listings.length} listings
            </span>
            <span className="seller-listings-overview__chip">
              {activeCount} active
            </span>
            <span className="seller-listings-overview__chip">
              {boostedCount} boosted
            </span>
          </div>
        </div>
        {listings.length ? (
          listings.map((listing) => {
            const expired = isRenewableListing(listing);
            const editable = !["Sold", "Removed", "Deleted"].includes(listing.status);
            const paymentInfo = getListingPaymentInfo(
              listing,
              latestListingFeeTransactions,
            );

            return (
              <section
                key={listing.id}
                id={`listing-${listing.id}`}
                className="panel seller-listing-row grid gap-4 md:grid-cols-[11rem_1fr_minmax(13rem,16rem)] md:items-start"
              >
                <div className="seller-listing-row__media overflow-hidden rounded-md bg-[var(--surface-strong)]">
                  <ListingImage
                    src={listing.imageUrls[0]}
                    alt={listing.title}
                    className="h-full w-full object-cover"
                  />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold leading-tight text-[var(--foreground)]">
                      {listing.title}
                    </h2>
                    <span className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] px-2 py-1 text-[11px] font-semibold">
                      {(listing.status === "Pending" || listing.status === "Approved unpaid") && listing.approvedAt ? "Approved — awaiting payment" : listing.status}
                    </span>
                    <span
                      className={`rounded-md border px-2 py-1 text-[11px] font-semibold ${paymentInfo.tone}`}
                    >
                      {paymentInfo.label}
                    </span>
                    {listing.isBoosted ? (
                      <span className="rounded-md border border-[var(--accent-strong)] bg-[var(--accent-soft)] px-2 py-1 text-[11px] font-semibold text-[var(--accent-strong)]">
                        {listing.boostLabel ?? "Boosted"}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-sm text-[var(--muted)]">
                    {listing.priceLabel} / {listing.location}
                  </p>
                  <Quality title={listing.title} description={listing.description} price={listing.priceValue} location={listing.location} photos={listing.imageUrls.length} details={!attributeError(qualityCategories.find(c=>c.slug===listing.categorySlug)?.schema??[], listing.attributes)}/>
                  <p className="mt-2 text-sm font-medium text-[var(--muted)]">
                    Listing payment: {paymentInfo.detail}
                  </p>
                  {listing.status === "Pending" ? (
                    <div className="mt-2 rounded-md border border-[var(--line)] bg-[var(--surface-strong)] px-3 py-2 text-sm font-medium text-[var(--muted)]">
                      Submitted
                      {listing.submittedAt
                        ? ` on ${formatReviewDate(listing.submittedAt)}`
                        : ""}. {listing.approvedAt ? (paidActionsEnabled ? "Approved. Complete the listing payment to activate your ad." : "Approved but blocked by an unpaid request. Payments are unavailable during the free pilot; contact support. Your ad is not public.") : "Waiting for admin review. No payment is due. Check seller updates for the decision."}
                    </div>
                  ) : null}
                  {listing.status === "Approved unpaid" ? (
                    <p className="mt-2 rounded-md border border-[var(--line)] px-3 py-2 text-sm">
                      Approved. Your listing stays private until payment is confirmed.
                    </p>
                  ) : null}
                  {listing.appealed && listing.status === "Pending" && <p className="mt-2 text-sm font-semibold">Appeal under review</p>}
                  {listing.status === "Rejected" ? (
                    <div className="mt-2 rounded-md border border-[rgba(217,93,57,0.24)] bg-[var(--brand-soft)] px-3 py-2 text-sm text-[var(--brand-strong)]">
                      <p className="font-semibold">Rejected by moderation</p>
                      <p className="mt-1">{listing.appealed?"Appeal reviewed. ":""}Edit your ad to address the feedback and resubmit for review.</p>
                      {!listing.appealed && listing.reviewedAt && <Appeal id={listing.id} version={listing.reviewedAt}/>}
                      <p className="mt-1">
                        {listing.rejectionReason ??
                          "This listing needs updates before it can be approved."}
                      </p>
                      {listing.reviewedAt ? (
                        <p className="mt-1 text-xs font-semibold text-[var(--muted)]">
                          Reviewed on {formatReviewDate(listing.reviewedAt)}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                  {listing.reviewedAt &&
                  listing.status !== "Rejected" &&
                  listing.status !== "Draft" ? (
                    <p className="mt-2 text-xs font-semibold text-[var(--muted)]">
                      Reviewed on {formatReviewDate(listing.reviewedAt)}
                    </p>
                  ) : null}
                  <div className="mt-3 grid gap-2 sm:grid-cols-4">
                    {[
                      ["Views", listing.viewCountValue.toLocaleString()],
                      ["Saves", listing.saveCount.toLocaleString()],
                      ["Inquiries", listing.chatCount.toLocaleString()],
                      ["Conversion", `${listing.conversionRate}%`],
                    ].map(([label, value]) => (
                      <div
                        key={label}
                        className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] px-3 py-2"
                      >
                        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">
                          {label}
                        </p>
                        <p className="mt-1 text-sm font-semibold">{value}</p>
                      </div>
                    ))}
                  </div>
                  {listing.isBoosted ? (
                    <p className="mt-2 text-sm font-semibold text-[var(--success)]">
                      Boost active: {listing.boostLabel}
                      {listing.boostEndsLabel
                        ? ` / ${listing.boostEndsLabel}`
                        : ""}
                      <span className="block text-xs text-[var(--muted)]">
                        {listing.boostedViewCount.toLocaleString()} boosted
                        views / {listing.boostedInquiryCount.toLocaleString()}{" "}
                        boosted inquiries / {listing.boostConversionRate}% boost
                        conversion
                      </span>
                    </p>
                  ) : null}
                  <p className="mt-2 line-clamp-2 text-sm text-[var(--muted)]">
                    {listing.description}
                  </p>
                  {listing.status === "Draft" ? <p className="mt-2 text-sm">Not public: this is a draft. Next action: finish editing and submit for approval.</p> : null}
                  {listing.status === "Active" && listing.expiresAt && !expired ? (
                    <p className="mt-2 text-sm">Expires {formatReviewDate(listing.expiresAt)}</p>
                  ) : null}
                  {expired || listing.status === "Paused" ? (
                    <p className="mt-2 text-sm">
                      {expired ? "This ad has expired. Renew it to start a new term after approval." : "Your ad is paused. Resubmit it for review when you are ready."} Current category limits and fees apply. No payment is taken on submission.
                    </p>
                  ) : null}
                  {["Removed", "Deleted", "Sold"].includes(listing.status) ? <p className="mt-2 text-sm">Not public: this ad is {listing.status.toLowerCase()}. Create a new ad for another available item; contact support if this status is incorrect.</p> : null}
                </div>
                <div className="grid gap-2 seller-listing-row__actions">
                  {listing.status === "Active" && !expired ? (
                    <Link href={`/listings/${listing.id}`} className="action-secondary px-3 py-2 text-center text-sm font-semibold">
                      View ad
                    </Link>
                  ) : null}
                  {editable ? (
                    <Link href={`/listings/${listing.id}/edit`} className="action-secondary px-3 py-2 text-center text-sm font-semibold">
                      {listing.status === "Rejected" ? "Edit and resubmit" : listing.status === "Draft" ? "Finish draft" : "Edit ad"}
                    </Link>
                  ) : null}
                  {expired || listing.status === "Paused" ? (
                    <form action={updateListingStatusAction}>
                      <input type="hidden" name="listingId" value={listing.id} />
                      <input type="hidden" name="status" value={expired ? "RENEW" : "RESUBMIT"} />
                      <button className="action-primary w-full px-3 py-2 text-sm font-semibold">
                        {expired ? "Renew for review" : "Resubmit for review"}
                      </button>
                    </form>
                  ) : null}
                  {paidActionsEnabled && (listing.status === "Pending" || listing.status === "Approved unpaid") && listing.approvedAt && listing.listingPaymentMode === "PAID" ? (
                    <Link
                      href={`/listings/${listing.id}/checkout`}
                      className="action-primary px-3 py-2 text-center text-sm font-semibold"
                    >
                      View payment request
                    </Link>
                  ) : null}
                  {paidActionsEnabled && listing.status === "Active" && !expired && !listing.isBoosted ? (
                    (() => {
                      const existing = history.find(
                        (b) =>
                          b.listingId === listing.id &&
                          b.status === "SCHEDULED" &&
                          (b.transaction?.status === "SUCCEEDED" ||
                            b.transaction?.status === "PENDING"),
                      );
                      if (existing)
                        return (
                          <Link
                            className="block rounded-xl border border-violet-400/40 bg-violet-400/10 p-4 text-sm"
                            href={"/boosts/" + existing.id + "/checkout"}
                          >
                            <strong className="block">
                              {existing.package?.name}
                            </strong>
                            {existing.transaction?.status === "PENDING"
                              ? "Resume checkout"
                              : Date.parse(existing.startsAt) > campaignTime
                                ? "Paid - scheduled"
                                : "Paid - waiting for a slot"}
                          </Link>
                        );
                      const availablePackages = getAvailablePackages(
                        boostPackages,
                        listing,
                      );

                      return availablePackages.length ? (
                        <BoostPicker
                          listingId={listing.id}
                          title={listing.title}
                          packages={availablePackages}
                          balance={Number(wallet.balance)}
                          currency={wallet.currency}
                        />
                      ) : (
                        <div className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] px-3 py-2 text-sm font-medium text-[var(--muted)]">
                          No boost package for this category
                        </div>
                      );
                    })()
                  ) : listing.isBoosted ? (
                    <div className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] px-3 py-2 text-sm font-semibold text-[var(--success)]">
                      Active boost
                      {listing.boostEndsLabel ? (
                        <span className="block text-xs text-[var(--muted)]">
                          {listing.boostEndsLabel}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                  {listing.status === "Active" ||
                  listing.status === "Paused" || expired ? (
                    <div className="grid gap-2 sm:grid-cols-3">
                      <form action={updateListingStatusAction}>
                        <input
                          type="hidden"
                          name="listingId"
                          value={listing.id}
                        />
                        <input type="hidden" name="status" value="SOLD" />
                        <button className="w-full rounded-md border border-[var(--line)] bg-white px-3 py-2 text-sm font-medium">
                          Sold
                        </button>
                      </form>
                      {listing.status === "Active" && !expired ? (
                        <form action={updateListingStatusAction}>
                          <input
                            type="hidden"
                            name="listingId"
                            value={listing.id}
                          />
                          <input type="hidden" name="status" value="PAUSED" />
                          <button className="w-full rounded-md border border-[var(--line)] bg-white px-3 py-2 text-sm font-medium">
                            <T>Pause</T>
                          </button>
                        </form>
                      ) : null}
                      <form action={updateListingStatusAction}>
                        <input
                          type="hidden"
                          name="listingId"
                          value={listing.id}
                        />
                        <input type="hidden" name="status" value="REMOVED" />
                        <button className="w-full rounded-md border border-red-300 bg-white px-3 py-2 text-sm font-medium text-red-700">
                          <T>Remove</T>
                        </button>
                      </form>
                    </div>
                  ) : null}
                  <details>
                    <summary className="cursor-pointer text-center text-sm font-medium text-red-700">Delete</summary>
                    <form action={deleteListingAction}>
                    <input type="hidden" name="listingId" value={listing.id} />
                    <button className="w-full rounded-md border border-red-300 bg-white px-3 py-2 text-sm font-medium text-red-700">
                      Confirm deletion
                    </button>
                    </form>
                  </details>
                </div>
              </section>
            );
          })
        ) : (
          <div className="panel seller-listings-empty">
            <h2 className="text-lg font-semibold">No listings yet.</h2>
            <p className="mt-2 text-sm text-[var(--muted)]">
              Create your first listing to start appearing in marketplace search
              after review.
            </p>
          </div>
        )}
      </section>

      <div className="seller-dashboard-support-grid">
        <SellerWalletBalance boostPackages={boostPackages} wallet={wallet} />
        <SellerListingPaymentStatus
          listingFeeTransactions={latestListingFeeTransactions}
          listings={listings}
        />
      </div>

      <div id="seller-feedback">
      {receivedReviews ? <SellerRatingsAndReviews
        ratingSummary={ratingSummary}
        reviews={receivedReviews}
      /> : <section className="panel"><h2 className="text-xl font-bold">Customer feedback</h2><p className="mt-2 text-sm">Feedback is temporarily unavailable. Refresh to try again; your existing reviews have not been removed.</p></section>}
      </div>

      {paidActionsEnabled ? <SellerBoostOptions
        boostPackages={boostPackages}
        listings={listings}
        wallet={wallet}
      /> : null}
    </div>
  );
}
