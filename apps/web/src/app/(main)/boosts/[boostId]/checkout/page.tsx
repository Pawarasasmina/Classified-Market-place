import Link from "next/link";
import { requireSessionContext } from "@/lib/auth-dal";
import { notFound } from "next/navigation";
import { developmentBoostAction } from "@/app/(main)/actions";
import { fetchBoostHistory } from "@/lib/marketplace-api";
import { type ApiTransactionStatus } from "@/lib/marketplace";

type BoostCheckoutPageProps = {
  params: Promise<{
    boostId: string;
  }>;
  searchParams: Promise<{
    error?: string;
    listingId?: string;
    transactionId?: string;
  }>;
};

function getStatusCopy(status: ApiTransactionStatus | undefined) {
  switch (status) {
    case "SUCCEEDED":
      return {
        eyebrow: "Payment complete",
        title: "Your boost is active",
        body: "The listing has been promoted and the transaction is available in your purchase history.",
      };
    case "FAILED":
      return {
        eyebrow: "Payment failed",
        title: "Boost payment did not complete",
        body: "The boost was not activated. You can try again from My Listings.",
      };
    case "REFUNDED":
      return {
        eyebrow: "Payment refunded",
        title: "This boost payment was refunded",
        body: "The transaction has been marked as refunded in your purchase history.",
      };
    case "CANCELLED":
      return {
        eyebrow: "Payment cancelled",
        title: "Boost checkout was cancelled",
        body: "No active boost was applied. You can start another boost any time.",
      };
    default:
      return {
        eyebrow: "Payment pending",
        title: "Boost checkout is pending",
        body: "The transaction is still being processed. Check purchase history for updates.",
      };
  }
}

export default async function BoostCheckoutPage(props: BoostCheckoutPageProps) {
  const params = await props.params;
  const searchParams = await props.searchParams;
  const { accessToken } = await requireSessionContext("/my-listings");
  const { history, now } = await fetchBoostHistory(accessToken);
  const boost = history.find(
    (row) => row.id === params.boostId,
  );
  if (!boost) notFound();
  const transaction = boost.transaction;
  const status = transaction?.status;
  const listingId = boost.listingId;
  const pending =
    status === "PENDING" &&
    boost.status === "SCHEDULED" &&
    transaction?.provider === "dev";
  const waiting = boost.status === "SCHEDULED" && status === "SUCCEEDED";
  const days = Math.round(
    (Date.parse(boost.endsAt) - Date.parse(boost.startsAt)) / 86400000,
  );
  const copy =
    boost.status === "EXPIRED"
      ? {
          eyebrow: "Campaign ended",
          title: "This promotion has ended",
          body: "View your receipt in purchase history.",
        }
      : waiting
        ? {
            eyebrow: "Payment complete",
            title:
              Date.parse(boost.startsAt) > now
                ? "Your promotion is scheduled"
                : "You're in the queue",
            body:
              "Your full " +
              days +
              "-day campaign starts when a slot is available. No further payment is needed.",
          }
        : pending
          ? {
              eyebrow: "Development gateway",
              title: "Review your promotion",
              body: "Simulate a payment outcome. No real money will be charged.",
            }
          : getStatusCopy(status);

  return (
    <div className="page max-w-4xl">
      <section className="panel-dark p-6 sm:p-8">
        <p className="section-eyebrow">{copy.eyebrow}</p>
        <h1 className="mt-3 text-3xl font-black text-white">{copy.title}</h1>
        <p className="mt-3 max-w-2xl text-sm leading-7 text-[#d7d9ea]">
          {copy.body}
        </p>
      </section>

      {searchParams.error ? (
        <p role="alert" className="mt-4 text-red-600">
          Could not confirm payment. Check purchase history before retrying.
        </p>
      ) : null}
      <section className="mt-6 grid gap-4 sm:grid-cols-2">
        <div className="panel">
          <p className="text-sm text-[var(--muted)]">
            {boost.package?.name ?? boost.placement}
          </p>
          <p className="mt-2 break-all text-lg font-black">
            {boost.listing?.title}
          </p>
          <p className="mt-2 text-sm text-[var(--muted)]">
            {boost.status === "ACTIVE"
              ? "Ends " +
                new Date(boost.endsAt).toLocaleString("en-GB", {
                  timeZone: "Asia/Dubai",
                }) +
                " GST"
              : boost.status === "SCHEDULED"
                ? days + " days"
                : boost.status}
          </p>
        </div>
        <div className="panel">
          <p className="text-sm text-[var(--muted)]">Transaction</p>
          <p className="mt-2 text-lg font-black">
            {transaction
              ? transaction.currency +
                " " +
                Number(transaction.amount).toFixed(2)
              : "Pending"}
          </p>
          <p className="mt-1 text-sm text-[var(--muted)]">
            {status ?? "Pending"}
          </p>
        </div>
      </section>

      {pending ? (
        <form
          action={developmentBoostAction}
          className="panel mt-5 flex flex-wrap gap-3"
        >
          <input type="hidden" name="boostId" value={boost.id} />
          <button
            className="action-primary px-5 py-3 font-bold"
            name="result"
            value="pay"
          >
            Confirm test payment
          </button>
          <button
            name="result"
            value="fail"
            className="action-secondary px-5 py-3"
          >
            Simulate failure
          </button>
        </form>
      ) : null}
      <div className="mt-6 flex flex-wrap gap-3">
        {listingId ? (
          <Link
            href={`/listings/${listingId}`}
            className="action-primary px-4 py-3 text-sm font-black"
          >
            View listing
          </Link>
        ) : null}
        <Link
          href="/transactions"
          className="action-secondary px-4 py-3 text-sm font-black"
        >
          Purchase history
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
