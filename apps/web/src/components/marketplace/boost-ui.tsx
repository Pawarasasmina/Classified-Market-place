import { type ApiBoostPlacement } from "@/lib/marketplace";
import s from "./boost.module.css";

const paths = {
  TOP_LISTING: "M5 20V10m7 10V4m7 16V10M8 8l4-4 4 4",
  HIGHLIGHTED_LISTING:
    "M10 3l2.4 6.6L19 12l-6.6 2.4L10 21l-2.4-6.6L1 12l6.6-2.4L10 3ZM19 2v6m-3-3h6m-3 12v4m-2-2h4",
  CATEGORY_PRIORITY: "M12 3l10 5-10 5L2 8l10-5Zm-10 9 10 5 10-5M2 16l10 5 10-5",
  HOMEPAGE_PROMOTION: "M3 10l9-7 9 7v10H3ZM9 20v-7h6v7",
  TIME_BASED_BOOST: "M12 7v5l4 2M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0",
  search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5",
  edit: "M4 16L17 3l4 4L8 20l-5 1 1-5Zm10-10 4 4",
  close: "M6 6l12 12M18 6 6 18",
  add: "M12 4v16M4 12h16",
  check: "M4 12l5 5L20 6",
  wallet: "M20 8V5l-14 0a3 3 0 0 0 0 6h15v9H5a2 2 0 0 1-2-2V8m13 7.5h1",
  card: "M3 5h18v14H3zM3 10h18M7 15h3",
  pause: "M8 5v14M16 5v14",
  bolt: "M14 2 4 14h7l-1 8 10-12h-7l1-8Z",
};
export function BoostIcon({
  name,
  size = 18,
}: {
  name: keyof typeof paths;
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function PlacementIcon({ placement }: { placement: ApiBoostPlacement }) {
  const name =
    placement === "SEARCH_TOP"
      ? "search"
      : placement === "FEATURED"
        ? "HIGHLIGHTED_LISTING"
        : placement === "CATEGORY_TOP"
          ? "CATEGORY_PRIORITY"
          : placement;
  return (
    <span data-placement={name} className={s.icon}>
      <BoostIcon name={name} size={21} />
    </span>
  );
}
export function duration(days: number) {
  return days === 1 ? "1 day" : days + " days";
}
export function money(value: string | number, code: string) {
  return (
    code +
    " " +
    Number(value).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}
