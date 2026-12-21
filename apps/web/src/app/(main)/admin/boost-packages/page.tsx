import { redirect } from "next/navigation";
import { BoostCatalog } from "@/components/marketplace/boost-catalog";
import { AdminActionFeedback } from "@/components/marketplace/admin-form-feedback";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { requireSessionContext } from "@/lib/auth-dal";
import {
  fetchAdminBoostPackages,
  fetchAdminCategories,
  fetchAdminPriorityRules,
} from "@/lib/marketplace-api";
type AdminBoostPackagesPageProps = {
  searchParams: Promise<{
    message?: string;
    package?: string;
  }>;
};

export default async function AdminBoostPackagesPage(
  props: AdminBoostPackagesPageProps,
) {
  const searchParams = await props.searchParams;
  const { accessToken, user } = await requireSessionContext(
    "/admin/boost-packages",
  );

  if (!hasAdminPermission(user.role, "BOOSTS_WRITE")) {
    redirect("/");
  }

  const [boostPackages, categories, priorityRules] = await Promise.all([
    fetchAdminBoostPackages(accessToken),
    fetchAdminCategories(accessToken),
    fetchAdminPriorityRules(accessToken),
  ]);
  const bySlug = new Map(categories.map((c) => [c.slug, c]));
  const options = categories
    .map((category) => {
      const path = [category.name];
      const seen = new Set([category.slug]);
      let parent = category.parentSlug;
      while (parent && !seen.has(parent)) {
        seen.add(parent);
        const node = bySlug.get(parent);
        if (!node) break;
        path.unshift(node.name);
        parent = node.parentSlug;
      }
      return { id: category.id, label: path.join(" / ") };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
  const packagePriorityRules = new Map(
    priorityRules
      .filter((rule) => rule.target === "BOOST_PACKAGE" && rule.boostPackageId)
      .map((rule) => [rule.boostPackageId, rule]),
  );

  return (
    <div className="page grid gap-6">
      <AdminActionFeedback
        status={searchParams.package}
        message={searchParams.message}
        messages={{
          created: "Boost package created.",
          updated: "Boost package updated.",
          deleted: "Boost package disabled.",
          invalid: "Check the package fields and try again.",
        }}
        successStatuses={["created", "updated", "deleted"]}
      />

      <BoostCatalog
        key={JSON.stringify([
          searchParams,
          boostPackages.map((p) => p.updatedAt),
          priorityRules.map((r) => [r.id, r.weight, r.isActive]),
        ])}
        categories={options}
        packages={boostPackages.map((p) => {
          const rule = packagePriorityRules.get(p.id);
          return {
            ...p,
            weight: rule?.weight ?? 0,
            ranking: rule?.isActive ?? false,
          };
        })}
      />
    </div>
  );
}
