BEGIN;
CREATE TABLE "ListingPricePoint" (
  id SERIAL PRIMARY KEY,
  "listingId" TEXT NOT NULL REFERENCES "Listing"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  price DECIMAL(12,2) NOT NULL,
  currency TEXT NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "ListingPricePoint_listingId_id_idx" ON "ListingPricePoint" ("listingId", id);

CREATE FUNCTION listing_price_visible(ad "Listing") RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT ad.status='ACTIVE' AND (ad."expiresAt" IS NULL OR ad."expiresAt">CURRENT_TIMESTAMP)
    AND (ad."listingPaymentMode"='FREE' OR EXISTS (
      SELECT 1 FROM "Transaction" t WHERE t."listingId"=ad.id AND t.type='LISTING_FEE'
        AND t.status='SUCCEEDED' AND (t.provider='wallet' OR t.metadata->'verifiedListingPayment'='true'::jsonb)
    ));
$$;

CREATE FUNCTION track_listing_price() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE last_point "ListingPricePoint"%ROWTYPE;
BEGIN
  IF NOT listing_price_visible(NEW) THEN RETURN NEW; END IF;
  SELECT * INTO last_point FROM "ListingPricePoint" WHERE "listingId"=NEW.id ORDER BY id DESC LIMIT 1;
  IF NOT FOUND OR (last_point.price,last_point.currency) IS DISTINCT FROM (NEW.price,NEW.currency) THEN
    INSERT INTO "ListingPricePoint" ("listingId",price,currency) VALUES (NEW.id,NEW.price,NEW.currency);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER listing_public_price AFTER INSERT OR UPDATE OF status,price,currency,"listingPaymentMode","expiresAt"
  ON "Listing" FOR EACH ROW EXECUTE FUNCTION track_listing_price();

-- The first observation is today, even if the listing is older.
INSERT INTO "ListingPricePoint" ("listingId",price,currency)
  SELECT l.id,l.price,l.currency FROM "Listing" l WHERE listing_price_visible(l);
COMMIT;
