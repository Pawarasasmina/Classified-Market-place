import { NextRequest, NextResponse } from "next/server";
import { MarketplaceApiError, refreshSession } from "@/lib/marketplace-api";
import {
  accessTokenCookieName,
  cookieOptions,
  refreshCookieOptions,
  refreshTokenCookieName,
} from "@/lib/session";
import { accessExpiresAt, renewBeforeMs } from "@/lib/session-expiry";

// Page, prefetch and action requests can arrive together with the same single-use token.
const pending = new Map<string, ReturnType<typeof refreshSession>>();

function renew(token: string) {
  const running = pending.get(token);
  if (running) return running;
  const request = refreshSession(token).finally(() => pending.delete(token));
  pending.set(token, request);
  return request;
}

export async function proxy(request: NextRequest) {
  request.headers.set("x-marketplace-path", request.nextUrl.pathname + request.nextUrl.search);
  const refresh = request.cookies.get(refreshTokenCookieName)?.value;
  if (!refresh) return NextResponse.next({ request: { headers: request.headers } });
  const access = request.cookies.get(accessTokenCookieName)?.value;
  const expires = access ? accessExpiresAt(access) : 0;
  if (expires > Date.now() + renewBeforeMs) return NextResponse.next({ request: { headers: request.headers } });

  try {
    const tokens = await renew(refresh);
    // Supply the rotated pair to this render as well as the next browser request.
    request.cookies.set(accessTokenCookieName, tokens.accessToken);
    request.cookies.set(refreshTokenCookieName, tokens.refreshToken);
    const response = NextResponse.next({ request: { headers: request.headers } });
    response.cookies.set(accessTokenCookieName, tokens.accessToken, cookieOptions());
    response.cookies.set(
      refreshTokenCookieName,
      tokens.refreshToken,
      refreshCookieOptions(tokens.refreshTokenExpiresAt)
    );
    return response;
  } catch (error) {
    if (error instanceof MarketplaceApiError && [400, 401, 403].includes(error.status)) {
      request.cookies.delete(accessTokenCookieName);
      request.cookies.delete(refreshTokenCookieName);
      // A late failed request must not erase a newer pair set by another tab.
      return NextResponse.next({ request: { headers: request.headers } });
    }
    if (expires > Date.now()) return NextResponse.next({ request: { headers: request.headers } });
    return new NextResponse("The marketplace is temporarily unavailable. Please retry shortly.", {
      status: 503,
      headers: { "Retry-After": "5", "Cache-Control": "no-store" },
    });
  }
}

export const config = {
  matcher: ["/((?!api/auth/refresh|_next/|favicon.ico|robots.txt|sitemap.xml|.*\\.[^/]+$).*)"],
};
