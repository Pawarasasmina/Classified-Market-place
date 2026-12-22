BEGIN;

-- CreateTable
CREATE TABLE "geo_regions" (
    "slug" TEXT NOT NULL,
    "english" TEXT NOT NULL,
    "arabic" TEXT NOT NULL,
    "south" DOUBLE PRECISION NOT NULL,
    "west" DOUBLE PRECISION NOT NULL,
    "north" DOUBLE PRECISION NOT NULL,
    "east" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "geo_regions_pkey" PRIMARY KEY ("slug")
);

-- CreateTable
CREATE TABLE "SearchChange" (
    "kind" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "revision" BIGSERIAL NOT NULL,
    "action" TEXT NOT NULL,
    "changedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "completedAt" TIMESTAMPTZ(3),
    "lagMs" INTEGER,

    CONSTRAINT "SearchChange_pkey" PRIMARY KEY ("kind","sourceId")
);

-- CreateIndex
CREATE INDEX "SearchChange_completedAt_availableAt_idx" ON "SearchChange"("completedAt", "availableAt");

-- CreateIndex
CREATE INDEX "SearchChange_revision_idx" ON "SearchChange"("revision");

-- Approximate search windows, not administrative boundaries.
INSERT INTO geo_regions VALUES
 ('dubai','Dubai','دبي',24.95,55.00,25.36,55.55),
 ('dubai-marina','Dubai Marina','دبي مارينا',25.060,55.125,25.101,55.161),
 ('downtown-dubai','Downtown Dubai','وسط مدينة دبي',25.179,55.262,25.209,55.294),
 ('abu-dhabi','Abu Dhabi','أبوظبي',24.32,54.30,24.56,54.68),
 ('sharjah','Sharjah','الشارقة',25.27,55.34,25.41,55.62),
 ('ajman','Ajman','عجمان',25.35,55.42,25.48,55.63);

-- The trigger only records IDs. The worker always re-reads the public projection.
CREATE FUNCTION search_enqueue(entity text, source_id text, operation text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF source_id IS NULL THEN RETURN; END IF;
  INSERT INTO "SearchChange" ("kind","sourceId","action","changedAt","availableAt")
  VALUES (entity,source_id,operation,clock_timestamp(),clock_timestamp())
  ON CONFLICT ("kind","sourceId") DO UPDATE SET
    revision = EXCLUDED.revision, action = EXCLUDED.action,
    "changedAt" = EXCLUDED."changedAt", "availableAt" = EXCLUDED."availableAt",
    attempts = 0, "completedAt" = NULL, "lagMs" = NULL;
END $$;

CREATE FUNCTION search_capture() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  item jsonb;
  owner_id text;
BEGIN
  item := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  IF TG_TABLE_NAME='Listing' THEN
    PERFORM search_enqueue('listing',item->>'id',TG_OP);
    PERFORM search_enqueue('user',item->>'sellerId','REFRESH');
    IF TG_OP='UPDATE' AND OLD."sellerId" <> NEW."sellerId" THEN
      PERFORM search_enqueue('user',OLD."sellerId",'REFRESH');
    END IF;
  ELSIF TG_TABLE_NAME IN ('User','SellerProfile','SellerRating') THEN
    owner_id := CASE TG_TABLE_NAME WHEN 'User' THEN item->>'id'
      WHEN 'SellerProfile' THEN item->>'userId' ELSE item->>'sellerId' END;
    IF TG_TABLE_NAME <> 'SellerRating' THEN
      PERFORM search_enqueue('listing',id,'REFRESH') FROM "Listing" WHERE "sellerId"=owner_id ORDER BY id;
    END IF;
    PERFORM search_enqueue('user',owner_id,CASE WHEN TG_TABLE_NAME='User' THEN TG_OP ELSE 'REFRESH' END);
  ELSIF TG_TABLE_NAME='Category' THEN
    PERFORM search_enqueue('listing',id,'REFRESH') FROM "Listing" WHERE "categoryId"=item->>'id' ORDER BY id;
  ELSE
    PERFORM search_enqueue('listing',item->>'listingId','REFRESH');
    IF TG_OP='UPDATE' AND OLD."listingId" IS DISTINCT FROM NEW."listingId" THEN
      PERFORM search_enqueue('listing',OLD."listingId",'REFRESH');
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER search_listing AFTER INSERT OR UPDATE OR DELETE ON "Listing" FOR EACH ROW EXECUTE FUNCTION search_capture();
CREATE TRIGGER search_user AFTER INSERT OR UPDATE OF "name","role","deactivatedAt","avatarUrl","isEmailVerified","isPhoneVerified","sellerPriorityTier","reputationScore" OR DELETE ON "User" FOR EACH ROW EXECUTE FUNCTION search_capture();
CREATE TRIGGER search_category AFTER UPDATE OF name,slug ON "Category" FOR EACH ROW EXECUTE FUNCTION search_capture();
CREATE TRIGGER search_profile AFTER INSERT OR UPDATE OR DELETE ON "SellerProfile" FOR EACH ROW EXECUTE FUNCTION search_capture();
CREATE TRIGGER search_rating AFTER INSERT OR UPDATE OR DELETE ON "SellerRating" FOR EACH ROW EXECUTE FUNCTION search_capture();
CREATE TRIGGER search_image AFTER INSERT OR UPDATE OR DELETE ON "ListingImage" FOR EACH ROW EXECUTE FUNCTION search_capture();
CREATE TRIGGER search_payment AFTER INSERT OR UPDATE OR DELETE ON "Transaction" FOR EACH ROW EXECUTE FUNCTION search_capture();
CREATE TRIGGER search_boost AFTER INSERT OR UPDATE OR DELETE ON "Boost" FOR EACH ROW EXECUTE FUNCTION search_capture();
CREATE TRIGGER search_saved AFTER INSERT OR DELETE ON "SavedListing" FOR EACH ROW EXECUTE FUNCTION search_capture();

INSERT INTO "SearchChange" ("kind","sourceId","action")
SELECT 'listing',id,'BACKFILL' FROM "Listing" UNION ALL SELECT 'user',id,'BACKFILL' FROM "User"
ON CONFLICT DO NOTHING;

COMMIT;
