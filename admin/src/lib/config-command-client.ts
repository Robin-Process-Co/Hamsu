import { readFileSync } from "fs";

/**
 * Dedicated internal command client: Admin backend → config-service (Decision D-153).
 *
 * Same pattern as the marketplace and KYC command clients, and nothing shared with them:
 * its own client id, secret file and audience. Without its configuration every
 * configuration command is unavailable; there is no fallback credential.
 */
export class ConfigCommandUnavailable extends Error {
  readonly code = "CONFIG_COMMAND_UNAVAILABLE";
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new ConfigCommandUnavailable(`${name} is not configured`);
  return value;
}

function clientSecret(): string {
  let raw: string;
  try {
    raw = readFileSync(required("CONFIG_COMMAND_CLIENT_SECRET_FILE"), "utf8");
  } catch (err) {
    if (err instanceof ConfigCommandUnavailable) throw err;
    throw new ConfigCommandUnavailable("Configuration command client secret file is unreadable");
  }
  const secret = raw.trim();
  if (!secret) throw new ConfigCommandUnavailable("Configuration command client secret file is empty");
  return secret;
}

async function accessToken(): Promise<string> {
  const clientId = required("CONFIG_COMMAND_CLIENT_ID");
  const secret = clientSecret();
  const tokenUrl =
    process.env.CONFIG_COMMAND_TOKEN_URL?.trim() || `${required("ADMIN_OIDC_ISSUER").replace(/\/$/, "")}/protocol/openid-connect/token`;
  let response: Response;
  try {
    response = await fetch(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: secret }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new ConfigCommandUnavailable("Admin IdP is unreachable for the configuration command client");
  }
  if (!response.ok) throw new ConfigCommandUnavailable("Admin IdP rejected the configuration command client");
  const payload = (await response.json().catch(() => null)) as { access_token?: unknown } | null;
  if (!payload || typeof payload.access_token !== "string" || !payload.access_token) {
    throw new ConfigCommandUnavailable("Admin IdP returned no configuration command token");
  }
  return payload.access_token;
}

export type ConfigDispatch = {
  method: "GET" | "POST";
  /** Path below `/internal/config`, built by the server. */
  path: string;
  /** Operator from the Admin session; never from the browser. */
  operatorId: string;
  /** The `config:*` key the Admin backend just verified for this operator. */
  permission: string;
  body?: unknown;
  requestId?: string;
};

/** Sends one command or read. The bearer is the service token, never the operator's. Nothing secret is logged or returned. */
export async function dispatchConfigCommand(input: ConfigDispatch): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!input.path.startsWith("/") || input.path.includes("..")) throw new ConfigCommandUnavailable("Invalid command path");
  const url = `${required("CONFIG_COMMAND_BASE_URL").replace(/\/$/, "")}/internal/config${input.path}`;
  const token = await accessToken();
  let response: Response;
  try {
    response = await fetch(url, {
      method: input.method,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        "x-admin-operator-id": input.operatorId,
        "x-admin-permission": input.permission,
        ...(input.requestId ? { "x-request-id": input.requestId } : {}),
        ...(input.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: input.body === undefined ? undefined : JSON.stringify(input.body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ConfigCommandUnavailable("Configuration command endpoint is unreachable");
  }
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: response.status, body: body && typeof body === "object" ? body : {} };
}
