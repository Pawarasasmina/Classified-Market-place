import Link from "next/link";
import type { ChatListing } from "@/lib/messaging-api";

const paths = {
  search: "M20.5 20.5 16 16 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0",
  archive: "M3 4h18v4H3z M5 8v12h14V8 M10 12h4",
  close: "m6 6 12 12M6 18 18 6",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  back: "M20 12H4m7-7-7 7 7 7",
  send: "M21 3 3 10l7 4 4 7zM10 14 21 3",
  tag: "M3 3h9l9 9-9 9-9-9zM8 7.99v.02M9 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0",
  attach: "M20 11 11 20a6 6 0 0 1-8.5-8.5L12 2a4 4 0 0 1 5.7 5.7L8 17.4a2 2 0 0 1-2.8-2.8l9-9",
  bell: "M5.5 10a6.5 6.5 0 0 1 13 0c0 5 2 5.5 2 7h-17c0-1.5 2-2 2-7M10 20a2.5 2.5 0 0 0 4 0",
  mute: "M3 3l18 18M5.5 8c0 6-2 7-2 9h13M9 4a6.5 6.5 0 0 1 9.5 6v3M10 20a2.5 2.5 0 0 0 4 0",
  block: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M6 6l12 12",
  flag: "M5 21V4c5-5 9 5 15 0v10c-6 5-10-5-15 0",
  share: "M4 19q0-11 10-11V3l7 8-7 7v-5q-7 0-10 6z",
  smile: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M8 14q4 6 8 0M9 9v.6M15 9v.6",
  check: "M5 12l4 4L19 6",
  read: "M2 12l4 4L16 6M11 14l2 2L23 6",
  chat: "M21 11.5a9 9 0 0 1-13 8L3 21l1.5-5a9 9 0 1 1 16.5-4.5M8 10h8m-8 4h5",
  external: "M10 5H5v14h14v-5M13 4h7v7M20 4 10 14",
  file: "M6 2h8l5 5v15H6zM14 2v6h5M9 12h7m-7 4h5",
  down: "M5 9l7 7 7-7",
  image: "M3 4h18v16H3zM3 17l5-5 4 4 4-5 5 6M10 9a1 1 0 1 1-2 0 1 1 0 1 1 2 0",
};

export function Icon({ name, size = 19 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "more" ? 3.8 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function Avatar({
  person,
}: {
  person?: { displayName: string; avatarUrl: string | null; online?: boolean } | null;
}) {
  const name = person?.displayName.trim() || "User";
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  return (
    <span className="im-avatar" aria-hidden="true" data-tone={name.charCodeAt(0) % 4}>
      {initials}
      {person?.avatarUrl && (
        <img
          src={person.avatarUrl}
          alt=""
          onError={(event) => (event.currentTarget.hidden = true)}
        />
      )}
      {person?.online && <i />}
    </span>
  );
}

export function ListingSummary({ listing }: { listing: ChatListing }) {
  return (
    <Link
      className="im-listing"
      href={`/listings/${listing.id}`}
      aria-label={`View listing: ${listing.title}`}
    >
      <span className="im-photo">
        <Icon name="image" />
        {listing.primaryImageUrl && (
          <img
            src={listing.primaryImageUrl}
            alt=""
            onError={(event) => (event.currentTarget.hidden = true)}
          />
        )}
      </span>
      <span className="im-details">
        <strong>{listing.title}</strong>
        <span>
          <b>
            {listing.currency} {listing.price.toLocaleString()}
          </b>
          {listing.location && <small> · {listing.location}</small>}
        </span>
      </span>
      <Icon name="external" size={16} />
    </Link>
  );
}

export function dayLabel(value: string) {
  const date = new Date(value);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return "Today";
  now.setDate(now.getDate() - 1);
  if (date.toDateString() === now.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}
