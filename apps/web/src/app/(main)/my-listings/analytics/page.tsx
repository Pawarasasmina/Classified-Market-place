import Link from "next/link";
import { requireSessionContext } from "@/lib/auth-dal";
import { apiRequest } from "@/lib/marketplace-api";
import { MetricsFilter } from "@/components/marketplace/metrics-filter";
import { T } from "@/components/marketplace/language";
import { fetchMyListings } from "@/lib/marketplace-api";
const labels = {
  views: "Views",
  saves: "Saves",
  inquiries: "Inquiries",
  offers: "Offers",
  boostViews: "Boosted views",
};
const keys = Object.keys(labels) as (keyof typeof labels)[];
type Totals = Record<keyof typeof labels, number>;
type Stats = {
  current: Totals;
  previous: Totals;
  days: number;
  rows: (Totals & { day: string })[];
};
export default async function Analytics({
  searchParams,
}: {
  searchParams: Promise<{ days?: string; listing?: string }>;
}) {
  const { accessToken } = await requireSessionContext("/my-listings/analytics");
  const { listing, days } = await searchParams;
  const [ads, stats] = await Promise.all([
    fetchMyListings(accessToken),
    apiRequest<Stats>("/listing-insights/seller-stats", {
      accessToken,
      searchParams: { days, listing: listing || undefined },
    }).catch(() => null),
  ]);
  const max = Math.max(1, ...(stats?.rows.map((r) => r.views) ?? []));
  return (
    <div className="page grid min-w-0 gap-5">
      <Link
        className="text-sm font-bold text-[var(--brand-strong)]"
        href="/my-listings"
      >
        <T>My listings</T>
      </Link>
      <h1 className="text-3xl font-bold">
        <T>Listing performance</T>
      </h1>
      <MetricsFilter days={stats?.days ?? 30} ads={ads} listing={listing} />
      {!stats ? (
        <p role="alert">
          Metrics unavailable. Choose another listing or try again.
        </p>
      ) : (
        <>
          <div className="metrics-grid">
            {keys.map((key) => {
              const change = stats.current[key] - stats.previous[key];
              return (
                <article key={key}>
                  <T>{labels[key]}</T>
                  <strong>{stats.current[key]}</strong>
                  <span className="text-xs text-[var(--muted)]">
                    {change > 0 ? "+" : ""}
                    {change} vs previous {stats.days} days
                  </span>
                </article>
              );
            })}
          </div>
          <section className="panel grid min-w-0 gap-4 p-5">
            <h2 className="text-lg font-bold">
              <T>Views</T> · UTC
            </h2>
            <div dir="ltr">
              <div className="flex h-36 items-end gap-px border-b border-[var(--line)]">
                {stats.rows.map((r) => (
                  <div
                    title={r.day + " · " + r.views}
                    key={r.day}
                    className="flex-1 rounded-t-sm bg-[var(--brand)]"
                    style={{ height: (100 * r.views) / max + "%" }}
                  />
                ))}
              </div>
              <div className="mt-2 flex justify-between text-xs">
                <span>{stats.rows[0].day}</span>
                <span>{stats.rows.at(-1)?.day}</span>
              </div>
            </div>
            <p className="text-sm">
              {stats.current.views
                ? (
                    (100 * stats.current.inquiries) /
                    stats.current.views
                  ).toFixed(1)
                : "—"}{" "}
              inquiries per 100 views. Inquiries count new conversations. Saves
              count bookmarks still held. Today is partial.
            </p>
            <details>
              <summary className="cursor-pointer font-bold">
                <T>Details</T>
              </summary>
              <div className="max-h-96 overflow-auto">
                <table className="metrics-table">
                  <thead>
                    <tr>
                      <th>UTC</th>
                      {keys.map((k) => (
                        <th key={k}>
                          <T>{labels[k]}</T>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {stats.rows
                      .slice()
                      .reverse()
                      .map((r) => (
                        <tr key={r.day}>
                          <th scope="row">{r.day}</th>
                          {keys.map((k) => (
                            <td key={k}>{r[k]}</td>
                          ))}
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </details>
          </section>
        </>
      )}
    </div>
  );
}
