import { T } from "./language";
export function MetricsFilter({
  days,
  listing,
  ads,
}: {
  days: number;
  listing?: string;
  ads?: { id: string; title: string }[];
}) {
  return (
    <form className="metrics-filter flex flex-wrap items-center gap-3 text-sm font-semibold">
      {ads && (
        <select
          name="listing"
          aria-label="Listing"
          defaultValue={listing ?? ""}
        >
          <option value="">
            <T>All listings</T>
          </option>
          {ads.map((ad) => (
            <option key={ad.id} value={ad.id}>
              {ad.title}
            </option>
          ))}
        </select>
      )}
      <label className="flex items-center gap-2">
        <T>Days</T>{" "}
        <select name="days" defaultValue={days}>
          {[7, 30, 90].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <button className="action-primary px-5 py-2">
        <T>Apply</T>
      </button>
    </form>
  );
}
