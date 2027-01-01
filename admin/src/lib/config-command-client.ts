import { readFileSync } from "fs";
import type { AdminSession } from "./admin-auth-service";
import { CommandOutcomeUnknown, answerIsProof, neverSent } from "./command-delivery";
import { operatorToken } from "./operator-token";

/**
 * Dedicated internal command client: Admin backend → config-service (Decision D-153).
 *
 * Same pattern as the marketplace and KYC command clients, and nothing shared with them:
 * its own client id, secret file and audience. Without its configuration every
 * configuration command is unavailable; there is no fallback credential.
 *
 * Decision D-161: every request carries two tokens. The service token says which backend
 * calls. The operator token, exchanged from the operator's own session, says who acts.
 * No operator id is sent: config-service takes the operator from that token.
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
  /** The operator's Admin session; the operator token is exchanged from it. Never from the browser. */
  session: AdminSession;
  /** True for a sensitive command (publication): a new operator token that is used once. */
  sensitive: boolean;
  /** False for a request that changes nothing in config-service (a read, a validation): its failure is never an unknown outcome. */
  changes: boolean;
  /** The `config:*` key the Admin backend just verified for this operator. */
  permission: string;
  /** The Admin backend's record says that this session is its single Super Admin. config-service checks the role in the token as well. */
  superAdmin: boolean;
  body?: unknown;
  requestId?: string;
};

/**
 * Sends one command or read. The bearer is the service token; the operator token travels in
 * its own header. Neither is logged or returned. Throws `OperatorTokenRefused` when the
 * operator can no longer act, `ConfigCommandUnavailable` when nothing was sent, and
 * `CommandOutcomeUnknown` when a command was sent and no answer proves what happened to it.
 */
export async function dispatchConfigCommand(input: ConfigDispatch): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!input.path.startsWith("/") || input.path.includes("..")) throw new ConfigCommandUnavailable("Invalid command path");
  const url = `${required("CONFIG_COMMAND_BASE_URL").replace(/\/$/, "")}/internal/config${input.path}`;
  const token = await accessToken();
  const operator = await operatorToken(input.session, {
    audience: required("CONFIG_COMMAND_AUDIENCE"),
    scope: `${required("CONFIG_COMMAND_AUDIENCE")}-aud`,
    fresh: input.sensitive,
  });
  let response: Response;
  try {
    response = await fetch(url, {
      redirect: "manual", // A redirect could resend the command or its tokens elsewhere.
      method: input.method,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        "x-admin-operator-token": operator,
        "x-admin-permission": input.permission,
        ...(input.superAdmin ? { "x-admin-super-admin": "true" } : {}),
        ...(input.requestId ? { "x-request-id": input.requestId } : {}),
        ...(input.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: input.body === undefined ? undefined : JSON.stringify(input.body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    if (input.changes && !neverSent(err)) throw new CommandOutcomeUnknown("The configuration service did not answer the command");
    throw new ConfigCommandUnavailable("Configuration command endpoint is unreachable");
  }
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (input.changes && !answerIsProof(response.status, body)) throw new CommandOutcomeUnknown("The configuration service gave no usable answer to the command");
  return { status: response.status, body: body && typeof body === "object" ? body : {} };
}
