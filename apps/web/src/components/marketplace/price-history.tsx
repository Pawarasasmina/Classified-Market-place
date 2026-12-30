import { apiRequest } from "@/lib/marketplace-api";
import { T } from "./language";
type History = {
  currency: string;
  current: number;
  points: { at: string; amount: number }[];
};
export async function PriceHistory({ id }: { id: string }) {
  const data = await apiRequest<History>(
    "/listing-insights/prices/" + encodeURIComponent(id),
  ).catch(() => null);
  if (!data) return null;
  const { points, current, currency } = data;
  const format = (n: number) =>
    currency + " " + n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const values = points.map((p) => p.amount),
    low = Math.min(current, ...values),
    high = Math.max(current, ...values);
  const line = points.map(({ amount }, i) => [
    8 + (484 * i) / Math.max(1, points.length - 1),
    10 + (92 * (high - amount)) / (high - low || 1),
  ]);
  return (
    <section className="listing-detail-section">
      <h2 className="listing-detail-section-label">
        <T>Price history</T>
      </h2>
      <p className="mt-2 text-sm">
        <T>Current asking price</T> ·{" "}
        <bdi className="font-bold">{format(current)}</bdi>
      </p>
      {points.length < 2 ? (
        <p className="text-sm text-[var(--muted)]">
          <T>No published price changes yet</T>
        </p>
      ) : (
        <>
          <div
            dir="ltr"
            className="mt-3 rounded-xl bg-[var(--surface-strong)] p-3 text-xs tabular-nums"
          >
            <span>{format(high)}</span>
            <svg
              viewBox="0 0 500 112"
              className="w-full text-[var(--brand)]"
              aria-hidden="true"
            >
              <polyline
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                points={line.map((p) => p.join(",")).join(" ")}
              />
              {line.map(([x, y], i) => (
                <circle key={i} cx={x} cy={y} r={4} fill="currentColor">
                  <title>
                    {points[i].at.slice(0, 10) + " · " + format(values[i])}
                  </title>
                </circle>
              ))}
            </svg>
            <p>{format(low)}</p>
            <div className="mt-2 flex justify-between">
              <span>{points[0].at.slice(0, 10)}</span>
              <span>{points.at(-1)?.at.slice(0, 10)}</span>
            </div>
          </div>
          <details className="mt-3 max-h-64 overflow-auto">
            <summary className="cursor-pointer text-sm font-bold">
              <T>Details</T> ({points.length})
            </summary>
            <table className="metrics-table">
              <tbody>
                {points
                  .slice()
                  .reverse()
                  .map(({ amount, at }, i) => (
                    <tr key={i}>
                      <th scope="row">
                        {at.slice(0, 16).replace("T", " ")} UTC
                      </th>
                      <td>{format(amount)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </section>
  );
}
