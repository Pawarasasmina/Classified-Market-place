-- Retain previous receipts without treating them as payment for a renewal.
ALTER TABLE "Listing" ADD COLUMN "feeCycleStartedAt" TIMESTAMP(3);
