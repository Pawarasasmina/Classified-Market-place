import Link from "next/link";
import { redirect } from "next/navigation";
import { AdminPageHeader } from "@/components/marketplace/admin-page-header";
import { AdminTableEnhancer } from "@/components/marketplace/admin-table-enhancements";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { requireSessionContext } from "@/lib/auth-dal";
import { manageBoostAction } from "@/app/(main)/actions";
import {
  fetchBoostHistory,
  fetchSlotRules,
  fetchAdminCategories,
} from "@/lib/marketplace-api";
import { humanizeBoostPlacement } from "@/lib/marketplace";

function formatDate(value: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Unknown";
  }

  return date.toLocaleString("en", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default async function AdminBoostsPage({
  searchParams,
}: {
  searchParams: Promise<{ result?: string }>;
}) {
  const { accessToken, user } = await requireSessionContext("/admin/boosts");

  if (!hasAdminPermission(user.role, "BOOSTS_READ")) {
    redirect("/");
  }

  const write = hasAdminPermission(user.role, "BOOSTS_WRITE");
  const [{ history, now }, rules, categories, { result }] = await Promise.all([
    fetchBoostHistory(accessToken, true),
    fetchSlotRules(accessToken),
    write ? fetchAdminCategories(accessToken) : [],
    searchParams,
  ]);
  const paid = history.filter((b) => b.transaction?.status === "SUCCEEDED");
  const active = paid.filter(
    (b) =>
      b.status === "ACTIVE" &&
      Date.parse(b.endsAt) > now &&
      Date.parse(b.startsAt) <= now,
  );
  const queued = paid
    .filter((b) => b.status === "SCHEDULED")
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const boosts = [
    ...queued,
    ...active.sort((a, b) => Date.parse(a.endsAt) - Date.parse(b.endsAt)),
  ];
  const waiting = queued.filter((b) => Date.parse(b.startsAt) <= now).length;

  return (
    <div className="page grid gap-6">
      <AdminPageHeader
        eyebrow="Boost tracking"
        title="Promotion manager"
        description="Track live seller promotions and upcoming expiry windows."
        badge={`${active.length} active`}
        actions={
          <Link
            href="/admin/boost-packages"
            className="action-secondary px-4 py-3 text-sm font-bold"
          >
            Manage packages
          </Link>
        }
      />

      {result ? (
        <p role="status" className="panel">
          {result === "saved"
            ? "Campaign settings updated."
            : "Update failed. Refresh and check the current campaign."}
        </p>
      ) : null}
      <section className="grid gap-3 sm:grid-cols-3">
        {[
          [active.length, "Live campaigns"],
          [waiting, "In queue"],
          [
            active.filter((b) => Date.parse(b.endsAt) < now + 86400000).length,
            "Ending within 24h",
          ],
        ].map(([value, label]) => (
          <div key={label} className="panel flex items-center gap-4">
            <strong className="rounded-2xl bg-violet-400/15 px-4 py-3 text-3xl tabular-nums">
              {value}
            </strong>
            <span className="text-sm font-semibold">{label}</span>
          </div>
        ))}
      </section>
      <section className="panel grid gap-4 lg:grid-cols-2">
        <div>
          <h2 className="text-xl font-bold">Category slots</h2>
          <p className="mt-2 text-sm leading-6 text-[var(--muted)]">
            Top listing, category priority and category top share{" "}
            {rules.defaultSlots} slots per category by default. Paid campaigns
            wait in order. Lower limits preserve live campaigns.
          </p>
          <Link
            className="mt-3 inline-block text-sm font-bold underline"
            href="/admin/reports/boost-revenue"
          >
            View revenue and ledger
          </Link>
        </div>
        {write ? (
          <form
            action={manageBoostAction}
            className="flex flex-wrap items-end gap-3"
          >
            <label className="grid min-w-0 flex-1 gap-2 text-sm font-semibold">
              Category and current limit
              <select
                name="id"
                className="surface-input min-w-0 w-full"
                required
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.parentSlug ? "- " : ""}
                    {c.name} ({rules.limits[c.id] ?? rules.defaultSlots})
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-2 text-sm font-semibold">
              New limit
              <input
                className="surface-input w-24"
                type="number"
                name="slots"
                min={1}
                max={1000}
                required
              />
            </label>
            <button className="action-primary px-4 py-3 text-sm font-bold">
              Save
            </button>
          </form>
        ) : null}
      </section>
      <AdminTableEnhancer tableId="admin-boosts-table" copyLabel="boost IDs" />
      <div className="admin-table-wrap">
        <table id="admin-boosts-table" className="admin-table">
          <thead>
            <tr>
              <th>Listing</th>
              <th>Placement</th>
              <th>Status</th>
              <th>Starts</th>
              <th>Expires</th>
              <th>Payment</th>
              {write ? <th>Manage</th> : null}
            </tr>
          </thead>
          <tbody>
            {boosts.map((boost) => (
              <tr key={boost.id} data-row-id={boost.id}>
                <td data-label="Listing">
                  <Link
                    href={`/listings/${boost.listing?.id ?? boost.listingId ?? ""}`}
                    className="font-semibold"
                  >
                    {boost.listing?.title ?? boost.listingId ?? boost.id}
                  </Link>
                </td>
                <td data-label="Placement">
                  {humanizeBoostPlacement(boost.placement)}
                </td>
                <td data-label="Status">
                  <span
                    className="admin-status-badge"
                    data-status={boost.status.toLowerCase()}
                  >
                    {boost.status === "SCHEDULED" &&
                    Date.parse(boost.startsAt) <= now
                      ? "QUEUED"
                      : boost.status}
                  </span>
                </td>
                <td data-label="Starts">
                  {boost.status === "SCHEDULED" &&
                  Date.parse(boost.startsAt) <= now
                    ? "Next slot"
                    : formatDate(boost.startsAt)}
                </td>
                <td data-label="Expires">
                  {boost.status === "SCHEDULED"
                    ? Math.round(
                        (Date.parse(boost.endsAt) -
                          Date.parse(boost.startsAt)) /
                          86400000,
                      ) + " days"
                    : formatDate(boost.endsAt)}
                </td>
                <td data-label="Payment">
                  <span
                    className="admin-status-badge"
                    data-status={
                      boost.transaction?.status?.toLowerCase() ?? "none"
                    }
                  >
                    {boost.transaction?.status ?? "Unknown"}
                  </span>
                </td>
                {write ? (
                  <td data-label="Manage">
                    {boost.status === "ACTIVE" ? (
                      <details>
                        <summary className="cursor-pointer font-bold text-red-500">
                          End early
                        </summary>
                        <form
                          action={manageBoostAction}
                          className="mt-2 grid gap-2"
                        >
                          <input type="hidden" name="id" value={boost.id} />
                          Release slot without refund?
                          <button className="action-secondary px-3 py-2">
                            Confirm expiry
                          </button>
                        </form>
                      </details>
                    ) : (
                      "Awaiting activation"
                    )}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
        {boosts.length === 0 ? (
          <div className="admin-empty-state">
            <p className="admin-empty-state-title">No active boosts</p>
            <p className="admin-empty-state-copy">
              Live seller promotions and upcoming expiry windows will appear
              here.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
