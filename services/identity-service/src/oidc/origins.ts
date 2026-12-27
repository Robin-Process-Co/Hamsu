export function allowedOrigins(): string[] {
  const raw = [
    process.env.PUBLIC_APP_URL,
    process.env.PWA_ORIGIN,
    process.env.CORS_ORIGINS,
  ]
    .filter((value): value is string => Boolean(value))
    .flatMap((value) => value.split(","));
  return [...new Set(raw.map((value) => value.trim().replace(/\/$/, "")).filter(Boolean))];
}

export function originAllowed(origin: string | undefined, referer: string | undefined): boolean {
  const allowed = allowedOrigins();
  if (allowed.length === 0) return false;
  if (origin) return allowed.includes(origin.replace(/\/$/, ""));
  if (!referer) return false;
  return allowed.some((item) => referer === item || referer.startsWith(`${item}/`));
}

/** CORS rule of the service: only the configured Main origin gets credentialed CORS headers. */
export function corsOrigin(
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
): void {
  // The Admin Panel has its own services (D-054/D-055), whatever the Main settings name.
  if (origin && origin === (process.env.ADMIN_PANEL_ORIGIN || "http://localhost:3100")) {
    callback(new Error("Admin Panel must not call main identity APIs"), false);
    return;
  }
  callback(null, Boolean(origin) && originAllowed(origin, undefined));
}

export function publicAppUrl(): string {
  return (process.env.PUBLIC_APP_URL || process.env.PWA_ORIGIN || "").replace(/\/$/, "");
}

export function redirectUri(): string {
  if (process.env.OIDC_REDIRECT_URI) return process.env.OIDC_REDIRECT_URI;
  const base = publicAppUrl();
  if (!base) throw new Error("PUBLIC_APP_URL is required");
  return `${base}/api/v1/auth/oidc/callback`;
}
