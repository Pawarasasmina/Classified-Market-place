import Link from "next/link";
import { requireSessionContext } from "@/lib/auth-dal";
import { apiRequest } from "@/lib/marketplace-api";
import { MetricsFilter } from "@/components/marketplace/metrics-filter";
import { redirect } from "next/navigation";
import { hasAdminPermission } from "@/lib/admin-permissions";
type Stats = {
  days: number;
  counts: Record<string, number>;
  signals: {
    signal: string;
    total: number;
    cleared: number;
    confirmed: number;
  }[];
  sellers: {
    sellerId: string;
    name: string;
    violations: number;
    reports: number;
    ads: number;
  }[];
};
export default async function Analytics({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  const { user, accessToken } = await requireSessionContext(
    "/admin/listings/review/analytics",
  );
  if (!hasAdminPermission(user.role, "LISTINGS_MODERATE")) redirect("/admin");
  const { days, signals, sellers, counts } = await apiRequest<Stats>(
    "/listing-insights/moderation-stats",
    { accessToken, searchParams: { days: (await searchParams).days } },
  );
  const labeled = (counts.VIOLATION ?? 0) + (counts.FALSE_ALERT ?? 0);
  return (
    <div className="page admin-dashboard grid min-w-0 gap-5">
      <Link href="/admin/listings/review" className="text-sm font-semibold">
        ← Risk review
      </Link>
      <h1 className="text-3xl font-bold">Moderation analytics</h1>
      <MetricsFilter days={days} />
      <div className="metrics-grid">
        {[
          ...new Set([
            "APPROVED",
            "REJECTED",
            "VIOLATION",
            "FALSE_ALERT",
            ...Object.keys(counts),
          ]),
        ].map((k) => (
          <article key={k}>
            <span className="text-sm capitalize">
              {k.toLowerCase().replaceAll("_", " ")}
            </span>
            <strong>{counts[k] ?? 0}</strong>
          </article>
        ))}
      </div>
      <section className="panel grid min-w-0 gap-3 p-5">
        <h2 className="text-xl font-bold">Accounts to review</h2>
        <p className="text-sm">
          Up to 20 sellers with a confirmed violation or at least two open
          reports in this period. Investigate each report before taking action.
        </p>
        {!sellers.length ? (
          <p>No matching accounts.</p>
        ) : (
          <div className="overflow-auto">
            <table className="metrics-table">
              <thead>
                <tr>
                  <th>Seller</th>
                  <th>Flagged ads</th>
                  <th>Ads with violations</th>
                  <th>Open reports</th>
                </tr>
              </thead>
              <tbody>
                {sellers.map((s) => (
                  <tr key={s.sellerId}>
                    <td>
                      <Link href={"/admin/users/" + s.sellerId + "/listings"}>
                        {s.name || s.sellerId}
                      </Link>
                    </td>
                    <td>{s.ads}</td>
                    <td>{s.violations}</td>
                    <td>{s.reports}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="panel grid min-w-0 gap-3 p-5">
        <h2 className="text-xl font-bold">Signal outcomes</h2>
        <p className="text-sm">
          {labeled
            ? Math.round((100 * (counts.FALSE_ALERT ?? 0)) / labeled) +
              "% of explicitly labeled events were false alerts."
            : "No explicit labels yet."}{" "}
          One event may contain multiple signals.
        </p>
        <div className="overflow-auto">
          <table className="metrics-table">
            <thead>
              <tr>
                <th>Signal</th>
                <th>Events</th>
                <th>False alerts</th>
                <th>Violations</th>
              </tr>
            </thead>
            <tbody>
              {signals.map((s) => (
                <tr key={s.signal}>
                  <th>{s.signal}</th>
                  <td>{s.total}</td>
                  <td>{s.cleared}</td>
                  <td>{s.confirmed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
