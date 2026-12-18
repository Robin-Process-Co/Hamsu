const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/**
 * Browser API origin for the main-plane auth client.
 * A public page uses the same origin as the document so /api reaches the edge gateway.
 * The compiled localhost fallback is only for a loopback dev page, where the API is a separate port.
 * NEXT_PUBLIC_API_BASE_URL is inlined at build time and is not readable from the running container.
 */
export function resolveBrowserApiBase(options: {
  configuredBase?: string | null;
  pageHostname?: string | null;
}): string {
  const configured = (options.configuredBase || "").replace(/\/$/, "");
  const host = (options.pageHostname || "").replace(/^\[|\]$/g, "").toLowerCase();
  if (host && !LOOPBACK_HOSTS.has(host)) {
    return "";
  }
  return configured || "http://localhost:8000";
}
