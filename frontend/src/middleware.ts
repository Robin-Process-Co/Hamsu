import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const STOP_KEYS = ["error", "logged_out", "expired", "cancelled"];

/**
 * A direct visit starts Authorization Code + PKCE.
 * Errors, cancellation, expiry, and logout stay on this page so they cannot loop.
 */
export function middleware(request: NextRequest) {
  const stopped = STOP_KEYS.some((key) => {
    const value = request.nextUrl.searchParams.get(key);
    return typeof value === "string" && value.length > 0;
  });
  if (stopped) return NextResponse.next();
  const locale = request.nextUrl.locale === "en" ? "en" : "fa";
  const destination = request.nextUrl.clone();
  destination.pathname = "/api/v1/auth/oidc/start";
  destination.search = `?ui_locales=${locale}`;
  return NextResponse.redirect(destination);
}

export const config = {
  matcher: ["/auth/login"],
};
