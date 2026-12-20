import { readFileSync } from "fs";

/**
 * D-141 dedicated internal command client (Admin backend → identity).
 * Callers must check current `kyc:decide` server-side before dispatching.
 */

export type FinalKycCommand = {
  verificationCaseId: string;
  outcome: "approved" | "rejected";
  reason: string;
  operatorId: string;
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
 * Builds the identity command from the Admin session.
 * Browser operator id, role, and permission fields are ignored (D-141).
 */
export function finalKycCommandFromSession(
  sessionOperatorId: string,
  browserBody: unknown,
): FinalKycCommand {
  const operatorId = sessionOperatorId.trim();
  if (!operatorId) {
    throw new KycCommandUnavailable("Admin session has no operator id");
  }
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
  return { verificationCaseId, outcome, reason, operatorId };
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

type CommandName = "final-decision" | "request-missing-information";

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

async function sendCommand(name: CommandName, payload: unknown): Promise<{ status: number; body: unknown }> {
  const token = await commandAccessToken();
  let response: Response;
  try {
    response = await fetch(commandUrl(name), {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new KycCommandUnavailable("Identity KYC command endpoint is unreachable");
  }
  const body = await response.json().catch(() => ({}));
  return { status: response.status, body };
}

/**
 * Preliminary review command (D-144 amendment). Sent only after the Admin backend checked
 * current `kyc:preliminary:review`. Same service credential as the final decision.
 */
export async function dispatchRequestMissingInformation(command: {
  verificationCaseId: string;
  reason: string;
  operatorId: string;
}): Promise<{ status: number; body: unknown }> {
  return sendCommand("request-missing-information", command);
}

/**
 * Sends one final-KYC command. The bearer is the service token, never the operator token.
 * Does not log the secret or the token.
 */
export async function dispatchFinalKycDecision(
  command: FinalKycCommand,
): Promise<{ status: number; body: unknown }> {
  return sendCommand("final-decision", command);
}
