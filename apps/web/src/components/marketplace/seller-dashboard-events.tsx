import Link from "next/link";
import { fetchNotifications } from "@/lib/notifications-api";
import type { MarketplaceNotification, NotificationType } from "@/lib/notifications";

const sellerEventTypes: NotificationType[] = ["SYSTEM", "LISTING", "TRANSACTION", "BOOST", "RATING"];

function eventHref(event: MarketplaceNotification) {
  if (event.type === "TRANSACTION") return "/transactions";
  if (event.type === "RATING") return "/my-listings#seller-feedback";
  if (event.listingId) return `/my-listings#listing-${encodeURIComponent(event.listingId)}`;
  return event.type === "SYSTEM" ? "/profile" : "/my-listings";
}

export async function SellerDashboardEvents({ accessToken }: { accessToken: string }) {
  // Query seller event types before taking the preview so busy chats cannot hide decisions.
  const results = await Promise.all(sellerEventTypes.map((type) => fetchNotifications(accessToken, { type, take: 6 }).catch(() => null)));
  const unavailable = results.filter((result) => result === null).length;
  const sellerEvents = [...new Map(results.flatMap((result) => result ?? []).map((event) => [event.id, event])).values()]
    .sort((first, second) => new Date(second.createdAt).getTime() - new Date(first.createdAt).getTime() || first.id.localeCompare(second.id)).slice(0, 6);

  return (
    <section className="panel grid gap-3" aria-label="Seller updates">
      <div className="flex flex-wrap justify-between gap-3">
        <h2 className="text-xl font-bold">Seller updates</h2>
        <Link href="/notifications" className="action-secondary px-3 py-2 text-sm">All notifications</Link>
      </div>
      {unavailable > 0 ? <p role="status" className="text-sm text-[var(--muted)]">{unavailable === sellerEventTypes.length ? "Seller updates are temporarily unavailable. Try notifications again shortly." : "Some seller updates are temporarily unavailable. Available updates are shown below."}</p> : null}
      {sellerEvents.length ? sellerEvents.map((event) => (
        <article key={event.id} className="rounded-md border border-[var(--line)] p-3">
          <p className="font-semibold">{event.title}{!event.readAt ? " · Unread" : ""}</p>
          {event.body ? <p className="mt-1 text-sm text-[var(--muted)]">{event.body}</p> : null}
          <time className="text-xs text-[var(--muted)]" dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString("en-GB", { timeZone: "Asia/Colombo" })}</time>
          <Link href={eventHref(event)} className="mt-2 block text-sm font-semibold text-[var(--brand-strong)]">{event.type === "TRANSACTION" ? "Review transaction" : event.type === "RATING" ? "Review feedback" : event.listingId ? "Review ad status and next action" : "Review seller status"}</Link>
        </article>
      )) : unavailable === 0 ? <p className="text-sm text-[var(--muted)]">No recent seller updates.</p> : null}
    </section>
  );
}
