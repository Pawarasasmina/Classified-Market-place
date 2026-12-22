export type SearchCriteria = {
  bounds?: string;
  search?: string;
  categorySlug?: string;
  location?: string;
  centerLatitude?: number;
  centerLongitude?: number;
  radiusKilometers?: number;
  minPrice?: number;
  maxPrice?: number;
  attributeFilters?: string;
  sort: string;
};

export type SearchChannels = { inApp: boolean; email: boolean; priceDrops: boolean };
export type SavedSearch = SearchChannels & { id: string; criteria: SearchCriteria };

export function describeSearch(criteria: SearchCriteria) {
  const params = new URLSearchParams();
  const names = { bounds: "bounds", search: "q", categorySlug: "category", location: "location", centerLatitude: "lat", centerLongitude: "lng", radiusKilometers: "radiusKm", minPrice: "minPrice", maxPrice: "maxPrice", sort: "sort" } as const;
  for (const [field, name] of Object.entries(names)) {
    const value = criteria[field as keyof typeof names];
    if (value != null) params.set(name, String(value));
  }
  const attributes = Object.entries(JSON.parse(criteria.attributeFilters || "{}") as Record<string, string | number | boolean>);
  for (const [field, value] of attributes) params.set("attr_" + field, String(value));
  const labels = [
    criteria.bounds && !criteria.location && "Map area",
    criteria.search, criteria.categorySlug?.replaceAll("-", " "), criteria.location,
    criteria.radiusKilometers && `Within ${criteria.radiusKilometers} km`,
    criteria.minPrice != null && `From ${criteria.minPrice.toLocaleString("en-US")}`,
    criteria.maxPrice != null && `Up to ${criteria.maxPrice.toLocaleString("en-US")}`,
    ...attributes.map(([key, value]) => `${key.replaceAll("_", " ")} ${value}`),
  ].filter(Boolean);
  return { href: "/search?" + params.toString(), label: labels.join(" · ") };
}
