import { NextRequest } from "next/server";

export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams.get("q")?.trim();
  if (!q || q.length < 2 || q.length > 100) return Response.json({ data: [] });
  const params = new URLSearchParams({ q, limit: "6" });
  const base = process.env.MARKETPLACE_API_URL ?? "http://127.0.0.1:3001";
  try {
    const response = await fetch(
      base.replace(/\/$/, "") + "/search/autocomplete?" + params,
      {
        cache: "no-store",
        signal: request.signal,
      },
    );
    if (response.ok)
      return Response.json(await response.json(), {
        headers: { "Cache-Control": "no-store" },
      });
  } catch {
    // A suggestion outage must never prevent form submission.
  }
  return Response.json({ data: [] });
}
