import { readFileSync } from "fs";
import type { AdminSession } from "./admin-auth-service";
import { CommandOutcomeUnknown, answerIsProof, neverSent } from "./command-delivery";
import { operatorToken } from "./operator-token";

/**
 * Internal command client: Admin backend to the financial commands of competition-service
 * (D-205, D-281). It has its own client, secret file and audience. The marketplace command client
 * is not accepted in its place, here or in the service.
 *
 * Without its settings every call is refused before anything is sent. That is the state of every
 * host: setting them is a step of the financial activation.
 */
export class FinanceCommandDisabled extends Error {
  readonly code = "FINANCIAL_COMMAND_DISABLED";
}
/** Configured, but nothing reached the service. */
export class FinanceCommandUnavailable extends Error {
  readonly code = "MARKET_COMMAND_UNAVAILABLE";
}

type Settings = { clientId: string; audience: string; secret: string; baseUrl: string; tokenUrl: string };

function settings(): Settings {
  const value = (name: string): string => {
    const text = process.env[name]?.trim();
    if (!text) throw new FinanceCommandDisabled(`${name} is not configured`);
    return text;
  };
  const clientId = value("COMPETITION_FINANCE_COMMAND_CLIENT_ID");
  const audience = value("COMPETITION_FINANCE_COMMAND_AUDIENCE");
  if (clientId === process.env.MARKET_COMMAND_CLIENT_ID?.trim() || audience === process.env.MARKET_COMMAND_AUDIENCE?.trim()) {
    throw new FinanceCommandDisabled("The financial commands repeat the marketplace command settings");
  }
  let secret = "";
  try {
    secret = readFileSync(value("COMPETITION_FINANCE_COMMAND_CLIENT_SECRET_FILE"), "utf8").trim();
  } catch (err) {
    if (err instanceof FinanceCommandDisabled) throw err;
  }
  if (!secret) throw new FinanceCommandDisabled("The secret file of the financial command client is unreadable or empty");
  return {
    clientId, audience, secret,
    baseUrl: value("COMPETITION_COMMAND_BASE_URL").replace(/\/$/, ""),
    tokenUrl: process.env.COMPETITION_FINANCE_COMMAND_TOKEN_URL?.trim() || `${value("ADMIN_OIDC_ISSUER").replace(/\/$/, "")}/protocol/openid-connect/token`,
  };
}

async function serviceToken(s: Settings): Promise<string> {
  let response: Response;
  try {
    response = await fetch(s.tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: s.clientId, client_secret: s.secret }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new FinanceCommandUnavailable("Admin IdP is unreachable for the financial command client");
  }
  const payload = response.ok ? ((await response.json().catch(() => null)) as { access_token?: unknown } | null) : null;
  if (typeof payload?.access_token !== "string" || !payload.access_token) {
    throw new FinanceCommandUnavailable("Admin IdP issued no token for the financial command client");
  }
  return payload.access_token;
}

/**
 * Sends one read or command. A write takes a new operator token, used once. The secret and the
 * tokens are never logged or returned. `path` is built by the server from validated identifiers.
 */
export async function dispatchFinanceCommand(input: {
  method: "GET" | "POST";
  path: string;
  session: AdminSession;
  body?: unknown;
  requestId: string;
}): Promise<{ status: number; body: unknown }> {
  const s = settings();
  const write = input.method !== "GET";
  const token = await serviceToken(s);
  const operator = await operatorToken(input.session, { audience: s.audience, scope: `${s.audience}-aud`, fresh: write });
  let response: Response;
  try {
    response = await fetch(`${s.baseUrl}/internal/finance${input.path}`, {
      redirect: "manual", // A redirect could resend the command or its tokens elsewhere.
      method: input.method,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        "x-admin-operator-token": operator,
        "x-request-id": input.requestId,
        ...(write ? { "Content-Type": "application/json" } : {}),
      },
      body: write ? JSON.stringify(input.body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    if (write && !neverSent(err)) throw new CommandOutcomeUnknown("The service did not answer the financial command");
    throw new FinanceCommandUnavailable("The financial command endpoint is unreachable");
  }
  const body = await response.json().catch(() => ({}));
  if (!answerIsProof(response.status, body)) {
    if (write) throw new CommandOutcomeUnknown("The service gave no usable answer to the financial command");
    throw new FinanceCommandUnavailable("The service gave no usable answer");
  }
  return { status: response.status, body };
}
