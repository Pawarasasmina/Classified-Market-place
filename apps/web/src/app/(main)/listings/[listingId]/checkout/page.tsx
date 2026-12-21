import Link from "next/link";
import { notFound } from "next/navigation";
import { arePaidSellerActionsEnabled } from "@/lib/seller-pilot";
import { completeListingPaymentAction } from "@/app/(main)/actions";
import { requireSessionContext } from "@/lib/auth-dal";
import {
  fetchMyListing,
  fetchTransaction,
  fetchListingFeeDecision,
} from "@/lib/marketplace-api";
import { type ApiTransactionStatus } from "@/lib/marketplace";

type ListingCheckoutPageProps = {
  params: Promise<{
    listingId: string;
  }>;
  searchParams: Promise<{
    status?: ApiTransactionStatus;
    transactionId?: string;
    providerRef?: string;
    message?: string;
  }>;
};

function getStatusCopy(status: ApiTransactionStatus | undefined) {
  switch (status) {
    case "SUCCEEDED":
      return {
        eyebrow: "Payment complete",
        title: "Listing fee paid",
        body: "Payment has been confirmed. Check the current listing status below.",
      };
    case "FAILED":
      return {
        eyebrow: "Payment failed",
        title: "Listing fee payment failed",
        body: "Payment failed. Your listing remains private.",
      };
    case "CANCELLED":
      return {
        eyebrow: "Payment cancelled",
        title: "Listing checkout was cancelled",
        body: "No listing fee was collected. Your listing remains private.",
      };
    case "REFUNDED":
      return {
        eyebrow: "Payment refunded",
        title: "Listing fee refunded",
        body: "This listing fee transaction has been marked as refunded.",
      };
    default:
      return {
        eyebrow: "Payment pending",
        title: "Complete listing fee",
        body: "Your free listing balance has been used, so this listing needs a one-time listing fee before it can be treated as paid.",
      };
  }
}

export default async function ListingCheckoutPage(
  props: ListingCheckoutPageProps,
) {
  const params = await props.params;
  const searchParams = await props.searchParams;
  const { accessToken } = await requireSessionContext(
    `/listings/${params.listingId}/checkout`,
  );
  const [listing, decision] = await Promise.all([
    fetchMyListing(accessToken, params.listingId),
    fetchListingFeeDecision(accessToken, params.listingId),
  ]);
  if (!listing) notFound();
  const receipt = decision.transactionId
    ? await fetchTransaction(accessToken, decision.transactionId)
    : null;
  const transaction =
    receipt?.listingId === listing.id && receipt.type === "LISTING_FEE"
      ? receipt
      : null;
  const status = transaction?.status;
  const copy =
    decision.status === "AWAITING_APPROVAL"
      ? {
          eyebrow: "Awaiting approval",
          title: "No payment due yet",
          body: "Your listing is under admin review. You will only be asked to pay if it is approved and a fee applies.",
        }
      : decision.status === "FREE" || decision.status === "REJECTED"
        ? {
            eyebrow: "No payment required",
            title:
              decision.status === "REJECTED"
                ? "Listing rejected, no fee"
                : "Free listing approved",
            body: "No checkout is required for this listing.",
          }
        : getStatusCopy(status);
  const canPay = arePaidSellerActionsEnabled() && decision.requiresCheckout;
  const checkoutUrl =
    canPay &&
    transaction?.provider &&
    !["dev", "wallet"].includes(transaction.provider)
      ? transaction.checkoutUrl
      : undefined;

  return (
    <div className="page max-w-4xl">
      {searchParams.message ? (
        <p role="alert" className="panel mb-4 text-sm text-red-700">
          {searchParams.message}
        </p>
      ) : null}
      <section className="panel-dark p-6 sm:p-8">
        <p className="section-eyebrow">{copy.eyebrow}</p>
        <h1 className="mt-3 text-3xl font-black text-white">{copy.title}</h1>
        <p className="mt-3 max-w-2xl text-sm leading-7 text-[#d7d9ea]">
          {copy.body}
        </p>
      </section>

      <section className="mt-6 grid gap-4 sm:grid-cols-2">
        <div className="panel">
          <p className="text-sm text-[var(--muted)]">Listing</p>
          <p className="mt-2 text-lg font-black">
            {listing?.title ?? params.listingId}
          </p>
          <p className="mt-1 text-sm text-[var(--muted)]">
            {listing?.status ?? "Pending"}
          </p>
        </div>
        <div className="panel">
          <p className="text-sm text-[var(--muted)]">Listing fee</p>
          <p className="mt-2 text-lg font-black">
            {transaction?.amountLabel ?? "No payment due"}
          </p>
          <p className="mt-1 text-sm text-[var(--muted)]">
            {transaction?.statusLabel ?? "No request"}
          </p>
        </div>
      </section>

      <section className="mt-6 panel">
        {checkoutUrl ? (
          <a
            href={checkoutUrl}
            className="action-primary inline-block px-4 py-3 text-sm font-black"
          >
            Pay listing fee
          </a>
        ) : canPay && decision.availableMethods.includes("WALLET") ? (
          <form action={completeListingPaymentAction} className="grid gap-4">
            <input type="hidden" name="listingId" value={params.listingId} />
            <input
              type="hidden"
              name="returnTo"
              value={`/listings/${params.listingId}/checkout`}
            />
            <div>
              <p className="text-sm font-black uppercase tracking-wide text-[var(--muted)]">
                Pay from wallet
              </p>
              <p className="mt-2 text-sm leading-6 text-[var(--muted)]">
                Your wallet is charged only for this approved listing.
                Successful payment activates it. Gateway checkout is currently
                unavailable.
              </p>
            </div>
            <button className="action-primary w-full px-4 py-3 text-sm font-black sm:w-fit">
              Pay listing fee
            </button>
          </form>
        ) : (
          <div>
            <p className="text-sm font-black uppercase tracking-wide text-[var(--muted)]">
              Checkout status
            </p>
            <p className="mt-2 text-sm leading-6 text-[var(--muted)]">
              {!arePaidSellerActionsEnabled() && decision.requiresCheckout
                ? "Payments are unavailable during the free pilot. This approved ad remains private until its payment requirement is resolved; contact support."
                : canPay
                  ? "Online checkout is unavailable. Your listing remains private until payment is confirmed."
                  : "No pending payment action is required for this listing."}
            </p>
          </div>
        )}
      </section>

      <div className="mt-6 flex flex-wrap gap-3">
        {listing?.status === "Active" ? (
          <Link
            href={`/listings/${params.listingId}`}
            className="action-primary px-4 py-3 text-sm font-black"
          >
            View listing
          </Link>
        ) : null}
        <Link
          href="/transactions?type=LISTING_FEE"
          className="action-secondary px-4 py-3 text-sm font-black"
        >
          Listing payments
        </Link>
        <Link
          href="/my-listings"
          className="action-secondary px-4 py-3 text-sm font-black"
        >
          My listings
        </Link>
      </div>
    </div>
  );
}
