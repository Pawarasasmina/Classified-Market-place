import "server-only";

import { unstable_noStore as noStore } from "next/cache";
import { redirect } from "next/navigation";
import { cache } from "react";
import {
  fetchCurrentUser,
  MarketplaceApiError,
  refreshSession,
} from "@/lib/marketplace-api";
import { appendNextParam, getPhoneVerificationPath } from "@/lib/redirects";
import {
  clearAccessToken,
  getAccessToken,
  getRefreshToken,
  setSessionTokens,
} from "@/lib/session";

function shouldClearSessionForRefreshError(error: unknown) {
  return (
    error instanceof MarketplaceApiError &&
    (error.status === 401 || error.status === 403)
  );
}

async function refreshSessionContext(refreshToken: string) {
  try {
    const refreshed = await refreshSession(refreshToken);
    await setSessionTokens(refreshed).catch(() => null);
    return {
      accessToken: refreshed.accessToken,
      user: refreshed.user,
    };
  } catch (error) {
    if (shouldClearSessionForRefreshError(error)) {
      await clearAccessToken().catch(() => null);
    }

    return null;
  }
}

const readSessionContext = cache(async () => {
  const accessToken = await getAccessToken();

  if (!accessToken) {
    const refreshToken = await getRefreshToken();

    if (!refreshToken) {
      return null;
    }

    return refreshSessionContext(refreshToken);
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

      return refreshSessionContext(refreshToken);
    }

    if (
      error instanceof MarketplaceApiError &&
      error.status === 503
    ) {
      return null;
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

  return session;
}

export async function requireVerifiedSession(nextPath = "/sell") {
  const session = await requireSessionContext(nextPath);

  if (!session.user.phoneVerified) {
    redirect(getPhoneVerificationPath(nextPath));
  }

  return session;
}
