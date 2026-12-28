CREATE TABLE "ListingReviewEvent" (
  "id" TEXT PRIMARY KEY,
  "listingId" TEXT REFERENCES "Listing"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "actorId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "note" TEXT NOT NULL,
  "evidence" JSONB NOT NULL,
  "appealKey" TEXT UNIQUE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "ListingReviewEvent_listingId_createdAt_idx" ON "ListingReviewEvent"("listingId", "createdAt");
CREATE INDEX "ListingReviewEvent_action_createdAt_idx" ON "ListingReviewEvent"("action", "createdAt");
