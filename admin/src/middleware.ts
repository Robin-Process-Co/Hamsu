import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * Server-side Admin route gating (D-130).
 * Unauthenticated and setup-incomplete requests never receive operational page HTML.
 */
const SESSION_COOKIE = "hamsu_admin_session";

type SetupState = "setup_password" | "setup_totp" | "active";

function isPublicAsset(pathname: string): boolean {
  return (
    pathname.startsWith("/_next/") ||
    pathname.startsWith("/brand/") ||
    pathname === "/favicon.ico" ||
    pathname.endsWith(".woff") ||
    pathname.endsWith(".woff2") ||
    pathname.endsWith(".ttf")
  );
}

function isAuthApi(pathname: string): boolean {
  return pathname === "/api/health" || pathname.startsWith("/api/auth/");
}

/**
 * Origin used by middleware to call /api/auth/me.
 * Must NOT hairpin through the public HTTPS reverse-proxy hostname: from inside
 * the Admin container that fetch often fails closed (null state) and bounces
 * setup users back to /login even though the browser can call /api/auth/me.
 */
export function middlewareMeOrigin(
  request: NextRequest,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const configured = (env.ADMIN_MIDDLEWARE_ORIGIN || "").trim().replace(/\/$/, "");
  if (configured) return configured;
  const port = (env.PORT || "3100").trim() || "3100";
  return `http://127.0.0.1:${port}`;
}

async function readSessionState(request: NextRequest): Promise<SetupState | null> {
  const meUrl = new URL("/api/auth/me", middlewareMeOrigin(request));
  try {
    const res = await fetch(meUrl, {
      headers: {
        cookie: request.headers.get("cookie") || "",
        // Preserve forwarding hints when present; loopback still serves the same app.
        "x-forwarded-proto": request.headers.get("x-forwarded-proto") || "https",
        "x-forwarded-host":
          request.headers.get("x-forwarded-host") ||
          request.headers.get("host") ||
          "",
      },
      cache: "no-store",
    });
    if (res.status === 401) return null;
    if (!res.ok) return null;
    const body = (await res.json()) as { state?: string };
    if (
      body.state === "setup_password" ||
      body.state === "setup_totp" ||
      body.state === "active"
    ) {
      return body.state;
    }
    return null;
  } catch {
    return null;
  }
}

function unauthorizedApi(): NextResponse {
  return NextResponse.json(
    { code: "UNAUTHORIZED", message: "Admin session required" },
    { status: 401 },
  );
}

function setupIncompleteApi(): NextResponse {
  return NextResponse.json(
    {
      code: "SETUP_INCOMPLETE",
      message:
        "Administrative APIs are unavailable until password change and verified TOTP complete",
    },
    { status: 403 },
  );
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isPublicAsset(pathname) || isAuthApi(pathname)) {
    return NextResponse.next();
  }

  if (pathname === "/login" || pathname.startsWith("/login/")) {
    const hasSession = Boolean(request.cookies.get(SESSION_COOKIE)?.value);
    if (!hasSession) return NextResponse.next();
    const state = await readSessionState(request);
    if (state === "active") {
      return NextResponse.redirect(new URL("/", request.url));
    }
    if (state === "setup_password") {
      return NextResponse.redirect(new URL("/setup/password", request.url));
    }
    if (state === "setup_totp") {
      return NextResponse.redirect(new URL("/setup/totp", request.url));
    }
    return NextResponse.next();
  }

  const isApi = pathname.startsWith("/api/");
  const hasSession = Boolean(request.cookies.get(SESSION_COOKIE)?.value);

  if (pathname.startsWith("/setup/")) {
    if (!hasSession) {
      return NextResponse.redirect(new URL("/login", request.url));
    }
    const state = await readSessionState(request);
    if (!state) {
      return NextResponse.redirect(new URL("/login", request.url));
    }
    if (state === "active") {
      return NextResponse.redirect(new URL("/", request.url));
    }
    if (pathname.startsWith("/setup/password") && state === "setup_totp") {
      return NextResponse.redirect(new URL("/setup/totp", request.url));
    }
    if (pathname.startsWith("/setup/totp") && state === "setup_password") {
      return NextResponse.redirect(new URL("/setup/password", request.url));
    }
    return NextResponse.next();
  }

  // Operational Admin pages and non-auth APIs.
  if (!hasSession) {
    if (isApi) return unauthorizedApi();
    const login = new URL("/login", request.url);
    return NextResponse.redirect(login, 302);
  }

  const state = await readSessionState(request);
  if (!state) {
    if (isApi) return unauthorizedApi();
    return NextResponse.redirect(new URL("/login", request.url), 302);
  }

  if (state !== "active") {
    if (isApi) return setupIncompleteApi();
    const dest =
      state === "setup_password" ? "/setup/password" : "/setup/totp";
    return NextResponse.redirect(new URL(dest, request.url), 302);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Gate all Admin panel routes except static assets handled above.
     */
    "/((?!_next/static|_next/image).*)",
  ],
};
