# B02 → A04 · Category IDs and form checks

Snapshot on 16 December 2026 from the configured development database. Use `GET /categories` to refresh IDs in each environment. Each row's parent is the path one level above it. Use `parentId` for lookups. The IDs below are examples for integration testing and can differ in another database.

## Quota and fee integration

- A seller selects an active leaf. The web app sends `categorySlug`. The API resolves the leaf and passes `sellerId, category.id` to `getSellerListingPolicy` for both direct posting and draft publication. The listing saves that same ID.
- A04 owns fee and allowance decisions, including parent fallback. Test a root override, an intermediate override and a leaf override on Motors / Cars / BMW. Test Vehicles separately. It has a different root. Compare the generic quota display with the selected category's effective policy.
- The HTTP tests check the ID at the policy boundary with mocked persistence. They do not calculate a live fee.

## Existing ads and setup

Read-only scan of 52 categories and 189 ads across all statuses. Counts overlap. Extra counts ads with stored keys outside today's schema. Conflicts count ads missing a required value or having an incompatible type or option. No records were changed.

- The 10 property leaves with zero fields cover 58 ads. Configure them in Admin → Categories → Subcategories before expecting field validation there. Confirm the applicable fields separately for housing, commercial property and land. The configured `apartments` and unconfigured `apartment` are different categories.
- The current Jobs fields are optional. Enable Required on the applicable leaf to make a question mandatory. Inherited questions are copied when a child is created or explicitly imported with parent questions.
- Review the two Apple ads and one Cars ad with conflicts. Cars now has children. Select the applicable child and correct the values when editing. Same-category edits preserve retired keys. Changing category starts a new set of answers.
- Before a bulk change, export the affected categories and listings. Keep question keys case-sensitive. Try a required field, a retired option and a label change on a test copy, then verify an old ad still displays and corrections submit successfully.

## Category reference

| Path | ID | Posting | Fields | Ads | Extra | Conflicts |
|---|---|---|---:|---:|---:|---:|
| electronics | `391fcf11-39a3-4247-a5b9-57d322d82808` | Parent | 5 | 0 | 0 | 0 |
| electronics / home-appliances | `9d5efa4b-d2f0-4a87-8667-687f23186d97` | Leaf | 5 | 5 | 0 | 0 |
| electronics / laptops-and-computers | `83ce358c-e348-49c6-bfd2-7d979354d20c` | Parent | 5 | 0 | 0 | 0 |
| electronics / laptops-and-computers / dell | `7952cbed-e632-4d47-bb1f-efc7157f0855` | Leaf | 5 | 5 | 0 | 0 |
| electronics / laptops-and-computers / lenovo | `aa1846dd-3f0b-473d-96e0-aca95366b981` | Leaf | 5 | 6 | 0 | 0 |
| electronics / mobile-phones-and-tablets | `a7c40aa7-fae0-47b3-8fb3-59b8e2862085` | Parent | 5 | 0 | 0 | 0 |
| electronics / mobile-phones-and-tablets / apple | `1a36c612-6356-4c37-a5cd-df95585d68d4` | Leaf | 5 | 8 | 0 | 2 |
| electronics / mobile-phones-and-tablets / samsung | `464b917f-cb77-49f4-8c7e-3f9f24bb08ef` | Leaf | 5 | 5 | 0 | 0 |
| electronics / tvs-audio-and-cameras | `9b5f725c-b1dd-4c11-9046-0f50d72505cf` | Leaf | 5 | 5 | 0 | 0 |
| jobs | `87ba60dc-2cdb-4081-ad83-630336e1ee24` | Parent | 3 | 0 | 0 | 0 |
| jobs / education-and-teaching | `f4ee6ed2-fc38-41c4-a818-8b9bde74e44f` | Leaf | 3 | 5 | 0 | 0 |
| jobs / healthcare-and-medical | `b62f64eb-5478-4c25-a028-89ba4545faa4` | Parent | 3 | 0 | 0 | 0 |
| jobs / healthcare-and-medical / general-practitioner | `49b137ab-8305-4e46-9f98-6490aadfee50` | Leaf | 3 | 5 | 0 | 0 |
| jobs / healthcare-and-medical / registered-nurse-icu | `8e74fb8e-cbc0-48a2-9516-9345be4f0bb8` | Leaf | 3 | 5 | 0 | 0 |
| jobs / it-and-software-development | `4b4b3c78-b854-4532-bec0-494140928331` | Parent | 3 | 0 | 0 | 0 |
| jobs / it-and-software-development / backend-engineer | `4f3de4fd-f8e2-4d13-8241-ce3839823cea` | Leaf | 3 | 5 | 0 | 0 |
| jobs / it-and-software-development / devops-engineer | `9d8b93f2-6cb2-4d85-ab92-23495b6f9302` | Leaf | 3 | 5 | 0 | 0 |
| jobs / it-and-software-development / frontend-developer | `45ef470c-2996-4d07-9e4a-3d602935229e` | Leaf | 3 | 5 | 0 | 0 |
| jobs / sales-and-marketing | `b0fc1cf6-1726-424e-8c43-04b6b1f57ff0` | Parent | 3 | 0 | 0 | 0 |
| jobs / sales-and-marketing / performance-marketer | `3c6bfadf-6dac-4bdb-97dc-67edad9f031d` | Leaf | 3 | 5 | 0 | 0 |
| motors | `1e168590-4429-40a6-aff4-1753ace49897` | Parent | 0 | 0 | 0 | 0 |
| motors / cars | `2230b7fc-dbf4-4f9a-aece-44bc1aae37a2` | Parent | 5 | 1 | 0 | 1 |
| motors / cars / bmw | `d0ff9bfc-cc51-4793-9761-aeaa72dc0062` | Leaf | 5 | 5 | 0 | 0 |
| motors / cars / honda | `5537a569-a457-4c41-8447-a68dfba7ec40` | Leaf | 5 | 5 | 0 | 0 |
| motors / cars / mercedes-benz | `acdaae44-1c97-46dd-8040-3c509b55b515` | Leaf | 5 | 5 | 0 | 0 |
| motors / cars / tesla | `78b487a0-5e60-4b5b-acfb-83934623b118` | Leaf | 5 | 5 | 0 | 0 |
| motors / cars / toyota | `a514dc70-1197-45c9-8096-e3619b76b317` | Leaf | 5 | 5 | 0 | 0 |
| property | `0530194e-77f8-4107-bfc7-0da9f89b4e97` | Parent | 0 | 0 | 0 | 0 |
| property / apartments | `bf87a6ee-e3cd-4b28-acf4-e2e04e26ecfb` | Leaf | 5 | 6 | 0 | 0 |
| property / commercial-for-rent | `f490b435-4236-4fe8-bb5a-a655150d703b` | Parent | 0 | 0 | 0 | 0 |
| property / commercial-for-rent / office-space | `94d9ce8e-5edb-4002-b42a-c57cf535e70d` | Leaf | 0 | 5 | 5 | 0 |
| property / commercial-for-rent / retail-store | `eaee41bc-1300-46b6-a8f8-456c535c2548` | Leaf | 0 | 5 | 5 | 0 |
| property / commercial-for-rent / warehouse | `32c82742-d55a-473c-b5b4-d4f0ca368f76` | Leaf | 0 | 5 | 5 | 0 |
| property / commercial-for-sale | `c1a7f379-f923-44b2-a190-6a8106e932f4` | Leaf | 0 | 5 | 5 | 0 |
| property / land-and-plots | `011cf295-0f2c-4dcf-8ba8-635a5f247c65` | Leaf | 0 | 5 | 5 | 0 |
| property / residential-for-rent | `e25e2168-d044-4a41-86d9-5b176f1332d6` | Parent | 0 | 0 | 0 | 0 |
| property / residential-for-rent / apartment | `2efd1506-38bc-413a-93d8-3a06ea0b54b3` | Leaf | 0 | 12 | 5 | 0 |
| property / residential-for-rent / penthouse | `72fd2e89-3b52-40d0-93b3-2323f30dcbd5` | Leaf | 0 | 5 | 5 | 0 |
| property / residential-for-rent / studio | `1fde3b82-c098-4afd-9775-3309468d3ddc` | Leaf | 0 | 5 | 5 | 0 |
| property / residential-for-rent / villa-house | `3fe7e1f8-75fc-4329-8493-82d109204dd3` | Leaf | 0 | 5 | 5 | 0 |
| property / residential-for-sale | `58dd2249-8550-4563-bff3-9b1c09aded26` | Parent | 0 | 0 | 0 | 0 |
| property / residential-for-sale / townhouse | `ea434f44-9a16-494e-89e0-fd31ee75ee85` | Leaf | 0 | 6 | 5 | 0 |
| services | `28b28f4e-d4eb-49a2-85b8-aa7e3e434c13` | Parent | 3 | 0 | 0 | 0 |
| services / home-maintenance-and-repair | `b7aa2f3a-2ce1-444d-8536-68f4c553b192` | Parent | 3 | 0 | 0 | 0 |
| services / home-maintenance-and-repair / emergency-plumbing-service | `b9eb6240-e49c-43d9-93e5-1c2c85c18f0b` | Leaf | 3 | 5 | 0 | 0 |
| services / legal-and-financial-services | `67b38975-1a76-46ed-a491-d52081e1d80c` | Leaf | 3 | 5 | 0 | 0 |
| services / web-and-software-development | `9a18c0e5-ee94-48d1-bd3f-c92e0c112d59` | Parent | 3 | 0 | 0 | 0 |
| services / web-and-software-development / custom-crm-and-architecture | `21347a84-d6de-47f6-8ccc-4283a0a95b50` | Leaf | 3 | 5 | 0 | 0 |
| vehicles | `87dd4801-6a1e-4dc3-9fef-f82240982fa5` | Parent | 2 | 0 | 0 | 0 |
| vehicles / boats-and-watercraft | `e24879de-a684-40c0-9cbd-b5589ff67c01` | Leaf | 2 | 5 | 5 | 0 |
| vehicles / heavy-equipment | `15645cc8-a972-4d40-a976-5a308286b2a2` | Leaf | 2 | 5 | 5 | 0 |
| vehicles / motorcycles | `283f8ec3-33bb-47bd-988c-1d0f07d57844` | Leaf | 2 | 5 | 5 | 0 |
