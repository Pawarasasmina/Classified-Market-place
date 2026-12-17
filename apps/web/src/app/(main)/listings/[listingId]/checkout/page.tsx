import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSessionContext } from "@/lib/auth-dal";
import {
  fetchMyListing,
  fetchMyTransactions,
  fetchTransaction,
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
  const [listing, transactionFromParams, listingTransactions] =
    await Promise.all([
      fetchMyListing(accessToken, params.listingId),
      searchParams.transactionId
        ? fetchTransaction(accessToken, searchParams.transactionId).catch(
            () => null,
          )
        : Promise.resolve(null),
      fetchMyTransactions(accessToken, {
        listingId: params.listingId,
        take: 10,
        type: "LISTING_FEE",
      }),
    ]);
  if (!listing) notFound();
  const transaction =
    (transactionFromParams?.listingId === listing.id && transactionFromParams.type === "LISTING_FEE"
      ? transactionFromParams : undefined) ??
    listingTransactions.find((item) => item.status === "PENDING") ??
    listingTransactions[0];
  const status = transaction?.status;
  const copy = transaction ? getStatusCopy(status) : {
    eyebrow: "Listing payment",
    title: "No payment requested",
    body: "Check My listings for the latest review status.",
  };
  const awaiting = listing.status === "Approved unpaid" && status === "PENDING";
  const checkoutUrl = awaiting && transaction?.provider && transaction.provider !== "dev"
    ? transaction.checkoutUrl : undefined;

  return (
    <div className="page max-w-4xl">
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
          <a href={checkoutUrl} className="action-primary inline-block px-4 py-3 text-sm font-black">
            Pay listing fee
          </a>
        ) : (
          <p className="text-sm leading-6 text-[var(--muted)]">
            {awaiting
              ? "Online payment is unavailable. Your approved listing stays private until payment is confirmed."
              : "No checkout is available for this request."}
          </p>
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
