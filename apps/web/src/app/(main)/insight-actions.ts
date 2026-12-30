"use server";
import { revalidatePath } from "next/cache";
import { requireSessionContext } from "@/lib/auth-dal";
import { apiRequest, MarketplaceApiError } from "@/lib/marketplace-api";
import type { Estimate, Quote } from "@/lib/listing-insights";

async function submit(
  path: string,
  body: unknown,
  page: string,
  method = "POST",
) {
  const { accessToken } = await requireSessionContext(page);
  try {
    await apiRequest(path, {
      method,
      accessToken,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (error) {
    return {
      error:
        error instanceof MarketplaceApiError
          ? error.message
          : "Could not save. Try again.",
    };
  }
  revalidatePath(page);
  return { error: "" };
}
const reviewPage = "/admin/listings/review";
function field(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}
function listing(form: FormData) {
  const id = field(form, "id");
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Invalid listing");
  return id;
}
export async function appealAction(_: unknown, form: FormData) {
  return submit(
    `/listing-insights/${listing(form)}/appeal`,
    { version: field(form, "version"), note: field(form, "note") },
    "/my-listings",
  );
}
export async function decisionAction(_: unknown, form: FormData) {
  const status = field(form, "status");
  if (status === "DISMISS")
    return submit(
      `/listing-insights/${listing(form)}/dismiss`,
      { note: field(form, "reason"), evidenceId: field(form, "evidenceId") },
      reviewPage,
    );
  if (!["ACTIVE", "REJECTED", "PAUSED"].includes(status))
    return { error: "Choose a decision." };
  return submit(
    `/listings/admin/${listing(form)}/moderate`,
    {
      status,
      expectedStatus: status === "PAUSED" ? "ACTIVE" : "PENDING",
      version: field(form, "version"),
      reason: field(form, "reason"),
      label: field(form, "label")
        ? status === "ACTIVE"
          ? "FALSE_ALERT"
          : "VIOLATION"
        : undefined,
    },
    reviewPage,
    "PATCH",
  );
}
export async function rulesAction(_: unknown, form: FormData) {
  const weights = Object.fromEntries(
    [...form.entries()]
      .filter(([k]) => k.startsWith("weight-"))
      .map(([k, v]) => [k.slice(7), Number(v)]),
  );
  return submit(
    "/listing-insights/rules",
    {
      rules: {
        threshold: Number(field(form, "threshold")),
        urgent: Number(field(form, "urgent")),
        keywords: field(form, "keywords")
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        weights,
      },
    },
    reviewPage,
  );
}
export async function estimateAction(quote: Quote) {
  const { accessToken } = await requireSessionContext("/sell");
  try {
    return await apiRequest<{ estimate: Estimate | null }>(
      "/listing-insights/estimate",
      {
        method: "POST",
        accessToken,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(quote),
      },
    );
  } catch {
    return { error: "Price guidance is temporarily unavailable." };
  }
}
