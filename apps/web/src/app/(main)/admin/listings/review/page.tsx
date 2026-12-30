import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSessionContext } from "@/lib/auth-dal";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { apiRequest } from "@/lib/marketplace-api";
import type { Queue } from "@/lib/listing-insights";
import { ListingImage } from "@/components/marketplace/listing-image";
import { ProductSpin } from "@/components/marketplace/product-spin";
import { Decision, RuleSettings } from "@/components/marketplace/insight-forms";

const path = "/admin/listings/review";
export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string;
    scope?: string;
    listingId?: string;
    q?: string;
    duplicates?: string;
  }>;
}) {
  const { accessToken, user } = await requireSessionContext(path);
  if (!hasAdminPermission(user.role, "LISTINGS_MODERATE")) redirect("/admin");
  const { scope = "pending", listingId, q, duplicates } = await searchParams;
  const filters = new URLSearchParams({
    scope,
    ...(q ? { q } : {}),
    ...(duplicates ? { duplicates } : {}),
  });
  const page = Math.min(
    100000,
    Math.max(1, parseInt((await searchParams).page ?? "1", 10) || 1),
  );
  const { rules, rows, total, history, cleared, confirmed } =
    await apiRequest<Queue>("/listing-insights/queue", {
      accessToken,
      searchParams: { page, scope, listingId, q },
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
          Compare listings before deciding. Each signal adds points once.
          Pending ads stay private until approved.
        </p>
        <nav className="flex flex-wrap gap-2 text-sm font-bold">
          <Link className="action-secondary px-3 py-2" href="/admin/listings/review/analytics">Moderation analytics</Link>
          {[
            ["pending", "Pending"],
            ["active", "Live listings"],
            ["reported", "Reported"],
          ].map(([key, label]) => (
            <Link
              key={key}
              href={path + "?scope=" + key}
              className={
                (scope === key && !listingId
                  ? "action-primary"
                  : "action-secondary") + " px-4 py-2"
              }
            >
              {label}
            </Link>
          ))}
        </nav>
        <form className="flex flex-wrap items-center gap-3 text-sm">
          <input type="hidden" name="scope" value={scope} />
          <input
            name="q"
            aria-label="Find listing"
            defaultValue={q}
            placeholder="Title or listing ID"
            className="surface-input min-w-0 flex-1 px-3 py-2"
          />
          <label className="flex items-center gap-2">
            <input
              name="duplicates"
              type="checkbox"
              value="yes"
              defaultChecked={!!duplicates}
            />
            Only matches on this page
          </label>
          <button className="action-secondary px-4 py-2 font-bold">
            Filter
          </button>
        </form>
      </header>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          [total, "Listings in view"],
          [
            rows.filter((r) => r.level !== "Standard").length,
            "Flagged on page",
          ],
          [
            rows.filter((r) => r.matches.length).length,
            "Possible duplicates on page",
          ],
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
        <section
          className="grid min-w-0 gap-5"
          aria-label="Listings for review"
        >
          {!rows.length && (
            <p className="panel p-8 text-center">
              {scope === "pending" && !q && !listingId
                ? "No pending submissions on this page."
                : "No listings found on this page."}
            </p>
          )}
          {duplicates &&
            rows.length > 0 &&
            !rows.some((row) => row.matches.length) && (
              <p className="panel p-6">No duplicate matches on this page.</p>
            )}
          {rows
            .filter((row) => !duplicates || row.matches.length)
            .map((row) => (
              <article
                key={row.id + row.version}
                className="panel grid min-w-0 gap-4 p-4 sm:p-6"
              >
                <header className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 break-words">
                    <p className="mb-1 text-xs font-bold text-[var(--muted)]">
                      {row.status.replaceAll("_", " ")} ·{" "}
                      {new Date(row.createdAt).toLocaleDateString("en-GB")}
                    </p>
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
                {row.spin && (
                  <ProductSpin images={row.images} title={row.title} />
                )}
                <p className="whitespace-pre-line break-words text-sm leading-6">
                  {row.description}
                </p>
                {row.reports > 0 && (
                  <div className="grid gap-2 rounded-xl border border-amber-300 p-3 text-sm">
                    <Link
                      className="font-bold underline"
                      href={
                        "/admin/listing-reports?listingId=" +
                        encodeURIComponent(row.id)
                      }
                    >
                      Manage reports ({row.reports})
                    </Link>
                    {row.openReports.map((report) => (
                      <div key={report.id} className="flex min-w-0 gap-3">
                        {report.photo && (
                          <ListingImage
                            src={report.photo}
                            alt="Reported photo"
                            className="size-20 rounded-lg object-contain"
                          />
                        )}
                        <div className="min-w-0 break-words">
                          <strong>{report.reason}</strong>
                          <p>{report.details}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {row.market && (
                  <p className="text-sm text-[var(--muted)]">
                    Median asking price · {row.currency}{" "}
                    {row.market.median.toLocaleString()} across{" "}
                    {row.market.count} ads
                  </p>
                )}
                <div className="grid gap-2">
                  {!row.flags.length && (
                    <p className="text-sm text-[var(--muted)]">
                      No rule matches
                    </p>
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
                      {flag.photo && !row.matches.length && (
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
                {row.matches.length > 0 && (
                  <section className="grid min-w-0 gap-3">
                    <h3 className="font-bold">Closest duplicate matches</h3>
                    {row.matches.map((match, index) => (
                      <details
                        key={match.id}
                        open={index === 0}
                        className="min-w-0 rounded-2xl border border-[var(--line)] p-3 text-sm"
                      >
                        <summary className="cursor-pointer break-words font-semibold">
                          {match.title} ·{" "}
                          {match.sameSeller
                            ? "Same seller"
                            : "Different seller"}
                        </summary>
                        <div className="my-3 flex flex-wrap gap-2 text-xs font-bold">
                          {[
                            "Title " + match.titlePercent + "%",
                            "Description " + match.descriptionPercent + "%",
                            match.kind || "No photo match",
                          ].map((label) => (
                            <span
                              key={label}
                              className="rounded-full bg-[var(--surface-strong)] px-3 py-2"
                            >
                              {label}
                            </span>
                          ))}
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          {[row, match].map((ad, i) => (
                            <div
                              key={ad.id}
                              className="grid min-w-0 content-start gap-2 break-words rounded-xl bg-[var(--surface-strong)] p-3"
                            >
                              <span className="text-xs font-semibold">
                                {i ? "Matching ad" : "Under review"} ·{" "}
                                {ad.status}
                              </span>
                              <ListingImage
                                src={
                                  i
                                    ? (match.original ?? match.cover)
                                    : (match.photo ?? row.images[0])
                                }
                                alt={
                                  i ? "Matching ad photo" : "Current ad photo"
                                }
                                className="h-40 w-full rounded-lg object-contain"
                              />
                              <strong>{ad.title}</strong>
                              <span>
                                {ad.currency}{" "}
                                {Number(ad.price).toLocaleString()} ·{" "}
                                {new Date(ad.createdAt).toLocaleDateString(
                                  "en-GB",
                                )}
                              </span>
                              <p className="max-h-52 overflow-auto whitespace-pre-line">
                                {ad.description}
                              </p>
                              {i === 1 && (
                                <Link
                                  href={
                                    path +
                                    "?listingId=" +
                                    encodeURIComponent(ad.id)
                                  }
                                  className="font-bold underline"
                                >
                                  Review this match →
                                </Link>
                              )}
                            </div>
                          ))}
                        </div>
                      </details>
                    ))}
                  </section>
                )}
                {row.dismissed && (
                  <p
                    role="status"
                    className="rounded-xl bg-emerald-50 p-3 text-sm font-bold text-emerald-900"
                  >
                    Reviewed as a false alert. The listing remains live.
                  </p>
                )}
                {["PENDING", "ACTIVE"].includes(row.status) && (
                  <Decision
                    evidenceId={row.dismissed ? undefined : row.evidenceId}
                    active={row.status === "ACTIVE"}
                    id={row.id}
                    version={row.version}
                    flagged={!!row.flags.length}
                  />
                )}
              </article>
            ))}
          <nav className="flex justify-between text-sm font-bold">
            {page > 1 && (
              <Link href={path + "?" + filters + "&page=" + (page - 1)}>
                ← Previous
              </Link>
            )}
            <span>Page {page}</span>
            {page * 12 < total && (
              <Link href={path + "?" + filters + "&page=" + (page + 1)}>
                Next →
              </Link>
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
