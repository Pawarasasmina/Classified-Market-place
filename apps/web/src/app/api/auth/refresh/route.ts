import { NextResponse, type NextRequest } from "next/server";
import { MarketplaceApiError, refreshSession } from "@/lib/marketplace-api";
import { clearAccessToken, getRefreshToken, setSessionTokens } from "@/lib/session";
import { appendNextParam, getSafeNextPath } from "@/lib/redirects";

function unavailable(nextPath: string) {
  const retry = appendNextParam("/api/auth/refresh", nextPath).replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  return new NextResponse(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connection interrupted | Classified Marketplace</title></head><body style="font-family:system-ui;background:#f5f3ff;color:#24194b;padding:8vw"><main style="max-width:600px;margin:auto;background:white;padding:32px;border-radius:20px"><h1>Connection interrupted</h1><p>We cannot reach the marketplace right now. Your sign-in cookies have been kept. Once the service is available, retry to continue to your page.</p><p><a href="${retry}">Retry connection</a></p><p><a href="/">Go to home</a></p></main></body></html>`, {
    status: 503,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Retry-After": "5", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'" },
  });
}

export async function GET(request: NextRequest) {
  const candidate = getSafeNextPath(request.nextUrl.searchParams.get("next"));
  const nextPath = candidate.startsWith("/api/auth/refresh") ? "/" : candidate;
  if (request.nextUrl.searchParams.get("unavailable") === "1") return unavailable(nextPath);
  const login = () => NextResponse.redirect(new URL(appendNextParam("/login", nextPath), request.url), 303);
  const refreshToken = await getRefreshToken();
  if (!refreshToken) {
    await clearAccessToken();
    return login();
  }
  try {
    const tokens = await refreshSession(refreshToken);
    await setSessionTokens(tokens);
    const response = NextResponse.redirect(new URL(nextPath, request.url), 303);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    if (error instanceof MarketplaceApiError && (error.status === 401 || error.status === 403)) {
      await clearAccessToken();
      return login();
    }
    // Never log the request, cookies, or error object: they can contain tokens.
    console.error("Session refresh failed", {
      source: error instanceof MarketplaceApiError ? "marketplace-api" : "web",
      status: error instanceof MarketplaceApiError ? error.status : undefined,
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return unavailable(nextPath);
  }
}
