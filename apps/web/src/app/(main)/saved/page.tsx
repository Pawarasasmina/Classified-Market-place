import { ListingCard } from "@/components/marketplace/listing-card";
import { requireSessionContext } from "@/lib/auth-dal";
import { fetchMySavedListings, fetchSavedSearches } from "@/lib/marketplace-api";

import { SavedSearches } from "@/components/marketplace/saved-searches";

export default async function SavedPage() {
  const { accessToken, user } = await requireSessionContext("/saved");
  const [savedListings, searches] = await Promise.all([
    fetchMySavedListings(accessToken),
    fetchSavedSearches(accessToken).catch(() => null),
  ]);

  return (
    <div className="page">
      <div className="grid gap-8 xl:grid-cols-[0.68fr_0.32fr]">
        <div>
          <p className="section-eyebrow">Saved items</p>
          <h1 className="mt-3 text-3xl font-black text-[var(--foreground)]">
            A personal shortlist for listings worth revisiting.
          </h1>
          <p className="mt-4 max-w-3xl text-base leading-8 text-[var(--muted)]">
            Keep a focused view of the listings and searches you want to compare
            before reaching out to sellers.
          </p>

          {savedListings.length ? (
            <div className="mt-8 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
              {savedListings.map((listing) => (
                <ListingCard key={listing.id} listing={listing} compact />
              ))}
            </div>
          ) : (
            <div className="panel mt-8">
              <h2 className="text-xl font-black">No saved listings yet.</h2>
              <p className="mt-2 text-sm leading-7 text-[var(--muted)]">
                Save active listings from their detail page to build a shortlist
                you can compare later.
              </p>
            </div>
          )}
        </div>

        <aside className="space-y-5">
          <SavedSearches searches={searches} verified={user.emailVerified} />

          <div className="panel-dark p-6">
            <p className="section-eyebrow">Smart shortlist</p>
            <p className="mt-4 text-sm leading-7 text-[#d7d9ea]">
              Use saved searches to keep common buying missions close at hand,
              then move quickly into fresh matching inventory.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
