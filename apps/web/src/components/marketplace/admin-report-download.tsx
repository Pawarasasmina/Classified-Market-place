"use client";

import { buildTransactionCsv } from "@/lib/report-export";
import type { FinanceReconciliationReport } from "@/lib/marketplace-api";

export function AdminReportDownload({ report }: { report: FinanceReconciliationReport }) {
  function download(content: string, filename: string, mimeType: string) {
    const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <div className="flex flex-wrap gap-2">
    <button type="button" className="action-secondary px-3 py-2 text-sm" onClick={() => download(JSON.stringify(report, null, 2), "finance-reconciliation.json", "application/json")}>Download displayed report (JSON)</button>
    <button type="button" className="action-secondary px-3 py-2 text-sm" disabled={!report.transactions.length} onClick={() => download(buildTransactionCsv(report.transactions), "finance-transactions.csv", "text/csv;charset=utf-8")}>Download transactions (CSV)</button>
  </div>;
}
