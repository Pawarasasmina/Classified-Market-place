# B04 listing photos

## Pilot behavior

The wizard and listing editor accept up to 10 JPG, PNG or WebP originals, each at most 5 MiB. The browser saves pending files in IndexedDB under the signed-in user's ID and draft or edit scope. Reopening the same page in the same browser resumes pending files. Each interrupted file restarts from its first byte. Completed uploads are referenced by asset ID. Clearing site data removes unsynced files.

A seller can use **Save draft** once uploads finish, or wait for the 30-second autosave. On another device, open the saved draft in **My listings**. The first photo is the cover. Drag, move or use **Cover** to change it. Publishing clears the current browser recovery record. Use **Keep saved draft and start a new listing** to start another listing after saving.

## Inventory on 17 December 2026

Run `node scripts/inventory-listing-photos.cjs` from `apps/api` to refresh the read-only database inventory. The script writes a timestamped JSON report under the Git-ignored `.photo-inventory` directory outside the public uploads folder. Keep it private.

Seven ListingImage rows across seven listings matched seven MediaAsset IDs, URLs and byte counts. All seven files were present. There were four distinct SHA-256 hashes. The other 84 of 91 local media records had no current ListingImage URL match. Retain them pending owner and retention review. No migration or deletion was performed.

## B12 release check

1. Mount the same persistent directory on every API instance. Set `LISTING_IMAGE_UPLOAD_DIR` to its absolute path, containing only public listing photos. The API serves it at `/uploads/listing-images`. Keep identity documents outside all public mounts.
2. Set `API_PUBLIC_URL` to the public HTTPS API origin. Confirm the web host allows the 6 MB server action request and the API reverse proxy allows multipart uploads of 5 MiB plus framing.
3. Use an approved test seller and a known test image. Interrupt a multi-photo upload, reload and retry. Save the draft and verify one asset per original, exactly one cover and the intended order. Check full-size photos and a missing URL in the gallery.
4. Redeploy the API with a fresh application filesystem and the same mounted directory. Fetch the original from another device without a cached copy. Compare its SHA-256 and byte count with the source. Check that the public URL has no loopback hostname.
5. After B12, migrate only originals with documented permission. Copy to the approved store, compare hashes, preserve original paths and URLs for rollback, and update matching ListingImage and MediaAsset records together. Recheck galleries on the second device. Do not infer consent from shared content hashes.

The local storage test uses two fresh HTTP servers sharing a temporary directory. Production redeployment and physical second-device checks require the actual public host and durable mount.
