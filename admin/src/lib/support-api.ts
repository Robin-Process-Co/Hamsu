/**
 * Admin Panel server-side client → main-plane identity support command APIs.
 * Browser never calls identity with Admin tokens directly without this BFF.
 */

function identityBase(): string {
  return (
    process.env.IDENTITY_SUPPORT_API_BASE?.replace(/\/$/, "") ||
    process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, "") ||
    "http://localhost:8000"
  );
}

export async function identitySupportFetch(
  path: string,
  init: {
    method?: string;
    token: string;
    body?: unknown;
    /** Admin-DB resolved permissions forwarded when trust bridge is enabled on identity. */
    adminPermissions?: string[];
  },
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${identityBase()}${path}`, {
    method: init.method || "GET",
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${init.token}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.adminPermissions && init.adminPermissions.length > 0
        ? { "X-Hamsu-Admin-Permissions": init.adminPermissions.join(",") }
        : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const body = await response.json().catch(() => ({}));
  return { status: response.status, body };
}

/** Paths that require explicit kyc:decide on the Admin BFF (D-076). */
export function supportPathRequiresKycDecide(suffix: string, method: string): boolean {
  const path = suffix.replace(/^\/+|\/+$/g, "");
  const m = method.toUpperCase();
  if (m === "POST" && /(^|\/)decide$/.test(path)) return true;
  if (/(^|\/)evidence$/.test(path)) return true;
  return false;
}
