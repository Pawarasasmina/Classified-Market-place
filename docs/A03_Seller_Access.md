# A03 — Seller access

Reviewed the supplied Marketplace Meeting Add-ons Summary PDF (M01–M04, M13, M14, M21, M27) and Classified Marketplace TRD DOCX. Document content was used as product requirements within the requested A03 scope; unrelated architecture, billing, ratings and later-phase work was not introduced.

## Existing functionality retained

- Separate seller onboarding and configurable application fields.
- Admin seller list, approval/rejection/suspension, document requests and document review.
- Seller privilege tiers, tier assignment, badge configuration/assignment/removal.
- Approval checks for ordinary listing creation and draft publishing.
- Existing seller-action cache invalidation, including the root layout.

## Repairs

- A suspended seller cannot resubmit their application to clear the suspension. Approved profiles cannot accidentally resubmit themselves into pending status. The existing onboarding screen reflects these restrictions.
- Document submissions require content and respect required fields in the requested document form; ownership checks remain enforced.
- Admin seller decisions validate the selected tier exists and is active.
- Verification requires an approved seller. Revoking verification removes the verified badge; removing the verified badge clears verification and updates the legacy priority and user search projection. Verification review returns freshly loaded badge assignments.
- Public seller profiles and listing responses exclude hidden, inactive and expired badges; suspended profiles expose no badges. Expiry is evaluated at request time.
- Buyer listing cards no longer label sellers as verified merely because their email or phone is verified. Seller-profile verification also requires approved status.
- Admin moderation, admin listing activation, bulk import and seller edits that resubmit for moderation check seller approval.
- Internal admin review notes are omitted from public seller profiles.

## Validation

- All 14 focused A03 service regression tests pass, covering posting approval, suspended application submission, document content/ownership, verification eligibility/revocation, public badge filtering, private review notes, and suspended listing activation/editing.
- API production TypeScript check passes; web TypeScript and changed-file ESLint checks pass.
- Broader listing suite run: 9 failures among discovery/sort tests using May 2026 fixtures. Those tests were not changed as part of this task.
- Full API TypeScript check reports three errors in `messaging.service.spec.ts` (lines 437, 657, 658), outside A03.

No schema migration, production data update or deployment was performed. Tests use mocked persistence; live database and browser end-to-end acceptance remains to be run.
