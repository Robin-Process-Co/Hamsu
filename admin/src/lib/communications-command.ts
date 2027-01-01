/**
 * Admin backend → notification-service (Decisions D-141, D-161, D-163, D-173): which key each
 * route needs, and the two-token relay. The browser names neither the operator nor the key.
 * Without its configuration every command is unavailable.
 */
import { readFileSync } from "fs";
import type { AdminSession } from "./admin-auth-service";
import { CommandOutcomeUnknown, answerIsProof, neverSent } from "./command-delivery";
import { operatorToken } from "./operator-token";

export class CommunicationsCommandUnavailable extends Error {
  readonly code = "COMMUNICATIONS_COMMAND_UNAVAILABLE";
}

export type CommunicationsRoute = { permission: string; sensitive: boolean; changes: boolean };

const ID = "[0-9a-fA-F-]{36}";
const KEY = "[a-z][a-z_.]{1,80}";
const read = (permission: string, path: string) => ["GET", path, permission, false] as const;
const write = (permission: string, path: string, sensitive = false) => ["POST", path, permission, sensitive] as const;

/** One entry per route of the service's `internal/v1/admin` API; anything else is not relayed. */
const ROUTES = [
  read("communications:view", "incidents"),
  write("communications:delivery_retry", "incidents/acknowledge"),
  read("communications:delivery_view", "deliveries"),
  write("communications:delivery_retry", `deliveries/${ID}/retry`),
  read("communications:view", "sms-tests"),
  write("communications:channels_manage", "sms-tests", true),
  write("communications:channels_manage", `sms-tests/${ID}/check`),
  read("communications:view", "sms-providers"),
  write("communications:channels_manage", "sms-failover", true),
  write("communications:channels_manage", `sms-providers/${KEY}`, true),
  read("communications:channels_manage", `sms-providers/${KEY}/balance`),
  read("confirmation_disruption:report", "disruptions"),
  read("confirmation_disruption:validate", "disruptions/pending"),
  write("confirmation_disruption:report", "disruptions", true),
  write("confirmation_disruption:validate", `disruptions/${ID}/validate`, true),
  write("confirmation_disruption:validate", `disruptions/${ID}/reject`, true),
  read("communications:view", "contacts"),
  write("communications:recipients_manage", "contacts", true),
  write("communications:recipients_manage", `contacts/${ID}/active`, true),
  write("communications:recipients_manage", `contacts/${ID}/address`, true),
  write("communications:recipients_manage", `contacts/${ID}/verification`, true),
  write("communications:recipients_manage", `contacts/${ID}/verification/${ID}`, true),
  write("communications:recipients_manage", "groups", true),
  write("communications:recipients_manage", `groups/${ID}/members`, true),
  write("communications:recipients_manage", `groups/${ID}/active`, true),
  read("communications:view", "routes"),
  write("communications:channels_manage", "routes", true),
  read("communications:view", "templates"),
  read("communications:view", "templates/publication"),
  write("communications:templates_publish", "templates/publication", true),
  write("communications:templates_manage", `templates/${KEY}/(?:sms|email|in_app)/draft`),
  write("communications:templates_manage", `templates/${KEY}/(?:sms|email|in_app)/restore`),
  write("communications:view", `templates/${KEY}/(?:sms|email|in_app)/preview`),
  read("communications:view", `templates/${KEY}/(?:sms|email|in_app)/history`),
  write("communications:templates_publish", `templates/${KEY}/(?:sms|email|in_app)/publish`, true),
  read("support:view", "support/tickets"),
  read("support:assign", "support/unassigned"),
  read("support:view", `support/tickets/${ID}`),
  write("support:handle", `support/tickets/${ID}/messages`),
  write("support:view", `support/tickets/${ID}/read`),
  write("support:handle", `support/tickets/${ID}/status`),
  write("support:assign", `support/tickets/${ID}/assignee`),
  write("support:manage", `support/tickets/${ID}/classification`),
  read("support:manage", "support/policy"),
  write("support:manage", "support/policy/draft"),
  write("support:manage", "support/policy/publish", true),
  read("support:reports_view", "support/reports"),
  read("support:reports_view", "support/reports/figures"),
  read("communications:delivery_view", "reports/messages"),
].map(([method, path, permission, sensitive]) => ({ method, pattern: new RegExp(`^${path}$`), permission, sensitive }));

export function communicationsRoute(method: string | undefined, path: string): CommunicationsRoute | null {
  const found = ROUTES.find((r) => r.method === method && r.pattern.test(path));
  return found ? { permission: found.permission, sensitive: found.sensitive, changes: found.method === "POST" } : null;
}

const QUERY = ["limit", "before", "openOnly", "status", "incidentId", "locale", "from", "to", "channel", "priority", "category"];

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new CommunicationsCommandUnavailable(`${name} is not configured`);
  return value;
}

async function serviceToken(): Promise<string> {
  let secret = "";
  try {
    secret = readFileSync(required("NOTIFICATION_COMMAND_CLIENT_SECRET_FILE"), "utf8").trim();
  } catch (err) {
    if (err instanceof CommunicationsCommandUnavailable) throw err;
  }
  if (!secret) throw new CommunicationsCommandUnavailable("The command client secret is missing");
  const tokenUrl = process.env.NOTIFICATION_COMMAND_TOKEN_URL?.trim()
    || `${required("ADMIN_OIDC_ISSUER").replace(/\/$/, "")}/protocol/openid-connect/token`;
  const clientId = required("NOTIFICATION_COMMAND_CLIENT_ID");
  const response = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: secret }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  const payload = response?.ok ? ((await response.json().catch(() => null)) as { access_token?: unknown } | null) : null;
  if (typeof payload?.access_token !== "string" || !payload.access_token) {
    throw new CommunicationsCommandUnavailable("The Admin identity provider gave no command token");
  }
  return payload.access_token;
}

/** `path` must already have passed `communicationsRoute`. A timeout is never reported as "not executed". */
export async function dispatchCommunicationsCommand(input: {
  route: CommunicationsRoute; path: string; query: Record<string, unknown>; body: unknown; session: AdminSession;
}): Promise<{ status: number; body: unknown }> {
  const audience = required("NOTIFICATION_COMMAND_AUDIENCE");
  const url = new URL(`${required("NOTIFICATION_COMMAND_BASE_URL").replace(/\/$/, "")}/internal/v1/admin/${input.path}`);
  for (const name of QUERY) if (typeof input.query[name] === "string") url.searchParams.set(name, input.query[name] as string);
  const token = await serviceToken();
  const operator = await operatorToken(input.session, { audience, scope: `${audience}-aud`, fresh: input.route.sensitive });
  let response: Response;
  try {
    response = await fetch(url, {
      redirect: "manual",
      method: input.route.changes ? "POST" : "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        "x-admin-operator-token": operator,
        "x-admin-permission": input.route.permission,
        ...(input.route.changes ? { "Content-Type": "application/json" } : {}),
      },
      body: input.route.changes ? JSON.stringify(input.body ?? {}) : undefined,
      // Longer than two provider calls of 20 s, so a slow provider answer is not reported as lost.
      signal: AbortSignal.timeout(45_000),
    });
  } catch (err) {
    if (input.route.changes && !neverSent(err)) throw new CommandOutcomeUnknown("The service did not answer the command");
    throw new CommunicationsCommandUnavailable("The communications service is unreachable");
  }
  const body: unknown = await response.json().catch(() => null);
  if (input.route.changes && !(response.ok || answerIsProof(response.status, body))) {
    throw new CommandOutcomeUnknown("The service gave no usable answer to the command");
  }
  return { status: response.status, body };
}
