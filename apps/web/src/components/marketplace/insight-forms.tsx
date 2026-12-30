"use client";
import { useActionState, useEffect, useState } from "react";
import {
  appealAction,
  decisionAction,
  rulesAction,
  estimateAction,
} from "@/app/(main)/insight-actions";
import type { Estimate, Quote, Rules } from "@/lib/listing-insights";

const input =
  "surface-input w-full rounded-xl border border-[var(--line)] p-3 text-sm";
const button =
  "action-primary px-4 py-2 text-sm font-semibold disabled:opacity-50";
function Message({ state }: { state: { error: string } | null }) {
  return state ? (
    <p
      role="status"
      className={state.error ? "text-red-700" : "text-emerald-700"}
    >
      {state.error || "Saved successfully."}
    </p>
  ) : null;
}
export function Appeal({ id, version }: { id: string; version: string }) {
  const [state, action, busy] = useActionState(appealAction, null);
  return (
    <details className="mt-3">
      <summary className="cursor-pointer font-bold">
        Request another review
      </summary>
      <form action={action} className="mt-3 grid gap-3">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="version" value={version} />
        <label>
          Explain why the decision should be reconsidered. You can appeal once
          per submission.
          <textarea
            name="note"
            minLength={10}
            maxLength={1000}
            required
            rows={3}
            className={input}
          />
        </label>
        <Message state={state} />
        <button className={button} disabled={busy}>
          Submit appeal
        </button>
      </form>
    </details>
  );
}
export function Decision({
  evidenceId,
  active = false,
  id,
  version,
  flagged,
}: {
  id: string;
  version: string;
  flagged: boolean;
  active?: boolean;
  evidenceId?: string;
}) {
  const [state, action, busy] = useActionState(decisionAction, null);
  return (
    <form
      action={action}
      className="grid gap-3 border-t border-[var(--line)] pt-4 text-sm"
    >
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="version" value={version} />
      <label className="font-semibold">
        Decision reason
        <input type="hidden" name="evidenceId" value={evidenceId ?? ""} />
        <textarea
          name="reason"
          rows={2}
          required
          maxLength={500}
          className={input + " mt-2 font-normal"}
          placeholder={
            active
              ? "Explain your decision for the review history."
              : "The seller sees this reason if you reject the ad."
          }
        />
      </label>
      {flagged && (
        <label className="flex items-start gap-2">
          <input type="checkbox" name="label" className="mt-1" />
          {active
            ? "Record this pause as a confirmed violation."
            : "Count approval as a false alert or rejection as a confirmed violation."}
        </label>
      )}
      <Message state={state} />
      <div className="flex flex-wrap gap-3">
        {active ? (
          <>
            {flagged && evidenceId && (
              <button
                type="submit"
                name="status"
                value="DISMISS"
                disabled={busy}
                className="action-secondary px-4 py-2"
              >
                Mark false alert
              </button>
            )}
            <button
              name="status"
              value="PAUSED"
              disabled={busy}
              className={button}
            >
              Pause live listing
            </button>
          </>
        ) : (
          <>
            <button
              name="status"
              value="ACTIVE"
              disabled={busy}
              className={button}
            >
              Approve
            </button>
            <button
              name="status"
              value="REJECTED"
              disabled={busy}
              className="action-secondary px-4 py-2 font-semibold text-red-700"
            >
              Reject
            </button>
          </>
        )}
      </div>
    </form>
  );
}
const labels: Record<string, string> = {
  photo: "Reused photo",
  duplicate: "Similar ad",
  keyword: "Restricted phrase",
  spam: "Spam",
  burst: "Posting frequency",
  repeat: "Prior violations",
  scam: "Payment or code request",
  quality: "Photo quality",
  price: "Unusual price",
};
export function RuleSettings({ rules }: { rules: Rules }) {
  const [state, action, busy] = useActionState(rulesAction, null);
  return (
    <form action={action} className="mt-4 grid gap-5 text-sm">
      <p>
        Set each signal from 0 to 100 points. Zero turns a signal off. Scores
        stop at 100. Flagged and urgent ads require a recorded decision.
      </p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {Object.entries(rules.weights).map(([k, v]) => (
          <label key={k}>
            {labels[k]}
            <input
              className={input}
              type="number"
              min="0"
              max="100"
              name={"weight-" + k}
              defaultValue={v}
              required
            />
          </label>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {(["threshold", "urgent"] as const).map((k) => (
          <label key={k}>
            {k === "urgent" ? "Urgent from" : "Flag from"}
            <input
              className={input}
              type="number"
              min="1"
              max="100"
              name={k}
              defaultValue={rules[k]}
              required
            />
          </label>
        ))}
      </div>
      <label>
        Restricted phrases · one per line, up to 100
        <textarea
          className={input}
          name="keywords"
          rows={5}
          defaultValue={rules.keywords.join("\n")}
        />
      </label>
      <Message state={state} />
      <button disabled={busy} className={button}>
        Save rules
      </button>
    </form>
  );
}
export function PriceGuide({ quote, price }: { quote: Quote; price: string }) {
  const request = JSON.stringify(quote);
  const [result, setResult] = useState<{
    key: string;
    estimate?: Estimate | null;
    error?: string;
  }>();
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      estimateAction(JSON.parse(request)).then((r) => {
        if (current) setResult({ key: request, ...r });
      });
    }, 450);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [request]);
  const data = result?.key === request ? result : undefined;
  const estimate = data?.estimate;
  const diff =
    estimate && price.trim()
      ? Math.round((Number(price) / estimate.median - 1) * 100)
      : null;
  const amount = (n: number) =>
    n.toLocaleString("en-AE", { maximumFractionDigits: 2 });
  return (
    <aside
      aria-live="polite"
      className="grid gap-2 rounded-2xl border border-[var(--line)] bg-[var(--surface-strong)] p-5 text-sm"
    >
      <h4 className="font-bold">Typical asking prices</h4>
      {estimate ? (
        <>
          <p className="text-2xl font-bold tracking-tight">
            {estimate.currency} {amount(estimate.low)} – {amount(estimate.high)}
          </p>
          <p>
            Median {estimate.currency} {amount(estimate.median)} ·{" "}
            {estimate.count} similar {estimate.local ? "local " : ""}ads ·
            middle 50% of asking prices
          </p>
          {diff !== null && (
            <strong>
              {diff === 0
                ? "Your price matches the median."
                : "Your price is " +
                  Math.abs(diff) +
                  "% " +
                  (diff > 0 ? "above" : "below") +
                  " the median."}
            </strong>
          )}
        </>
      ) : (
        <p>
          {!data
            ? "Checking comparable ads…"
            : data.error ||
              "There aren’t enough comparable ads for a reliable range yet."}
        </p>
      )}
    </aside>
  );
}
