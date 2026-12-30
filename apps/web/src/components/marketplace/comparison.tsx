"use client";
import Link from "next/link";
import { useSyncExternalStore, useState } from "react";
import type { MarketplaceListing } from "@/lib/marketplace";
import { ListingImage } from "./listing-image";
import { T, useTranslate } from "./language";
const key = "market-compare-v1";
let fallback: string | undefined;
function read() {
  try {
    return fallback ?? localStorage.getItem(key) ?? "";
  } catch {
    return fallback ?? "";
  }
}
function subscribe(fn: () => void) {
  window.addEventListener("storage", fn);
  window.addEventListener(key, fn);
  return () => {
    window.removeEventListener("storage", fn);
    window.removeEventListener(key, fn);
  };
}
function useIds() {
  return useSyncExternalStore(subscribe, read, () => "")
    .split(",")
    .filter(Boolean)
    .slice(0, 4);
}
function save(ids: string[]) {
  const value = ids.join(",");
  try {
    localStorage.setItem(key, value);
    fallback = undefined;
  } catch {
    fallback = value;
  }
  window.dispatchEvent(new Event(key));
}
function href(ids: string[]) {
  return "/compare?ids=" + encodeURIComponent(ids.join(","));
}
export function CompareLink() {
  const ids = useIds();
  return (
    <Link
      href={href(ids)}
      className="action-secondary inline-flex items-center gap-2 px-3 py-2 text-sm font-semibold"
    >
      <T>Compare</T>
      {ids.length > 0 && (
        <span className="rounded-full bg-[var(--brand)] px-2 text-white">
          {ids.length}
        </span>
      )}
    </Link>
  );
}
export function CompareButton({ id }: { id: string }) {
  const ids = useIds(),
    added = ids.includes(id),
    full = !added && ids.length >= 4;
  const t = useTranslate();
  return (
    <button
      type="button"
      aria-pressed={added}
      title={full ? t("Choose up to four listings") : undefined}
      disabled={full}
      className="my-1 inline-flex w-fit items-center gap-1 rounded-full border border-[var(--line)] px-3 py-1.5 text-xs font-bold text-[var(--brand-strong)] aria-pressed:bg-[var(--surface-strong)] disabled:opacity-50"
      onClick={(e) => {
        e.stopPropagation();
        save(added ? ids.filter((a) => a !== id) : [...ids, id]);
      }}
    >
      {added ? "✓ " : "＋ "}
      {t(added ? "Added" : "Compare")}
      {full ? " (4/4)" : ""}
    </button>
  );
}
export function Comparison({
  items,
  requested,
}: {
  items: MarketplaceListing[];
  requested: string[];
}) {
  const [different, setDifferent] = useState(false);
  const t = useTranslate();
  const ids = useIds();
  const keys = [
    ...new Set(items.flatMap((item) => Object.keys(item.attributes))),
  ].filter((k) => !k.startsWith("__"));
  const rows: [string, (ad: MarketplaceListing) => string][] = [
    ["Price", (ad) => ad.priceLabel],
    ["Category", (ad) => t(ad.subcategory)],
    ["Location", (ad) => ad.location],
    ["Condition", (ad) => ad.condition],
    ["Seller", (ad) => ad.sellerDisplayName ?? "—"],
    ...keys
      .filter((k) => k !== "condition")
      .map((k): [string, (ad: MarketplaceListing) => string] => [
        k.replace(/([A-Z])/g, " $1"),
        (ad) => String(ad.attributes[k] ?? "—"),
      ]),
  ];
  return (
    <div className="page grid min-w-0 gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold">
            <T>Compare listings</T>
          </h1>
          <p className="mt-1 text-[var(--muted)]">
            <T>Choose up to four listings</T>
          </p>
        </div>
        <Link className="action-primary px-4 py-2 font-semibold" href="/search">
          <T>Search</T>
        </Link>
      </header>
      {!requested.length && ids.length > 0 && (
        <Link className="underline" href={href(ids)}>
          <T>Compare</T> ({ids.length})
        </Link>
      )}
      {requested.length > items.length && (
        <p role="status">
          <T>Some listings are no longer available.</T>
        </p>
      )}
      {requested.length > 0 && (
        <div className="flex flex-wrap justify-between gap-3 text-sm font-semibold">
          <label>
            <input
              type="checkbox"
              checked={different}
              onChange={(e) => setDifferent(e.target.checked)}
            />{" "}
            <T>Differences only</T>
          </label>
          <Link href="/compare" onClick={() => save([])}>
            <T>Clear all</T>
          </Link>
        </div>
      )}
      {items.length > 0 && (
        <div className="panel min-w-0 overflow-x-auto" tabIndex={0}>
          <table className="w-full border-separate border-spacing-0 text-start text-sm">
            <thead>
              <tr>
                <th className="sticky start-0 z-10 bg-[var(--surface)] p-3">
                  {items.length}/4
                </th>
                {items.map((item) => (
                  <th
                    className="min-w-52 max-w-80 p-3 text-start align-top"
                    key={item.id}
                  >
                    <Link href={"/listings/" + item.id}>
                      <ListingImage
                        className="mb-3 h-36 w-full rounded-xl object-cover"
                        src={item.imageUrl}
                        alt=""
                      />
                      <bdi>{item.title}</bdi>
                    </Link>
                    <Link
                      className="mt-3 block text-xs text-[var(--brand-strong)]"
                      href={href(requested.filter((i) => i !== item.id))}
                      onClick={() => save(ids.filter((i) => i !== item.id))}
                    >
                      <T>Remove</T>
                    </Link>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(([name, get], i) => {
                const values = items.map(get),
                  diff = new Set(values).size > 1;
                if (different && !diff) return null;
                return (
                  <tr
                    key={i}
                    className={diff ? "bg-[var(--surface-strong)]" : ""}
                  >
                    <th
                      scope="row"
                      className="sticky start-0 max-w-36 break-words border-t border-[var(--line)] bg-[var(--surface)] p-3 text-start capitalize"
                    >
                      {t(name)}
                    </th>
                    {values.map((v, n) => (
                      <td
                        className="max-w-72 break-words border-t border-[var(--line)] p-4"
                        key={n}
                      >
                        <bdi>{v}</bdi>
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
