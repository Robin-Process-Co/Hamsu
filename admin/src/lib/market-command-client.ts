import { readFileSync } from "fs";
import type { MarketService } from "./market-admin-policy";

/**
 * Dedicated internal command client: Admin backend → marketplace services.
 *
 * It follows the D-141 pattern only. It has its own client id, secret file and audience and
 * shares nothing with the KYC command client. Without its configuration every marketplace
 * command is unavailable; there is no fallback credential.
 */
export class MarketCommandUnavailable extends Error {
  readonly code = "MARKET_COMMAND_UNAVAILABLE";
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new MarketCommandUnavailable(`${name} is not configured`);
  return value;
}

function clientSecret(): string {
  const path = required("MARKET_COMMAND_CLIENT_SECRET_FILE");
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    throw new MarketCommandUnavailable("Marketplace command client secret file is unreadable");
  }
  const secret = raw.trim();
  if (!secret) throw new MarketCommandUnavailable("Marketplace command client secret file is empty");
  return secret;
}

function tokenUrl(): string {
  const configured = process.env.MARKET_COMMAND_TOKEN_URL?.trim();
  if (configured) return configured;
  return `${required("ADMIN_OIDC_ISSUER").replace(/\/$/, "")}/protocol/openid-connect/token`;
}

async function accessToken(): Promise<string> {
  const clientId = required("MARKET_COMMAND_CLIENT_ID");
  const secret = clientSecret();
  let response: Response;
  try {
    response = await fetch(tokenUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: secret }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new MarketCommandUnavailable("Admin IdP is unreachable for the marketplace command client");
  }
  if (!response.ok) throw new MarketCommandUnavailable("Admin IdP rejected the marketplace command client");
  const payload = (await response.json().catch(() => null)) as { access_token?: unknown } | null;
  if (!payload || typeof payload.access_token !== "string" || !payload.access_token) {
    throw new MarketCommandUnavailable("Admin IdP returned no marketplace command token");
  }
  return payload.access_token;
}

function baseUrl(service: MarketService): string {
  return required(service === "opportunity" ? "OPPORTUNITY_COMMAND_BASE_URL" : "COMPETITION_COMMAND_BASE_URL").replace(/\/$/, "");
}

/**
 * What the Admin backend verified for this operator, stated to the service. Exactly one:
 * a Permission Catalog key, or the singleton Super Admin authority for a command that no
 * key opens (Decision D-168).
 */
type StatedAuthorization =
  | { permission: string; authority?: never }
  | { authority: "super_admin_singleton"; permission?: never };

export type MarketDispatch = StatedAuthorization & {
  service: MarketService;
  method: "GET" | "POST" | "PATCH" | "PUT";
  /** Path below `/internal/marketplace`, built by the server from validated identifiers. */
  path: string;
  /** Operator from the Admin session; never from the browser. */
  operatorId: string;
  body?: unknown;
  requestId?: string;
  /** Stays the same across retries of one operator action. */
  idempotencyKey?: string;
};

/**
 * Sends one command or read. The bearer is the service token, never the operator's token.
 * The secret and the token are never logged or returned.
 */
export async function dispatchMarketCommand(input: MarketDispatch): Promise<{ status: number; body: unknown }> {
  if (!input.path.startsWith("/") || input.path.includes("..")) throw new MarketCommandUnavailable("Invalid command path");
  const url = `${baseUrl(input.service)}/internal/marketplace${input.path}`;
  const token = await accessToken();
  let response: Response;
  try {
    response = await fetch(url, {
      method: input.method,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        "x-admin-operator-id": input.operatorId,
        ...(input.authority ? { "x-admin-authority": input.authority } : { "x-admin-permission": input.permission }),
        ...(input.idempotencyKey ? { "idempotency-key": input.idempotencyKey } : {}),
        ...(input.requestId ? { "x-request-id": input.requestId } : {}),
        ...(input.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: input.body === undefined ? undefined : JSON.stringify(input.body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new MarketCommandUnavailable("Marketplace command endpoint is unreachable");
  }
  const body = await response.json().catch(() => ({}));
  return { status: response.status, body };
}

/**
 * Reads one file from a marketplace service for an authorized reviewer. The bytes are relayed
 * to the reviewer's browser as a download; they are never stored or logged by the Admin backend.
 */
export async function fetchMarketContent(
  input: Pick<MarketDispatch, "service" | "path" | "operatorId" | "requestId"> & { permission: string },
): Promise<{ status: number; bytes: Buffer; contentType: string; disposition: string | null; body: unknown }> {
  if (!input.path.startsWith("/") || input.path.includes("..")) throw new MarketCommandUnavailable("Invalid command path");
  const token = await accessToken();
  let response: Response;
  try {
    response = await fetch(`${baseUrl(input.service)}/internal/marketplace${input.path}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "x-admin-operator-id": input.operatorId,
        "x-admin-permission": input.permission,
        ...(input.requestId ? { "x-request-id": input.requestId } : {}),
      },
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new MarketCommandUnavailable("Marketplace command endpoint is unreachable");
  }
  if (!response.ok) {
    return { status: response.status, bytes: Buffer.alloc(0), contentType: "", disposition: null, body: await response.json().catch(() => ({})) };
  }
  return {
    status: 200,
    bytes: Buffer.from(await response.arrayBuffer()),
    contentType: response.headers.get("content-type") ?? "application/octet-stream",
    disposition: response.headers.get("content-disposition"),
    body: null,
  };
}
