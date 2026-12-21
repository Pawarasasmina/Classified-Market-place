# B05 pilot test results

Run on 17 December 2026 with Chrome controlled by Playwright, a separate Next.js site, the NestJS API and a temporary PGlite database built from the Prisma schema. All accounts and ads were synthetic. The temporary environment was removed after testing.

| Scenario | Method | Observed result |
| --- | --- | --- |
| Draft and review | Seller API and database | Reopened the saved draft and submitted it. Draft and pending states stayed private. No wallet ledger entry was added. |
| Free approval twice | Chrome, two admin tabs, database | Both approvals returned success. One approval notification was stored. Publication and expiry timestamps stayed identical and no fee was created. |
| Rejection and resubmission | Seller and admin APIs | The seller could read the reason. Editing the title returned the ad to pending review. |
| Paid approval twice | API, database and Chrome | After three free slots were used, the next approval created one AED 25 request. The seller saw Approved unpaid. Manual confirmation returned 403 and adding a success status to the checkout URL left the request pending. |
| Withdrawal | Listing service and public API | Removing the unpaid ad cancelled the fee. A simulated late confirmation on another withdrawn ad failed. Both ads stayed private. |
| Payment confirmation | Payment service with simulated adapter and public API | Wrong amount, currency, reference and unverified events failed. A matching event published the ad. Replay preserved both timestamps and one fee record. |
| Sold and removed | Listing service, API and Chrome | Previously active listings disappeared from public results and direct links. Direct reapproval failed. |
| Expiry | Database fixture, API and Chrome | Immediately after setting expiry in the past, the ad disappeared from search, profile and public detail while its stored status was still active. The later sweep marked it expired. |

The final signed-out search for B05 showed only the successfully paid test ad. Public detail API requests for hidden ads returned HTTP 404. The streamed Next.js pages returned HTTP 200 with no listing content. Clients that need a status code should use the public API.

Repeated test sign-ins reached the local login rate limit. The remaining lifecycle changes used the application services directly, with public visibility checked over HTTP. Chrome covered admin approval, seller checkout and public views. The run did not test a real A14 gateway, signature verification, live Elasticsearch indexing or simultaneous database writes.

## Browser captures

[Seller listings](seller.png) · [Pending checkout](checkout.png) · [Signed-out search](search.png)
