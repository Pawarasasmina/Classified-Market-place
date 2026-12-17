import type { MarketplaceListing } from "./marketplace";

export function listingActions(status: MarketplaceListing["status"]) {
  switch (status) {
    case "Pending":
      return ["ACTIVE", "REJECTED", "DELETED"];
    case "Approved unpaid":
      return ["REJECTED", "DELETED"];
    case "Active":
      return ["PAUSED", "DELETED"];
    case "Paused":
      return ["ACTIVE", "DELETED"];
    case "Deleted":
      return [];
    default:
      return ["DELETED"];
  }
}
