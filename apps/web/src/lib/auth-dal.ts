import "server-only";

import { unstable_noStore as noStore } from "next/cache";
import { redirect } from "next/navigation";
import { cache } from "react";
import { fetchCurrentUser, MarketplaceApiError } from "@/lib/marketplace-api";
import { appendNextParam, getPhoneVerificationPath } from "@/lib/redirects";
import { getAccessToken } from "@/lib/session";

// The proxy rotates cookies before rendering. Server Components must only read them.
const readSessionContext = cache(async () => {
  const accessToken = await getAccessToken();
  if (!accessToken) return null;

  try {
    const user = await fetchCurrentUser(accessToken);
    return { accessToken, user };
  } catch (error) {
    if (error instanceof MarketplaceApiError && error.status === 401) return null;
    // A temporary API failure cannot establish that the visitor signed out.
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

  return session;
}

export async function requireVerifiedSession(nextPath = "/sell") {
  const session = await requireSessionContext(nextPath);

  if (!session.user.phoneVerified) {
    redirect(getPhoneVerificationPath(nextPath));
  }

  return session;
}
