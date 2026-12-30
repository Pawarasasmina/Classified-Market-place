import { Comparison } from "@/components/marketplace/comparison";
import { fetchListing } from "@/lib/marketplace-api";
export default async function ComparePage({
  searchParams,
}: {
  searchParams: Promise<{ ids?: string }>;
}) {
  const raw = (await searchParams).ids;
  const requested = [
    ...new Set(
      (typeof raw === "string" ? raw : "")
        .split(",")
        .filter((id) => /^[a-zA-Z0-9_-]{1,100}$/.test(id)),
    ),
  ].slice(0, 4);
  const items = (
    await Promise.all(requested.map((id) => fetchListing(id)))
  ).filter((item) => item !== null && item !== undefined);
  return (
    <Comparison key={requested.join()} requested={requested} items={items} />
  );
}
