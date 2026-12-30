import Link from "next/link";
import { redirect } from "next/navigation";
import { updateListingReportAction } from "@/app/(main)/actions";
import {
  AdminActionFeedback,
  AdminSubmitButton,
} from "@/components/marketplace/admin-form-feedback";
import { AdminPageHeader } from "@/components/marketplace/admin-page-header";
import { CopyIdButton } from "@/components/marketplace/admin-table-enhancements";
import { AdminTablePagination } from "@/components/marketplace/admin-table-pagination";
import { hasAdminPermission } from "@/lib/admin-permissions";
import {
  buildAdminPaginationHref,
  getAdminPaginationHiddenFields,
  getAdminPaginationState,
  paginateAdminItems,
} from "@/lib/admin-pagination";
import { requireSessionContext } from "@/lib/auth-dal";
import { fetchAdminListingReports } from "@/lib/marketplace-api";
import {
  type ApiListingStatus,
  type ApiReportStatus,
  humanizeReportStatus,
} from "@/lib/marketplace";

type AdminListingReportsPageProps = {
  searchParams: Promise<{
    listingId?: string;
    message?: string;
    reporterId?: string;
    status?: ApiReportStatus;
    updated?: string;
    page?: string;
    pageSize?: string;
  }>;
};

const reportStatuses: ApiReportStatus[] = [
  "OPEN",
  "REVIEWED",
  "ACTIONED",
  "DISMISSED",
  "RESOLVED",
];

const listingStatuses: ApiListingStatus[] = [
  "REJECTED",
  "REMOVED",
  "DELETED",
  "SOLD",
];

function buildReturnTo(searchParams: Awaited<AdminListingReportsPageProps["searchParams"]>) {
  const params = new URLSearchParams();

  if (searchParams.status) params.set("status", searchParams.status);
  if (searchParams.listingId) params.set("listingId", searchParams.listingId);
  if (searchParams.reporterId) params.set("reporterId", searchParams.reporterId);
  if (searchParams.page) params.set("page", searchParams.page);
  if (searchParams.pageSize) params.set("pageSize", searchParams.pageSize);

  const query = params.toString();
  return query ? `/admin/listing-reports?${query}` : "/admin/listing-reports";
}

function humanizeLabel(value: string) {
  return value
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export default async function AdminListingReportsPage(
  props: AdminListingReportsPageProps,
) {
  const searchParams = await props.searchParams;
  const { accessToken, user } = await requireSessionContext(
    "/admin/listing-reports",
  );

  if (!hasAdminPermission(user.role, "REPORTS_READ")) {
    redirect("/");
  }

  const canUpdateReports = hasAdminPermission(user.role, "REPORTS_WRITE");
  const canModerate = hasAdminPermission(user.role, "LISTINGS_MODERATE");
  const status = reportStatuses.includes(searchParams.status as ApiReportStatus)
    ? searchParams.status
    : undefined;
  const listingId = searchParams.listingId?.trim() || undefined;
  const reporterId = searchParams.reporterId?.trim() || undefined;
  const reports = await fetchAdminListingReports(accessToken, {
    status,
    listingId,
    reporterId,
    take: 100,
  });
  const pagination = getAdminPaginationState(searchParams, reports.length);
  const paginatedReports = paginateAdminItems(reports, pagination);
  const paginationParams = {
    status,
    listingId,
    reporterId,
    pageSize: pagination.pageSize,
  };
  const returnTo = buildReturnTo(searchParams);
  return (
    <div className="page admin-dashboard grid gap-6">
      <AdminPageHeader
        eyebrow="Trust and safety"
        title="Listing reports"
        description="Review buyer reports, leave internal notes, and action listings when needed."
        badge={`${reports.length} reports`}
        actions={
          <Link
            href="/admin"
            className="action-secondary px-4 py-2 text-sm font-semibold"
          >
            Back to dashboard
          </Link>
        }
      />

      <AdminActionFeedback
        status={searchParams.updated}
        message={searchParams.message}
        messages={{
          success: "Report workflow updated.",
        }}
        successStatuses={["success"]}
      />

      <section className="grid gap-3 sm:grid-cols-4">
        {[
          ["Reports", reports.length],
          ["Open", reports.filter((report) => report.status === "OPEN").length],
          [
            "Actioned",
            reports.filter((report) => report.status === "ACTIONED").length,
          ],
          [
            "Dismissed",
            reports.filter((report) => report.status === "DISMISSED").length,
          ],
        ].map(([label, value]) => (
          <div key={label} className="admin-stat-card">
            <p className="text-sm text-[var(--muted)]">{label}</p>
            <p className="mt-2 text-3xl font-bold">{value}</p>
          </div>
        ))}
      </section>

      <form className="panel admin-filter-bar grid gap-3 lg:grid-cols-[1fr_1.3fr_1.3fr_auto] lg:items-end">
        <label className="grid gap-2 text-sm font-bold">
          Status
          <select
            name="status"
            defaultValue={status ?? ""}
            className="surface-input"
          >
            <option value="">All reports</option>
            {reportStatuses.map((item) => (
              <option key={item} value={item}>
                {humanizeReportStatus(item)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-2 text-sm font-bold">
          Listing ID
          <input
            name="listingId"
            defaultValue={listingId ?? ""}
            className="surface-input"
            placeholder="UUID"
          />
        </label>
        <label className="grid gap-2 text-sm font-bold">
          Reporter ID
          <input
            name="reporterId"
            defaultValue={reporterId ?? ""}
            className="surface-input"
            placeholder="UUID"
          />
        </label>
        <button className="action-primary px-4 py-3 text-sm font-black">
          Filter
        </button>
      </form>

      <section className="grid gap-4">
        {reports.length ? (
          paginatedReports.map((report) => (
            <article key={report.id} className="panel grid gap-4">
              <div className="grid gap-3 lg:grid-cols-[1fr_auto]">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-black">
                      {report.listingTitle ?? report.listingId}
                    </h2>
                    <span
                      className="admin-status-badge"
                      data-status={report.status.toLowerCase()}
                    >
                      {report.statusLabel}
                    </span>
                    {report.listingStatus ? (
                      <span
                        className="admin-status-badge"
                        data-status={report.listingStatus.toLowerCase()}
                      >
                        Listing {report.listingStatus}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-2 text-sm text-[var(--muted)]">
                    {report.reason} / Submitted {report.createdLabel} by{" "}
                    {report.reporterDisplayName ?? report.reporterId}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
                    <span>{report.reporterEmail ?? report.reporterId}</span>
                    <CopyIdButton id={report.id} label="Copy report ID" />
                    <CopyIdButton id={report.listingId} label="Copy listing ID" />
                    <CopyIdButton id={report.reporterId} label="Copy reporter ID" />
                  </div>
                </div>
                {canModerate && <Link className="action-primary h-fit px-3 py-2 text-sm font-bold" href={`/admin/listings/review?listingId=${encodeURIComponent(report.listingId)}`}>Compare &amp; review risk</Link>}
                <Link
                  href={`/listings/${report.listingId}?view=customer`}
                  target="_blank"
                  rel="noreferrer"
                  className="action-secondary h-fit px-3 py-2 text-center text-sm font-black"
                >
                  Open listing
                </Link>
              </div>

              <div className="grid gap-3 lg:grid-cols-2">
                <div className="rounded-md border border-[var(--line)] bg-[var(--surface-strong)] p-3 text-sm">
                  <p className="font-black">Reporter details</p>
                  <p className="mt-1 text-[var(--muted)]">
                    {report.details ?? "No extra detail provided."}
                  </p>
                </div>
                <div className="rounded-md border border-[var(--line)] bg-white p-3 text-sm">
                  <p className="font-black">Admin notes</p>
                  <p className="mt-1 text-[var(--muted)]">
                    {report.adminNotes ?? "No internal note yet."}
                  </p>
                </div>
              </div>

              {canUpdateReports ? (
                <form
                  action={updateListingReportAction}
                  className="admin-filter-bar grid gap-3 border-t border-[var(--line)] pt-4 lg:grid-cols-[1fr_1fr_1fr_auto] lg:items-end"
                >
                  <input type="hidden" name="reportId" value={report.id} />
                  <input type="hidden" name="listingId" value={report.listingId} />
                  <input type="hidden" name="returnTo" value={returnTo} />
                  <label className="grid gap-2 text-sm font-bold">
                    Report status
                    <select
                      name="status"
                      defaultValue={report.status}
                      className="surface-input"
                    >
                      {reportStatuses.map((item) => (
                        <option key={item} value={item}>
                          {humanizeReportStatus(item)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="grid gap-2 text-sm font-bold">
                    Listing action
                    <select name="listingStatus" className="surface-input" disabled={!canModerate}>
                      <option value="">No listing change</option>
                      {listingStatuses.map((item) => (
                        <option key={item} value={item}>
                          {humanizeLabel(item)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="grid gap-2 text-sm font-bold">
                    Admin notes
                    <textarea
                      name="adminNotes"
                      rows={3}
                      defaultValue={report.adminNotes ?? ""}
                      className="surface-input"
                      placeholder="Internal moderation notes"
                    />
                  </label>
                  <AdminSubmitButton
                    className="action-primary px-4 py-3 text-sm font-black"
                    confirmMessage={`Save this report review for "${report.listingTitle ?? report.listingId}"? Any selected listing action will be applied immediately.`}
                    pendingText="Saving review..."
                  >
                    Save review
                  </AdminSubmitButton>
                </form>
              ) : null}
            </article>
          ))
        ) : (
          <div className="panel admin-empty-state">
            <h2 className="admin-empty-state-title">No listing reports found</h2>
            <p className="admin-empty-state-copy">
              Submitted reports will appear here. Clear the status, listing, or reporter filters to check every queue.
            </p>
          </div>
        )}
      </section>
      {reports.length > 0 ? (
        <AdminTablePagination
          buildPageHref={(page, pageSize = pagination.pageSize) =>
            buildAdminPaginationHref(
              "/admin/listing-reports",
              paginationParams,
              {
                page,
                pageSize,
              },
            )
          }
          hiddenFields={getAdminPaginationHiddenFields(paginationParams)}
          itemLabel="reports"
          pagination={pagination}
        />
      ) : null}
    </div>
  );
}
