import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSessionContext } from "@/lib/auth-dal";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { apiRequest } from "@/lib/marketplace-api";
import type { Queue } from "@/lib/listing-insights";
import { ListingImage } from "@/components/marketplace/listing-image";
import { Decision, RuleSettings } from "@/components/marketplace/insight-forms";

const path = "/admin/listings/review";
export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const { accessToken, user } = await requireSessionContext(path);
  if (!hasAdminPermission(user.role, "LISTINGS_MODERATE")) redirect("/admin");
  const page = Math.min(
    100000,
    Math.max(1, parseInt((await searchParams).page ?? "1", 10) || 1),
  );
  const { rules, rows, total, history, cleared, confirmed } =
    await apiRequest<Queue>("/listing-insights/queue", {
      accessToken,
      searchParams: { page },
    });
  const labels = confirmed + cleared;
  return (
    <div className="page admin-dashboard grid gap-6">
      <header className="grid gap-3">
        <Link
          className="text-sm font-semibold text-[var(--muted)]"
          href="/admin/listings"
        >
          ← All listings
        </Link>
        <h1 className="text-3xl font-bold tracking-tight">
          Risk review &amp; appeals
        </h1>
        <p className="text-sm text-[var(--muted)]">
          Oldest submissions first, ranked by risk within each page. Ads stay
          private during review.
        </p>
      </header>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          [total, "Pending"],
          [
            rows.filter((r) => r.level !== "Standard").length,
            "Flagged on page",
          ],
          [rows.filter((r) => r.appeal).length, "Appeals on page"],
          [
            labels ? Math.round((100 * cleared) / labels) + "%" : "—",
            "False alerts · " + labels + " labeled",
          ],
        ].map(([value, label]) => (
          <div key={label} className="panel grid gap-1 p-4">
            <strong className="text-2xl tabular-nums">{value}</strong>
            <span className="text-sm text-[var(--muted)]">{label}</span>
          </div>
        ))}
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <section className="grid min-w-0 gap-5" aria-label="Pending listings">
          {!rows.length && (
            <p className="panel p-8 text-center">
              No pending submissions on this page.
            </p>
          )}
          {rows.map((row) => (
            <article
              key={row.id + row.version}
              className="panel grid min-w-0 gap-4 p-4 sm:p-6"
            >
              <header className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 break-words">
                  <h2 className="text-xl font-bold">{row.title}</h2>
                  <p className="mt-1 text-sm">
                    {row.currency} {Number(row.price).toLocaleString()} ·{" "}
                    {row.location} · {row.reports} reports
                  </p>
                </div>
                <span
                  className={
                    "rounded-full px-3 py-1 text-xs font-bold " +
                    (row.level === "Urgent"
                      ? "bg-red-100 text-red-900"
                      : row.level === "Flagged"
                        ? "bg-amber-100 text-amber-900"
                        : "bg-emerald-100 text-emerald-900")
                  }
                >
                  {row.level} · {row.score}/100
                </span>
              </header>
              {row.appeal && (
                <div className="grid gap-2 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950">
                  <strong>Seller appeal</strong>
                  <p className="break-words">{row.appeal}</p>
                  <p>
                    Previous reason ·{" "}
                    {row.history.find((e) => e.action === "APPEAL")?.evidence
                      .rejection || "No reason supplied"}
                  </p>
                </div>
              )}
              {row.images.length > 0 && (
                <div className="flex gap-2 overflow-x-auto">
                  {row.images.map((src, i) => (
                    <ListingImage
                      key={i}
                      src={src}
                      alt={"Listing photo " + (i + 1)}
                      className="h-32 w-40 shrink-0 rounded-xl bg-[var(--surface-strong)] object-contain"
                    />
                  ))}
                </div>
              )}
              <p className="whitespace-pre-line break-words text-sm leading-6">
                {row.description}
              </p>
              {row.market && (
                <p className="text-sm text-[var(--muted)]">
                  Median asking price · {row.currency}{" "}
                  {row.market.median.toLocaleString()} across {row.market.count}{" "}
                  ads
                </p>
              )}
              <div className="grid gap-2">
                {!row.flags.length && (
                  <p className="text-sm text-[var(--muted)]">No rule matches</p>
                )}
                {row.flags.map((flag) => (
                  <div
                    key={flag.key}
                    className="rounded-xl bg-[var(--surface-strong)] p-3 text-sm"
                  >
                    <div className="flex justify-between gap-3">
                      <strong className="break-words">{flag.reason}</strong>
                      <span>+{flag.points}</span>
                    </div>
                    {flag.match && (
                      <p className="mt-1 break-all text-xs text-[var(--muted)]">
                        Matched ad · {flag.match}
                      </p>
                    )}
                    {flag.photo && (
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        {[flag.photo, flag.original].map((src, i) => (
                          <figure key={i}>
                            <ListingImage
                              src={src}
                              alt={i ? "Matching photo" : "Submitted photo"}
                              className="h-44 w-full rounded-lg object-contain"
                            />
                            <figcaption className="mt-1 text-center text-xs">
                              {i ? "Matching photo" : "Submitted photo"}
                            </figcaption>
                          </figure>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {row.history.length > 0 && (
                <details className="text-sm">
                  <summary className="cursor-pointer font-bold">
                    Previous decisions
                  </summary>
                  {row.history.map((e) => (
                    <p key={e.id} className="mt-2 break-words">
                      {e.action} · {e.note}
                    </p>
                  ))}
                </details>
              )}
              <Decision
                id={row.id}
                version={row.version}
                flagged={!!row.flags.length}
              />
            </article>
          ))}
          <nav className="flex justify-between text-sm font-bold">
            {page > 1 && (
              <Link href={path + "?page=" + (page - 1)}>← Previous</Link>
            )}
            <span>Page {page}</span>
            {page * 12 < total && (
              <Link href={path + "?page=" + (page + 1)}>Next →</Link>
            )}
          </nav>
        </section>
        <aside className="grid min-w-0 gap-4">
          {user.role === "ADMIN" && (
            <details className="panel p-5">
              <summary className="cursor-pointer font-bold">
                Configure rules
              </summary>
              <RuleSettings rules={rules} />
            </details>
          )}
          <section className="panel grid gap-3 p-5">
            <h2 className="font-bold">Recent activity</h2>
            {!history.length && (
              <p className="text-sm">Decisions will appear here.</p>
            )}
            {history.map((e) => (
              <div
                key={e.id}
                className="grid gap-1 break-words border-t border-[var(--line)] pt-3 text-sm"
              >
                <strong>
                  {e.action.replaceAll("_", " ")}{" "}
                  {e.evidence.score != null
                    ? "· " + e.evidence.score + "/100"
                    : ""}
                </strong>
                <p>{e.listing?.title}</p>
                <p>{e.note}</p>
                <span className="break-all text-xs text-[var(--muted)]">
                  {new Date(e.createdAt).toLocaleString("en-GB", {
                    timeZone: "UTC",
                  })}{" "}
                  UTC · {e.actorId}
                </span>
              </div>
            ))}
          </section>
        </aside>
      </div>
    </div>
  );
}
