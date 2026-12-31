import { readFileSync } from "fs";
import type { AdminSession } from "./admin-auth-service";
import { sessionIsSuperAdminSingleton } from "./admin-rbac";
import { CommandOutcomeUnknown, answerIsProof, neverSent } from "./command-delivery";
import { operatorToken } from "./operator-token";

/**
 * D-141 dedicated internal command client (Admin backend → identity).
 * Callers must check the current permission server-side before dispatching. Every call carries
 * the service token and an operator token (D-161); identity-service takes the operator from the
 * latter, so no operator id is sent.
 */

export type FinalKycCommand = {
  verificationCaseId: string;
  outcome: "approved" | "rejected";
  reason: string;
};

export class KycCommandUnavailable extends Error {
  readonly code = "KYC_COMMAND_UNAVAILABLE";
  constructor(message: string) {
    super(message);
  }
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Builds the identity command from the browser's input.
 * Browser operator id, role, and permission fields are ignored (D-141).
 */
export function finalKycCommandFromInput(browserBody: unknown): FinalKycCommand {
  if (!browserBody || typeof browserBody !== "object") {
    throw new Error("VALIDATION");
  }
  const body = browserBody as Record<string, unknown>;
  const verificationCaseId = typeof body.verificationCaseId === "string" ? body.verificationCaseId.trim() : "";
  const outcome = body.outcome === "approved" || body.outcome === "rejected" ? body.outcome : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!UUID_RE.test(verificationCaseId) || !outcome || !reason) {
    throw new Error("VALIDATION");
  }
  return { verificationCaseId, outcome, reason };
}

function secretFromFile(): string {
  const path = process.env.KYC_COMMAND_CLIENT_SECRET_FILE?.trim();
  if (!path) {
    throw new KycCommandUnavailable("KYC command client secret file is not configured");
  }
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    throw new KycCommandUnavailable("KYC command client secret file is unreadable");
  }
  const secret = raw.trim();
  if (!secret) {
    throw new KycCommandUnavailable("KYC command client secret file is empty");
  }
  return secret;
}

function tokenUrl(): string {
  const configured = process.env.KYC_COMMAND_TOKEN_URL?.trim();
  if (configured) return configured;
  const issuer = (process.env.ADMIN_OIDC_ISSUER || "").replace(/\/$/, "");
  if (!issuer) {
    throw new KycCommandUnavailable("Admin IdP issuer is not configured");
  }
  return `${issuer}/protocol/openid-connect/token`;
}

async function commandAccessToken(): Promise<string> {
  const clientId = process.env.KYC_COMMAND_CLIENT_ID?.trim() || "hamsu-admin-kyc-command";
  const secret = secretFromFile();
  let response: Response;
  try {
    response = await fetch(tokenUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: clientId,
        client_secret: secret,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new KycCommandUnavailable("Admin IdP is unreachable for the KYC command client");
  }
  if (!response.ok) {
    throw new KycCommandUnavailable("Admin IdP rejected the KYC command client");
  }
  const payload = (await response.json().catch(() => null)) as { access_token?: unknown } | null;
  if (!payload || typeof payload.access_token !== "string" || !payload.access_token) {
    throw new KycCommandUnavailable("Admin IdP returned no KYC command token");
  }
  return payload.access_token;
}

/** Commands about the person or the representative of a case, all under `kyc:decide`. */
export type RepresentativeCommand = "activate-representative" | "deactivate-representative" | "request-new-video" | "repeat-identity-inquiry";
type CommandName = "final-decision" | "request-missing-information" | RepresentativeCommand;

/**
 * Internal command URL. `IDENTITY_KYC_COMMAND_URL` names the final-decision endpoint; the
 * preliminary-review command is its sibling path on the same internal host.
 */
function commandUrl(name: CommandName = "final-decision"): string {
  const configured = process.env.IDENTITY_KYC_COMMAND_URL?.trim();
  if (configured) return configured.replace(/final-decision$/, name);
  const base = (
    process.env.IDENTITY_SUPPORT_API_BASE || "http://identity-service:3001"
  ).replace(/\/$/, "");
  return `${base}/internal/identity/kyc/${name}`;
}

/**
 * One call to an internal identity-service route. `permission` is the catalog key the Admin
 * backend just verified; support routes have none and are limited to the Super Admin. Every call states whether this
 * session is the recorded single Super Admin; identity-service also asks for the realm role in the operator token.
 */
export async function sendIdentityCommand(
  session: AdminSession,
  url: string,
  input: { method?: "GET" | "POST"; permission?: string; body?: unknown; sensitive: boolean; timeoutMs?: number },
): Promise<{ status: number; body: unknown }> {
  const audience = process.env.KYC_COMMAND_AUDIENCE?.trim();
  if (!audience) throw new KycCommandUnavailable("Identity command audience is not configured");
  const superAdmin = await sessionIsSuperAdminSingleton(session).catch(() => {
    throw new KycCommandUnavailable("The Super Admin record could not be read");
  });
  const token = await commandAccessToken();
  const operator = await operatorToken(session, { audience, scope: `${audience}-aud`, fresh: input.sensitive });
  let response: Response;
  try {
    response = await fetch(url, {
      redirect: "manual", // A redirect could resend the command or its tokens elsewhere.
      method: input.method ?? "POST",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        "x-admin-operator-token": operator,
        ...(input.permission ? { "x-admin-permission": input.permission } : {}),
        ...(superAdmin ? { "x-admin-super-admin": "true" } : {}),
        ...(input.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: input.body === undefined ? undefined : JSON.stringify(input.body),
      signal: AbortSignal.timeout(input.timeoutMs ?? 15_000),
    });
  } catch (err) {
    if ((input.method ?? "POST") !== "GET" && !neverSent(err)) throw new CommandOutcomeUnknown("Identity did not answer the command");
    throw new KycCommandUnavailable("Identity KYC command endpoint is unreachable");
  }
  const body = await response.json().catch(() => ({}));
  if ((input.method ?? "POST") !== "GET" && !answerIsProof(response.status, body)) throw new CommandOutcomeUnknown("Identity gave no usable answer to the command");
  return { status: response.status, body };
}

/**
 * Preliminary review command (D-144 amendment). Sent only after the Admin backend checked
 * current `kyc:preliminary:review`. Same service credential as the final decision.
 */
export async function dispatchRequestMissingInformation(
  session: AdminSession,
  command: { verificationCaseId: string; reason: string },
): Promise<{ status: number; body: unknown }> {
  return sendIdentityCommand(session, commandUrl("request-missing-information"), {
    permission: "kyc:preliminary:review", body: command, sensitive: true,
  });
}

/** Sent only after the Admin backend checked current `kyc:decide`. */
export async function dispatchRepresentativeCommand(
  session: AdminSession,
  name: RepresentativeCommand,
  command: { verificationCaseId: string; reason: string; identityEvidenceAt?: string },
): Promise<{ status: number; body: unknown }> {
  return sendIdentityCommand(session, commandUrl(name), {
    permission: "kyc:decide", body: command, sensitive: true,
    // This one waits for the identity provider: a token and the answer, 15 seconds each.
    ...(name === "repeat-identity-inquiry" ? { timeoutMs: 40_000 } : {}),
  });
}

/**
 * Sends one final-KYC command. Sent only after the Admin backend checked current `kyc:decide`.
 * Neither the secret nor a token is logged.
 */
export async function dispatchFinalKycDecision(
  session: AdminSession,
  command: FinalKycCommand,
): Promise<{ status: number; body: unknown }> {
  return sendIdentityCommand(session, commandUrl(), { permission: "kyc:decide", body: command, sensitive: true });
}
