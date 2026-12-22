# B12 pilot rollout

## Pilot with uploads paused

Set MEDIA_STORAGE_DRIVER=disabled on the API and NEXT_PUBLIC_MEDIA_UPLOADS_ENABLED=false on the web host before building. This mode keeps production validation and disables new listing photo, advertisement image and private storage writes without requiring AWS or ClamAV. It does not copy existing uploads. Preserve the original uploads volume or existing public origin across deployment. To restore uploads, provision the services below, switch the API to s3, then rebuild the web app with the upload flag enabled.

## Provisioning

Deploy [B12-media.yaml](B12-media.yaml) as an AWS CloudFormation stack. This creates billable resources. The stack retains both buckets on deletion. Keep the distribution and its domain stable across API releases because the database stores absolute URLs.

In the API environment set `NODE_ENV=production` and `MEDIA_STORAGE_DRIVER=s3`. Map the stack outputs below.

| Output | Variable |
| --- | --- |
| Region | AWS_REGION |
| PublicBucket | MEDIA_PUBLIC_BUCKET |
| PrivateBucket | MEDIA_PRIVATE_BUCKET |
| CdnUrl | MEDIA_CDN_URL |

Grant the API role `s3:PutObject` on the photo bucket's `listing-images/*` and `advertisement-banners/*`. A11 also needs `s3:GetBucketPublicAccessBlock` on the document bucket and `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` on its `seller-documents/*`. Never add this bucket to a CDN. Use workload credentials.

Run clamd on a private interface next to the API, keep signatures updated and allow streams of at least 5 MiB. Set `MEDIA_CLAMAV_HOST` and `MEDIA_CLAMAV_PORT` (3310). For local testing run `docker compose -f docker-compose.media.yml up -d` from the repository root and use 127.0.0.1. Wait for signature initialization. The scanner protocol carries raw bytes over TCP. Keep it off public networks. Local development without a scanner still decodes and rewrites images. S3 and private uploads require an explicit clean scan.

## Existing photos

Back up the database and local uploads. From apps/api run `npm run media:migrate` for a read-only inventory and decode check. Keep the output private. Review missing or invalid originals for restoration or re-upload and check unlinked references separately. External URLs and sample folders stay unchanged.

With S3 and clamd configured, run `npm run media:migrate -- --apply` with the original volume mounted. Each eligible public asset is scanned, re-encoded, uploaded and checked against the CDN by SHA-256 before updating database links in a transaction. Successful rows drop out of subsequent runs. Retain the old volume and mapping until verification. Reindex listing search with `npm run es:reindex-listings` when enabled. To roll back, restore the affected rows and URLs using the backup and MediaAsset.metadata.legacy mapping, remount the old volume and refresh search.

## Acceptance checks

1. Upload a JPEG, PNG or WebP of up to 5 MiB and 25 megapixels. Retry with the same uploadKey, user, listing and bytes. Expect one asset. The SDK allows three attempts for transient failures. Check that search cards load the 480 px maximum WebP and detail pages load the full photo. Replace the API instance and open both HTTPS URLs from a second device.
2. Try corrupt images, oversized files and a scanner test detection. Stop clamd and retry a clean upload. Confirm rejection with no new database row. If a photo must be withdrawn, remove both objects and invalidate both CloudFront paths. Review orphaned uploads after interrupted writes.
3. A11 imports MediaModule and injects PrivateDocumentStorage. Call store(buffer, mimeType) for JPEG, PNG, WebP or PDF up to 5 MiB. PDFs get signature and EOF checks plus antivirus scanning. Keep the returned id, MIME type and size in the protected document record. Authorize and audit before read(id) and remove(id). Send bytes as a private, no-store attachment. Test unauthorized reads and retention in A11. Verify anonymous S3 reads fail and the document has no MediaAsset or gallery URL.
