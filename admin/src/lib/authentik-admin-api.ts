/**
 * Lab-only authentik Admin API used when ADMIN_IDP_VENDOR=authentik.
 * The bootstrap API token is a machine credential, not an approved interactive
 * operator login. Calls fail closed and never log secrets.
 */

function origin(): string {
  const explicit = (process.env.ADMIN_IDP_API_ORIGIN || "").replace(/\/$/, "");
  if (explicit) return explicit;
  const issuer = process.env.ADMIN_OIDC_ISSUER || "";
  return new URL(issuer).origin;
}

function apiToken(): string {
  const token = process.env.ADMIN_IDP_API_TOKEN || "";
  if (!token) {
    throw new Error("ADMIN_IDP_API_TOKEN missing");
  }
  return token;
}

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${apiToken()}`);
  headers.set("Accept", "application/json");
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(`${origin()}${path}`, { ...init, headers });
}

export async function findAuthentikUserById(
  userId: string,
): Promise<{ id: string; username: string; enabled: boolean } | null> {
  const id = String(userId || "").trim();
  if (!id) return null;
  try {
    const res = await api(`/api/v3/core/users/${encodeURIComponent(id)}/`);
    if (res.status === 404) return null;
    if (!res.ok) return null;
    const user = (await res.json()) as {
      pk?: number;
      username?: string;
      is_active?: boolean;
    };
    if (user.pk == null) return null;
    return {
      id: String(user.pk),
      username: String(user.username || ""),
      enabled: user.is_active !== false,
    };
  } catch {
    return null;
  }
}

export async function authentikSetPassword(userId: string, password: string): Promise<void> {
  const res = await api(`/api/v3/core/users/${encodeURIComponent(userId)}/set_password/`, {
    method: "POST",
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    throw new Error(`authentik set_password failed (${res.status})`);
  }
}

export async function putAuthentikTotp(userId: string, secret: string): Promise<void> {
  const res = await api("/api/v3/authenticators/totp/", {
    method: "POST",
    body: JSON.stringify({
      name: "Hamsu Admin TOTP",
      user: Number(userId),
      digits: 6,
      confirmed: true,
      secret,
    }),
  });
  if (!res.ok) {
    throw new Error(`authentik TOTP enrollment failed (${res.status})`);
  }
}

/** Revoke authentik sessions for the user. Non-OK responses fail closed. */
export async function logoutAuthentikSessions(userId: string): Promise<void> {
  const list = await api(
    `/api/v3/core/authenticatedsessions/?user=${encodeURIComponent(userId)}`,
  );
  if (!list.ok) {
    throw new Error(`authentik session list failed (${list.status})`);
  }
  const body = (await list.json()) as {
    results?: Array<{ uuid?: string }>;
  };
  for (const row of body.results || []) {
    if (!row.uuid) continue;
    const del = await api(
      `/api/v3/core/authenticatedsessions/${encodeURIComponent(row.uuid)}/`,
      { method: "DELETE" },
    );
    if (!del.ok && del.status !== 404) {
      throw new Error(`authentik session revoke failed (${del.status})`);
    }
  }
}

function mergeCookies(jar: string, res: Response): string {
  const map = new Map<string, string>();
  for (const part of jar.split(/;\s*/).filter(Boolean)) {
    const i = part.indexOf("=");
    if (i > 0) map.set(part.slice(0, i), part.slice(i + 1));
  }
  const setCookies =
    typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  for (const cookie of setCookies) {
    const pair = cookie.split(";")[0] || "";
    const i = pair.indexOf("=");
    if (i > 0) map.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
  return [...map.entries()].map(([key, value]) => `${key}=${value}`).join("; ");
}

/**
 * Verify the current password through authentik's authentication flow.
 * This is not the Resource Owner Password grant. Unexpected flow shapes fail closed.
 */
export async function authentikVerifyCurrentPassword(
  username: string,
  password: string,
): Promise<boolean> {
  const flow = process.env.ADMIN_AUTHENTIK_AUTH_FLOW || "default-authentication-flow";
  const url = `${origin()}/api/v3/flows/executor/${encodeURIComponent(flow)}/`;
  let jar = "";
  try {
    for (let step = 0; step < 4; step += 1) {
      const read = await fetch(url, {
        headers: { Accept: "application/json", Cookie: jar },
      });
      jar = mergeCookies(jar, read);
      const body = (await read.json().catch(() => ({}))) as {
        component?: string;
        response_errors?: unknown;
      };
      const component = String(body.component || "");
      if (!read.ok) return false;
      if (component === "xak-flow-redirect" || component.endsWith("flow-redirect")) {
        return true;
      }
      let payload: Record<string, string> | null = null;
      if (component.includes("identification")) {
        payload = { uid_field: username, password };
      } else if (component.includes("password")) {
        payload = { password };
      }
      if (!payload) return false;
      const post = await fetch(url, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Cookie: jar,
        },
        body: JSON.stringify(payload),
      });
      jar = mergeCookies(jar, post);
      const posted = (await post.json().catch(() => ({}))) as { component?: string };
      if (!post.ok) return false;
      const next = String(posted.component || "");
      if (next === "xak-flow-redirect" || next.endsWith("flow-redirect")) return true;
    }
    return false;
  } catch {
    return false;
  }
}
