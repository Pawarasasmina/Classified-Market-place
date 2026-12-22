"use server";

import { revalidatePath } from "next/cache";
import { requireSessionContext } from "@/lib/auth-dal";
import { requestSavedSearches } from "@/lib/marketplace-api";
import { describeSearch, type SearchCriteria, type SearchChannels } from "@/lib/saved-searches";

export async function saveSearch(criteria: SearchCriteria) {
  const { accessToken } = await requireSessionContext(describeSearch(criteria).href);
  try {
    const result = await requestSavedSearches(accessToken, "POST", undefined, criteria);
    revalidatePath("/saved");
    return result.id;
  } catch {
    return null;
  }
}

export async function changeSearch(id: string, channels: SearchChannels | null) {
  const { accessToken } = await requireSessionContext("/saved");
  try {
    await requestSavedSearches(accessToken, channels ? "PATCH" : "DELETE", id, channels ?? undefined);
    revalidatePath("/saved");
    return true;
  } catch {
    return false;
  }
}
