# Camera, photo reports and duplicate review

## Listing photos

Open Sell → Photos or edit an existing listing and select Take photo. The browser asks for video access only. Capture creates a JPEG preview. Retake opens the camera again. Use photo sends the image through the existing draft and upload flow. Closing the camera stops the video tracks. Camera access requires a supported device and a secure browser context such as HTTPS or localhost. A device file picker is available as a fallback. Existing upload limits and the media enablement switch still apply.

## Photo reports

A signed-in buyer can report the whole ad or select a particular photo under Report this listing. New reasons include photo reuse, inappropriate images, misleading text, incorrect pricing, payment scams and unavailable items. The API looks up the selected photo on that listing and records its position and image ID in the existing report reason. The review screen uses the ID to display the current photo if still available. No permanent copy of the image is kept. A seller cannot report their own ad.

Report staff can update the case. Changing the listing requires moderation permission. Approval and activation must use the normal listing workflow so payment and review checks still apply.

## Risk review and appeals

Open Admin → Listings → Risk review & appeals or use Compare & review risk on a report. Choose pending, live or reported listings. Search by title or ID. The matches-only switch applies to the current page of 12. Each ad displays up to five of the strongest candidate matches with seller relationship, title and description overlap, photo evidence, dates, prices and review links.

The text percentages measure shared unique words over all unique words after normalization. They are not probabilities. Similar text and photo reuse are weighted separately. Each contributes at most once. Moderators can approve or reject pending listings and pause live listings. Mark false alert leaves an active ad public and records the decision against the current evidence. A change to the evidence can require another review. A listing decision does not close the buyer report automatically. Use Manage reports to resolve or dismiss the case.

## 360° product spin

Enable Use gallery for a 360° product spin after uploading eight to ten distinct frames. Put them in rotation order and preview before submission. Listing approval controls public visibility. The spin uses the same gallery and the reserved boolean attribute `__spin`. Ordinary galleries stay unchanged. Drag, use arrow keys, select individual angles, start automatic rotation, change zoom or expand to the viewport. Frame order and photographic coverage depend on the seller. This is a photo sequence, without AI reconstruction or panoramic room navigation.

## Local checks

Verified capture, retake and upload in Chromium using a simulated camera at 390 px. Tested a photo report, comparison across two sellers and pausing the reported listing. Checked that concurrent false-alert requests created one decision and left the listing public. Verified that a seven-frame spin was rejected and an approved eight-frame spin rendered all frames. Keyboard controls, auto rotation, zoom, expansion and reset were exercised. No live database changes or new migrations are required for these updates on the existing B17 schema.
