import { AdminReportEmailForm } from "@/components/marketplace/admin-report-email-form";
import { AdminReportDownload } from "@/components/marketplace/admin-report-download";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { requireSessionContext } from "@/lib/auth-dal";
import { fetchFinanceReconciliation } from "@/lib/marketplace-api";

export default async function FinanceReconciliationPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; email?: string; message?: string }> }) {
  const params = await searchParams;
  const { accessToken, user } = await requireSessionContext("/admin/reports/reconciliation");
  const report = await fetchFinanceReconciliation(accessToken, { from: params.from, to: params.to });
  const filters = { from: report.range.from, to: report.range.to };
  const returnTo = `/admin/reports/reconciliation?${new URLSearchParams(filters)}`;
  return <div className="page grid gap-4">
    <section className="panel grid gap-3">
      <p className="section-eyebrow">Admin and finance</p>
      <h1 className="text-2xl font-bold">Finance reconciliation</h1>
      <p className="text-sm text-[var(--muted)]">{report.policy}</p>
      <p className="text-sm">UTC range: {report.range.from} to {report.range.to}</p>
      <form className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">From (UTC ISO date)<input name="from" defaultValue={report.range.from} className="surface-input p-2" required /></label>
        <label className="grid gap-1 text-sm">To (UTC ISO date)<input name="to" defaultValue={report.range.to} className="surface-input p-2" required /></label>
        <button className="action-secondary px-3 py-2">Apply range</button>
      </form>
      <AdminReportDownload report={report} />
      {hasAdminPermission(user.role, "REPORTS_EMAIL") ? <AdminReportEmailForm reportType="reconciliation" filters={filters} returnTo={returnTo} status={params.email} message={params.message} /> : null}
    </section>
    <section className="panel grid gap-3">
      <h2 className="text-xl font-bold">Transaction totals by currency</h2>
      <div className="admin-table-wrap"><table className="w-full text-left text-sm"><thead><tr>{["Currency", "Listing fees", "Boosts", "Seller upgrades", "Revenue", "Top-ups (funding)", "Refunded charges"].map((label) => <th key={label} className="p-2">{label}</th>)}</tr></thead><tbody>
        {report.totals.map((row) => <tr key={row.currency}>{[row.currency, row.listingFees, row.boosts, row.sellerUpgrades, row.revenue, row.topUps, row.refunded].map((value, index) => <td key={index} className="p-2">{value}</td>)}</tr>)}
      </tbody></table></div>
      {!report.totals.length ? <p>No transactions in this range.</p> : null}
    </section>
    <section className="panel grid gap-3">
      <h2 className="text-xl font-bold">Reconciliation exceptions ({report.discrepancies.length})</h2>
      {report.discrepancies.length ? report.discrepancies.map((row, index) => <p key={`${row.transactionId}-${index}`} className="text-sm">{row.transactionId}: {row.reason}</p>) : <p className="text-sm">No attribution, linked boost or wallet evidence discrepancies found.</p>}
    </section>
    <section className="panel grid gap-3">
      <h2 className="text-xl font-bold">Wallet balances (current snapshot, all-time ledger)</h2>
      <div className="admin-table-wrap"><table className="w-full text-left text-sm"><thead><tr>{["Wallet", "Currency", "Balance", "Ledger sum", "Difference", "Foreign ledger currency"].map((label) => <th key={label} className="p-2">{label}</th>)}</tr></thead><tbody>{report.walletBalances.map((row) => <tr key={row.walletId}>{[row.walletId, row.currency, row.balance, row.ledgerBalance, row.difference, row.foreignCurrencyLedger ? "Review required" : "No"].map((value, index) => <td key={index} className="p-2">{value}</td>)}</tr>)}</tbody></table></div>
    </section>
    <section className="panel grid gap-3">
      <h2 className="text-xl font-bold">Seller, listing, category and provider totals</h2>
      <div className="admin-table-wrap"><table className="w-full text-left text-sm"><thead><tr>{["Dimension", "ID", "Currency", "Listing fees", "Boosts", "Seller upgrades", "Revenue"].map((label) => <th key={label} className="p-2">{label}</th>)}</tr></thead><tbody>{report.dimensions.map((row) => <tr key={`${row.dimension}-${row.entityId}-${row.currency}`}>{[row.dimension, row.entityId, row.currency, row.listingFees, row.boosts, row.sellerUpgrades, row.revenue].map((value, index) => <td key={index} className="p-2">{value}</td>)}</tr>)}</tbody></table></div>
      <p className="text-sm text-[var(--muted)]">Each dimension sums independently to revenue for its currency. The download includes every transaction used, with status, amount, wallet net and linked boost count. Email regenerates the same fixed range using current transaction statuses.</p>
    </section>
  </div>;
}
