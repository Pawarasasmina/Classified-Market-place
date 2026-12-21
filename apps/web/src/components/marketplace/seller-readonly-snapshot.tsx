import Link from "next/link";
import { fetchMyListings, fetchMyWallet, fetchMyTransactions, fetchMyListingQuota, fetchSellerRatingSummary, fetchReceivedSellerRatings } from "@/lib/marketplace-api";

export async function SellerReadonlySnapshot({ accessToken, sellerId }: { accessToken: string; sellerId: string }) {
  const [listings, wallet, transactions, quota, feedback, reviews] = await Promise.all([
    fetchMyListings(accessToken).catch(() => null),
    fetchMyWallet(accessToken).catch(() => null),
    fetchMyTransactions(accessToken, { take: 12 }).catch(() => null),
    fetchMyListingQuota(accessToken).catch(() => null),
    fetchSellerRatingSummary(sellerId).catch(() => null),
    fetchReceivedSellerRatings(accessToken).catch(() => null),
  ]);
  return <section className="panel grid gap-4" aria-label="Seller history while access is restricted">
    <h2 className="text-xl font-bold">Your seller history</h2>
    <p className="text-sm text-[var(--muted)]">Posting and paid actions require seller approval. Existing records remain available for review while you resolve the account status above.</p>
    <div className="grid gap-3 sm:grid-cols-3">
      <p>Wallet balance: {wallet ? `${wallet.currency} ${Number(wallet.balance).toLocaleString()}` : "Temporarily unavailable"}</p>
      <p>Free listing balance: {quota ? `${quota.freeListingRemaining} / ${quota.freeListingAllowance}` : "Temporarily unavailable"}</p>
      <p>Feedback: {feedback ? `${feedback.averageRating ?? "New"} / 5; ${feedback.ratingCount} ratings, ${feedback.reviewCount} reviews` : "Temporarily unavailable"}</p>
    </div>
    <div className="grid gap-2">
      <h3 className="font-semibold">Ads and existing boosts</h3>
      {listings?.map((listing) => <article key={listing.id} id={`listing-${listing.id}`} className="rounded-md border border-[var(--line)] p-3 text-sm">
        <p className="font-semibold">{listing.title} — {listing.status}</p>
        <p>Seller access is restricted. Resolve seller approval before submitting or promoting this ad.</p>
        {listing.rejectionReason ? <p>Moderation reason: {listing.rejectionReason}</p> : null}
        {listing.isBoosted ? <p>Existing boost: {listing.boostLabel ?? "Boosted"}{listing.boostEndsLabel ? ` / ${listing.boostEndsLabel}` : ""}</p> : null}
      </article>)}
      {listings === null ? <p>Ads are temporarily unavailable.</p> : listings.length === 0 ? <p>No ads yet.</p> : null}
    </div>
    <div className="grid gap-2">
      <h3 id="seller-feedback" className="font-semibold">Recent customer feedback</h3>
      {reviews?.slice(0, 5).map((review) => <p key={review.id} className="text-sm">{review.stars} / 5{review.review ? ` — ${review.review}` : ""}{review.reviewStatus ? ` (${review.reviewStatus.toLowerCase()})` : ""}</p>)}
      {reviews === null ? <p>Reviews are temporarily unavailable.</p> : reviews.length === 0 ? <p>No feedback yet.</p> : null}
    </div>
    <div className="grid gap-2">
      <h3 className="font-semibold">Recent payment requests and transactions</h3>
      {transactions?.map((transaction) => <p key={transaction.id} className="text-sm">{transaction.typeLabel}: {transaction.amountLabel} — {transaction.statusLabel}</p>)}
      {transactions === null ? <p>Transactions are temporarily unavailable.</p> : transactions.length === 0 ? <p>No transactions yet.</p> : null}
      <Link href="/transactions" className="action-secondary w-fit px-3 py-2 text-sm">Full transaction history</Link>
    </div>
  </section>;
}
