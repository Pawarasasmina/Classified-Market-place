"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { changeSearch, saveSearch } from "@/app/(main)/saved/actions";
import { describeSearch, type SavedSearch, type SearchCriteria, type SearchChannels } from "@/lib/saved-searches";

export function SaveSearchButton({ criteria }: { criteria: SearchCriteria }) {
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState<string | null>();
  if (!describeSearch(criteria).label) return null;
  if (saved) return <Link className="action-secondary px-4 py-2 text-sm" href={"/saved#search-" + saved}>Saved · Manage alerts</Link>;
  return (
    <div>
      <button className="action-secondary px-4 py-2 text-sm font-bold" type="button" disabled={pending}
        onClick={() => start(async () => setSaved(await saveSearch(criteria)))}>
        {pending ? "Saving…" : "Save search"}
      </button>
      {saved === null && <p role="alert" className="mt-2 text-sm">Couldn’t save this search. Try again.</p>}
    </div>
  );
}

function SearchRow({ search, verified }: { search: SavedSearch; verified: boolean }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState(false);
  const { href, label } = describeSearch(search.criteria);
  const { inApp, email, priceDrops } = search;
  const subscribed = inApp || email;
  function update(next: SearchChannels | null) {
    setError(false);
    start(async () => setError(!(await changeSearch(search.id, next))));
  }
  return (
    <article className="scroll-mt-28 border-t border-[var(--line)] py-5 text-sm" id={"search-" + search.id}>
      <Link href={href} className="break-words font-bold leading-6 text-[var(--brand)] hover:underline">{label}</Link>
      <fieldset disabled={pending} className="mt-3 flex flex-wrap gap-3">
        <legend className="mb-2 text-xs text-[var(--muted)]">{subscribed ? "New match alerts" : "Alerts off"}</legend>
        {([["inApp", "In-app"], ["email", "Email"], ["priceDrops", "Price drops"]] as const).map(([key, name]) => (
          <label className="flex items-center gap-1.5" key={key}>
            <input type="checkbox" className="accent-[var(--brand)]" checked={search[key]}
              disabled={(key === "email" && !verified && !email) || (key === "priceDrops" && !subscribed)}
              onChange={() => update({ inApp, email, priceDrops, [key]: !search[key] })} />
            {name}
          </label>
        ))}
        <div className="flex w-full justify-between gap-3 font-semibold">
          <button type="button" onClick={() => update({ inApp: !subscribed, email: false, priceDrops })}>
            {subscribed ? "Unsubscribe" : "Resume in-app alerts"}
          </button>
          <button type="button" className="text-[var(--muted)]" onClick={() => update(null)}>Remove</button>
        </div>
      </fieldset>
      <p role="status" className="mt-1 text-xs">{pending ? "Updating…" : error ? "Couldn’t update this search. Try again." : ""}</p>
    </article>
  );
}

export function SavedSearches({ searches, verified }: { searches: SavedSearch[] | null; verified: boolean }) {
  return (
    <section className="panel">
      <h2 className="section-eyebrow">Saved searches</h2>
      <p className="my-4 text-sm leading-6 text-[var(--muted)]">
        {searches === null ? "Saved searches are temporarily unavailable." : searches.length
          ? "Open a search to see current results. Unsubscribe to stop alerts and keep the filters."
          : "Apply filters and choose Save search to get in-app alerts for new matches."}
      </p>
      {!verified && !!searches?.length && <p className="mb-3 text-xs">Verify your email to enable email alerts.</p>}
      {searches?.map((search) => <SearchRow key={search.id} search={search} verified={verified} />)}
      <Link className="font-bold text-sm text-[var(--brand)]" href="/search">Browse listings →</Link>
    </section>
  );
}
