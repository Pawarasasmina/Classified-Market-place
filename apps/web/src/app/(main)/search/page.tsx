import { SearchPageClient } from "@/components/marketplace/search-page-client";
import { unstable_noStore as noStore } from "next/cache";
import {
  fetchCategories,
  fetchListings,
  fetchListingsStrict,
  MarketplaceApiError,
} from "@/lib/marketplace-api";
import type { AttributeField, MarketplaceCategory } from "@/lib/marketplace";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type SearchPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function normalizeSort(sort: string | undefined) {
  if (sort === "distance") return "distance" as const;
  if (sort === "newest") return "newest" as const;
  if (sort === "price_asc") return "price_asc" as const;
  if (sort === "price_desc") return "price_desc" as const;
  return "recommended" as const;
}

function readFirst(value: string | string[] | undefined) {
  if (Array.isArray(value)) {
    return value[0];
  }

  return value;
}

function numberParam(value: string | undefined) {
  if (!value?.trim()) return undefined;
  const next = Number(value);
  return Number.isFinite(next) ? next : undefined;
}

function coerceAttributeValue(field: AttributeField, value: string) {
  if (!value.trim()) {
    return undefined;
  }

  if (field.type === "number") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  if (field.type === "toggle") {
    if (value === "true") return true;
    if (value === "false") return false;
    return undefined;
  }

  return value.trim();
}

function findSelectedCategory(
  categories: MarketplaceCategory[],
  slug: string | undefined,
) {
  return slug ? categories.find((category) => category.slug === slug) : undefined;
}

function buildAncestorCategorySlugs(
  categories: MarketplaceCategory[],
  selectedSlug: string | undefined,
) {
  if (!selectedSlug) {
    return [];
  }

  const categoryBySlug = new Map(
    categories.map((category) => [category.slug, category]),
  );
  const ancestors: string[] = [];
  const seen = new Set<string>();
  let current = categoryBySlug.get(selectedSlug);

  while (current?.parentSlug && !seen.has(current.parentSlug)) {
    ancestors.push(current.parentSlug);
    seen.add(current.parentSlug);
    current = categoryBySlug.get(current.parentSlug);
  }

  return ancestors;
}

export default async function SearchPage(props: SearchPageProps) {
  noStore();
  const searchParams = await props.searchParams;
  const q = readFirst(searchParams.q)?.trim() ?? "";
  const category = readFirst(searchParams.category) ?? "";
  const location = readFirst(searchParams.location)?.trim() ?? "";
  const bounds = readFirst(searchParams.bounds);
  const box = bounds?.split(",").map(numberParam);
  const invalidBox = box && (box.length !== 4 || box.some(n => n == null) ||
    box[0]! < -90 || box[1]! < -180 || box[2]! > 90 || box[3]! > 180 ||
    box[0]! >= box[2]! || box[1]! >= box[3]!);
  const latitude = numberParam(readFirst(searchParams.lat));
  const longitude = numberParam(readFirst(searchParams.lng));
  const radiusKilometers = numberParam(readFirst(searchParams.radiusKm));
  const minPrice = readFirst(searchParams.minPrice) ?? "";
  const maxPrice = readFirst(searchParams.maxPrice) ?? "";
  const rawSort = readFirst(searchParams.sort);
  const sort = normalizeSort(rawSort);
  const customerPreview = readFirst(searchParams.view) === "customer";

  const categories = await fetchCategories();
  const selectedCategory = findSelectedCategory(categories, category);
  const selectedCategoryFields = selectedCategory?.schema ?? [];

  const attributeValues = Object.fromEntries(
    selectedCategoryFields.flatMap((field) => {
      const rawValue = readFirst(searchParams[`attr_${field.key}`]) ?? "";
      return rawValue.trim() ? [[field.key, rawValue]] : [];
    }),
  );

  const attributeFilters = Object.fromEntries(
    selectedCategoryFields.flatMap((field) => {
      const rawValue = attributeValues[field.key];
      const typedValue = rawValue ? coerceAttributeValue(field, rawValue) : undefined;
      return typedValue === undefined ? [] : [[field.key, typedValue]];
    }),
  );

  const listingQuery = {
    bounds,
    search: q || undefined,
    categorySlug: category || undefined,
    attributeFilters,
    location: location || undefined,
    centerLatitude: latitude,
    centerLongitude: longitude,
    radiusKilometers,
    minPrice: numberParam(minPrice),
    maxPrice: numberParam(maxPrice),
    sort,
    includeAnalytics: false,
    includeSellerRatings: false,
    take: 12,
  };

  const invalidLocation =
    invalidBox || (sort === 'distance' && (latitude == null || longitude == null)) ||
    (latitude != null && Math.abs(latitude) > 90) ||
    (longitude != null && Math.abs(longitude) > 180) ||
    (readFirst(searchParams.radiusKm)?.trim() &&
      (latitude == null || longitude == null || radiusKilometers == null ||
        radiusKilometers < 1 || radiusKilometers > 500));
  const invalidPrice =
    (minPrice.trim() && (listingQuery.minPrice == null || listingQuery.minPrice < 0)) ||
    (maxPrice.trim() && (listingQuery.maxPrice == null || listingQuery.maxPrice < 0)) ||
    (listingQuery.minPrice != null && listingQuery.maxPrice != null &&
      listingQuery.minPrice > listingQuery.maxPrice);
  const filterError = invalidLocation
    ? "Choose a valid map area or a pin with a radius of 1 to 500 km. Distance sorting needs a center."
    : invalidPrice
      ? "Enter non-negative prices with the minimum at or below the maximum."
      : undefined;
  // An empty result is final. Only retry in the browser after an API outage.
  let recoverListings = false;
  const matchingListings = filterError
    ? []
    : await fetchListingsStrict(listingQuery).catch((error: unknown) => {
        if (!(error instanceof MarketplaceApiError) || error.status < 500) throw error;
        recoverListings = true;
        return [];
      });
  const shouldShowRelated =
    !recoverListings &&
    !filterError &&
    matchingListings.length === 0 &&
    selectedCategory &&
    !Object.keys(attributeFilters).length &&
    !q &&
    !location &&
    !bounds &&
    !latitude &&
    !longitude &&
    !radiusKilometers &&
    !minPrice &&
    !maxPrice;
  const ancestorCategorySlugs = shouldShowRelated
    ? buildAncestorCategorySlugs(categories, selectedCategory.slug)
    : [];
  let relatedListings: Awaited<ReturnType<typeof fetchListings>> = [];
  let relatedScopeLabel = "recent marketplace listings";

  if (shouldShowRelated) {
    for (const ancestorSlug of ancestorCategorySlugs) {
      const ancestorCategory = findSelectedCategory(categories, ancestorSlug);
      const ancestorListings = await fetchListings({
        ...listingQuery,
        categorySlug: ancestorSlug,
      });

      if (ancestorListings.length) {
        relatedListings = ancestorListings;
        relatedScopeLabel = ancestorCategory?.name
          ? `${ancestorCategory.name.toLowerCase()}`
          : "a broader category";
        break;
      }
    }
  }

  const listings = matchingListings.length ? matchingListings : relatedListings;
  const isShowingRelatedListings =
    matchingListings.length === 0 && relatedListings.length > 0;

  return (
    <SearchPageClient
      key={JSON.stringify([searchParams, recoverListings])}
      initialMap={readFirst(searchParams.map) === "1"}
      criteria={{
        bounds,
        search: listingQuery.search,
        categorySlug: listingQuery.categorySlug,
        location: listingQuery.location,
        centerLatitude: latitude,
        centerLongitude: longitude,
        radiusKilometers,
        minPrice: listingQuery.minPrice,
        maxPrice: listingQuery.maxPrice,
        attributeFilters: JSON.stringify(attributeFilters),
        sort,
      }}
      filterError={filterError}
      recoverListings={recoverListings}
      apiBaseUrl={process.env.MARKETPLACE_API_URL ?? "http://127.0.0.1:3001"}
      categories={categories}
      listings={listings}
      selectedCategorySlug={category || undefined}
      query={q}
      location={location}
      latitude={latitude ?? null}
      longitude={longitude ?? null}
      radiusKilometers={radiusKilometers ?? null}
      minPrice={minPrice}
      maxPrice={maxPrice}
      sort={sort}
      attributeValues={attributeValues}
      customerPreview={customerPreview}
      isShowingRelatedListings={isShowingRelatedListings}
      relatedScopeLabel={relatedScopeLabel}
    />
  );
}
