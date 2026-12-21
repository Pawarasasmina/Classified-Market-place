import "server-only";

export function arePaidSellerActionsEnabled() {
  return process.env.MARKETPLACE_PAID_ACTIONS_ENABLED === "true";
}
