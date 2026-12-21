import "server-only";

import { unstable_noStore as noStore } from "next/cache";
import { redirect } from "next/navigation";
import { cache } from "react";
import { headers } from "next/headers";
import {
  fetchCurrentUser,
  MarketplaceApiError,
} from "@/lib/marketplace-api";
import { appendNextParam, getPhoneVerificationPath } from "@/lib/redirects";
import { canAccessAdminPath } from "@/lib/admin-navigation";
import {
  getAccessToken,
  getRefreshToken,
} from "@/lib/session";

async function refreshSessionContext() {
  const nextPath = (await headers()).get("x-marketplace-path") ?? "/";
  // Server component rendering cannot persist rotated credentials. The route can.
  redirect(appendNextParam("/api/auth/refresh", nextPath));
}

// The proxy rotates cookies before rendering. Server Components must only read them.
const readSessionContext = cache(async () => {
  const accessToken = await getAccessToken();

  if (!accessToken) {
    const refreshToken = await getRefreshToken();

    if (!refreshToken) {
      return null;
    }

    return refreshSessionContext();
  }

  try {
    const user = await fetchCurrentUser(accessToken);
    return { accessToken, user };
  } catch (error) {
    if (error instanceof MarketplaceApiError && error.status === 401) {
      const refreshToken = await getRefreshToken();

      if (!refreshToken) {
        return null;
      }

      return refreshSessionContext();
    }

    if (
      error instanceof MarketplaceApiError &&
      error.status === 503
    ) {
      const nextPath = (await headers()).get("x-marketplace-path") ?? "/";
      redirect(`${appendNextParam("/api/auth/refresh", nextPath)}&unavailable=1`);
    }

    throw error;
  }
});

export async function getSessionContext() {
  noStore();
  return readSessionContext();
}

export async function getSessionUser() {
  const session = await getSessionContext();
  return session?.user ?? null;
}

export async function requireSessionContext(nextPath = "/") {
  const session = await getSessionContext();

  if (!session) {
    redirect(appendNextParam("/login", nextPath));
  }

  const pathname = nextPath.split("?")[0];
  if ((pathname === "/admin" || pathname.startsWith("/admin/")) && !canAccessAdminPath(session.user.role, nextPath)) {
    redirect("/");
  }

  return session;
}

export async function requireVerifiedSession(nextPath = "/sell") {
  const session = await requireSessionContext(nextPath);

  if (!session.user.phoneVerified) {
    redirect(getPhoneVerificationPath(nextPath));
  }

  return session;
}
