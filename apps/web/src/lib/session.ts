import "server-only";

import { cookies } from "next/headers";

export const accessTokenCookieName = "marketplace_access_token";
export const refreshTokenCookieName = "marketplace_refresh_token";
const accessMaxAge = 60 * 15;
const refreshMaxAge = 60 * 60 * 24 * 7;

export async function getAccessToken() {
  return (await cookies()).get(accessTokenCookieName)?.value ?? null;
}

export function cookieOptions(expiresAt?: string | Date, fallback = accessMaxAge) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: expiresAt
      ? Math.max(1, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000))
      : fallback,
  };
}

export async function setAccessToken(value: string) {
  (await cookies()).set(accessTokenCookieName, value, cookieOptions());
}

export async function getRefreshToken() {
  return (await cookies()).get(refreshTokenCookieName)?.value ?? null;
}

export function refreshCookieOptions(expiresAt?: string | Date) {
  return cookieOptions(expiresAt, refreshMaxAge);
}

export async function setRefreshToken(value: string, expiresAt?: string | Date) {
  (await cookies()).set(refreshTokenCookieName, value, refreshCookieOptions(expiresAt));
}

export async function setSessionTokens(tokens: {
  accessToken: string;
  refreshToken: string;
  refreshTokenExpiresAt?: string | Date;
}) {
  await setAccessToken(tokens.accessToken);
  await setRefreshToken(tokens.refreshToken, tokens.refreshTokenExpiresAt);
}

export async function clearAccessToken() {
  const cookieStore = await cookies();
  cookieStore.delete(accessTokenCookieName);
  cookieStore.delete(refreshTokenCookieName);
}
