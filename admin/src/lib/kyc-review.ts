import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "./admin-audit";
import type { AdminSession } from "./admin-auth-service";
import { resolveAdminPermissions, sessionIsSuperAdminSingleton } from "./admin-rbac";
import { adminMutationOriginAllowed, clientIp, requireSession } from "./http";
import { identityReadQuery } from "./identity-read-db";
import { displayName, maskEmail } from "./parties-mask";
import {
  PartiesValidationError,
  firstQueryValue,
  isUuid,
  parsePartiesPage,
  rejectSensitiveSearch,
} from "./parties-query";
import { rejectMainTokenOnAdmin } from "./token-guard";

/** Permission Catalog key for final KYC/KYB decisions (D-076 / D-141). */
export const KYC_DECIDE = "kyc:decide";

/**
 * D-144 capabilities. Queue access and preliminary review have no catalog key yet
 * (D-124 OPEN), so only the singleton Super Admin holds them. `kyc:decide` alone
 * does not imply either.
 */
export type KycCapabilities = {
  queueAccess: boolean;
  preliminaryReview: boolean;
  finalDecision: boolean;
};

export async function resolveKycCapabilities(session: AdminSession): Promise<KycCapabilities> {
  const [singleton, permissions] = await Promise.all([
    sessionIsSuperAdminSingleton(session),
    resolveAdminPermissions(session),
  ]);
  return {
    queueAccess: singleton,
    preliminaryReview: singleton,
    finalDecision: permissions.includes(KYC_DECIDE),
  };
}

/**
 * Case kinds in the approved §3.2.2 queues (D-144): Iranian individual and corporate.
 * Non-Iranian identity and mobile review (§3.2.4 / §3.2.5) stay Proposed and are not exposed.
 */
export const KYC_QUEUE_KINDS = [
  "iranian_individual_kyc",
  "company_kyb",
  "ceo_kyc",
  "authority",
] as const;

export function isQueueKind(kind: string): boolean {
  return (KYC_QUEUE_KINDS as readonly string[]).includes(kind);
}

/** Queue shows cases that need or await reviewer attention. Decided cases stay in history. */
export const KYC_QUEUE_STATUSES = ["under_review", "correction_required"] as const;

type Capability = keyof KycCapabilities;

function bearerClaims(req: NextApiRequest): { iss?: string; azp?: string } | null {
  const auth = req.headers.authorization;
  if (!auth || !/^Bearer\s+/i.test(auth)) return null;
  try {
    const token = auth.replace(/^Bearer\s+/i, "").trim();
    return JSON.parse(Buffer.from(token.split(".")[1] || "", "base64url").toString("utf8") || "{}");
  } catch {
    return null;
  }
}

async function auditDenied(actorId: string, action: string, req: NextApiRequest, reason: string, target?: string) {
  try {
    await writeAdminAudit({
      adminActorId: actorId,
      action: `${action}.denied`,
      status: "denied",
      targetResourceId: target ?? "verification_case",
      ipAddress: clientIp(req),
      detail: { reason },
    });
  } catch {
    // Denial still fails closed when audit write fails.
  }
}

/**
 * Server-side KYC gate: active Admin session, no Main token, current capability
 * (re-resolved per request, so revocation applies immediately), and same-origin for mutations.
 */
export async function requireKycCapability(
  req: NextApiRequest,
  res: NextApiResponse,
  capability: Capability,
  audit: { action: string; method: "GET" | "POST"; target?: string },
): Promise<{ session: AdminSession; capabilities: KycCapabilities } | null> {
  if (req.method !== audit.method) {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return null;
  }
  const claims = bearerClaims(req);
  if (claims && rejectMainTokenOnAdmin(claims)) {
    await auditDenied("unauthenticated", audit.action, req, "main_session", audit.target);
    res.status(403).json({ code: "FORBIDDEN", message: "Main-plane tokens are rejected" });
    return null;
  }
  const session = await requireSession(req);
  if (!session) {
    await auditDenied("unauthenticated", audit.action, req, "unauthenticated", audit.target);
    res.status(401).json({ code: "UNAUTHORIZED", message: "Admin session required" });
    return null;
  }
  if (session.state !== "active") {
    await auditDenied(session.keycloakUserId, audit.action, req, "setup_incomplete", audit.target);
    res.status(403).json({ code: "SETUP_INCOMPLETE", message: "Complete Admin setup first" });
    return null;
  }
  if (audit.method === "POST" && !adminMutationOriginAllowed(req)) {
    await auditDenied(session.keycloakUserId, audit.action, req, "origin_rejected", audit.target);
    res.status(403).json({ code: "FORBIDDEN", message: "Cross-origin request rejected" });
    return null;
  }
  let capabilities: KycCapabilities;
  try {
    capabilities = await resolveKycCapabilities(session);
  } catch {
    res.status(503).json({ code: "PERMISSION_LOOKUP_FAILED", message: "Permission lookup failed" });
    return null;
  }
  if (!capabilities[capability]) {
    await auditDenied(session.keycloakUserId, audit.action, req, `missing_${capability}`, audit.target);
    res.status(403).json({ code: "FORBIDDEN", message: "This KYC capability is not granted" });
    return null;
  }
  return { session, capabilities };
}

export type KycQueueItem = {
  verificationCaseId: string;
  caseKind: string;
  status: string;
  accountCategory: string | null;
  applicantName: string | null;
  emailMasked: string;
  userAccountId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type KycQueuePage = {
  items: KycQueueItem[];
  total: number;
  limit: number;
  offset: number;
  counts: Record<string, number>;
};

/** Queue listing with kind/status filters and exact case-id search (no sensitive identifiers). */
export async function listKycQueue(query: Record<string, unknown>): Promise<KycQueuePage> {
  rejectSensitiveSearch(query);
  const { limit, offset } = parsePartiesPage(query);
  const kind = firstQueryValue(query.kind);
  const status = firstQueryValue(query.status);
  const caseId = firstQueryValue(query.caseId);
  if (kind && !(KYC_QUEUE_KINDS as readonly string[]).includes(kind)) {
    throw new PartiesValidationError("Unknown queue");
  }
  if (status && !(KYC_QUEUE_STATUSES as readonly string[]).includes(status)) {
    throw new PartiesValidationError("Unknown queue status");
  }
  if (caseId && !isUuid(caseId)) {
    throw new PartiesValidationError("Case id must be a UUID");
  }

  const where: string[] = ["c.status = ANY($1::text[])", "c.case_kind = ANY($2::text[])"];
  const params: unknown[] = [status ? [status] : [...KYC_QUEUE_STATUSES], kind ? [kind] : [...KYC_QUEUE_KINDS]];
  if (caseId) {
    params.push(caseId);
    where.push(`c.verification_case_id = $${params.length}`);
  }
  const whereSql = where.join(" AND ");

  const totalRes = await identityReadQuery<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM verification_case c WHERE ${whereSql}`,
    params,
  );
  const countsRes = await identityReadQuery<{ case_kind: string; n: string }>(
    `SELECT case_kind, COUNT(*)::text AS n FROM verification_case
     WHERE status = ANY($1::text[]) AND case_kind = ANY($2::text[])
     GROUP BY case_kind`,
    [[...KYC_QUEUE_STATUSES], [...KYC_QUEUE_KINDS]],
  );
  params.push(limit, offset);
  const rows = await identityReadQuery<{
    verification_case_id: string;
    case_kind: string;
    status: string;
    user_account_id: string | null;
    account_category: string | null;
    first_name: string | null;
    last_name: string | null;
    email: string | null;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT c.verification_case_id, c.case_kind, c.status, c.user_account_id,
            u.account_category, u.first_name, u.last_name, u.email, c.created_at, c.updated_at
     FROM verification_case c
     LEFT JOIN user_account u ON u.user_account_id = c.user_account_id
     WHERE ${whereSql}
     ORDER BY c.updated_at ASC, c.verification_case_id ASC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );

  const counts: Record<string, number> = {};
  for (const k of KYC_QUEUE_KINDS) counts[k] = 0;
  for (const r of countsRes.rows) counts[r.case_kind] = Number(r.n);

  return {
    items: rows.rows.map((r) => ({
      verificationCaseId: r.verification_case_id,
      caseKind: r.case_kind,
      status: r.status,
      accountCategory: r.account_category,
      applicantName: displayName(r.first_name, r.last_name),
      emailMasked: maskEmail(r.email),
      userAccountId: r.user_account_id,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    })),
    total: Number(totalRes.rows[0]?.n || 0),
    limit,
    offset,
    counts,
  };
}

const EVIDENCE_KEYS = [
  "faceVerification",
  "liveness",
  "speechSimilarity",
  "printLiveness",
  "replayLiveness",
] as const;

/** Parses stored Visual KYC evidence. Only known decimal fields are returned. */
export function parseVisualEvidence(ref: string | null): Record<string, string | null> | null {
  if (!ref || !ref.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(ref) as Record<string, unknown>;
    const out: Record<string, string | null> = {};
    for (const key of EVIDENCE_KEYS) {
      const v = parsed[key];
      out[key] = typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? v : null;
    }
    return out;
  } catch {
    return null;
  }
}

export type KycCaseDetail = {
  verificationCaseId: string;
  caseKind: string;
  status: string;
  partyType: string;
  provider: string | null;
  createdAt: string;
  updatedAt: string;
  decisionReason: string | null;
  applicant: {
    userAccountId: string | null;
    accountCategory: string | null;
    name: string | null;
    emailMasked: string;
  };
  checks: Array<{
    checkPurpose: string;
    providerOperation: string | null;
    result: string;
    recordedAt: string;
    /** Visual KYC provider scores. Present only for final deciders (D-119 human review). */
    evidence: Record<string, string | null> | null;
  }>;
  history: Array<{
    action: string;
    outcome: string | null;
    reason: string;
    actorId: string;
    previousStatus: string | null;
    newStatus: string | null;
    decidedAt: string;
  }>;
};

export async function getKycCase(caseId: string, includeEvidence: boolean): Promise<KycCaseDetail | null> {
  if (!isUuid(caseId)) throw new PartiesValidationError("Case id must be a UUID");
  const caseRes = await identityReadQuery<{
    verification_case_id: string;
    case_kind: string;
    status: string;
    party_type: string;
    provider: string | null;
    decision_reason: string | null;
    created_at: Date;
    updated_at: Date;
    user_account_id: string | null;
    account_category: string | null;
    first_name: string | null;
    last_name: string | null;
    email: string | null;
  }>(
    `SELECT c.verification_case_id, c.case_kind, c.status, c.party_type, c.provider, c.decision_reason,
            c.created_at, c.updated_at, c.user_account_id,
            u.account_category, u.first_name, u.last_name, u.email
     FROM verification_case c
     LEFT JOIN user_account u ON u.user_account_id = c.user_account_id
     WHERE c.verification_case_id = $1`,
    [caseId],
  );
  const c = caseRes.rows[0];
  if (!c || !isQueueKind(c.case_kind)) return null;

  const checks = await identityReadQuery<{
    check_purpose: string;
    provider_operation: string | null;
    result: string;
    provider_payload_ref: string | null;
    recorded_at: Date;
  }>(
    `SELECT check_purpose, provider_operation, result, provider_payload_ref, recorded_at
     FROM verification_check WHERE verification_case_id = $1
     ORDER BY recorded_at ASC LIMIT 200`,
    [caseId],
  );
  const history = await identityReadQuery<{
    action: string;
    outcome: string | null;
    reason: string;
    decided_by_actor_id: string;
    previous_status: string | null;
    new_status: string | null;
    decided_at: Date;
  }>(
    `SELECT action, outcome, reason, decided_by_actor_id, previous_status, new_status, decided_at
     FROM verification_decision_audit WHERE verification_case_id = $1
     ORDER BY decided_at ASC LIMIT 200`,
    [caseId],
  );

  return {
    verificationCaseId: c.verification_case_id,
    caseKind: c.case_kind,
    status: c.status,
    partyType: c.party_type,
    provider: c.provider,
    createdAt: new Date(c.created_at).toISOString(),
    updatedAt: new Date(c.updated_at).toISOString(),
    decisionReason: c.decision_reason,
    applicant: {
      userAccountId: c.user_account_id,
      accountCategory: c.account_category,
      name: displayName(c.first_name, c.last_name),
      emailMasked: maskEmail(c.email),
    },
    checks: checks.rows.map((k) => ({
      checkPurpose: k.check_purpose,
      providerOperation: k.provider_operation,
      result: k.result,
      recordedAt: new Date(k.recorded_at).toISOString(),
      evidence: includeEvidence && k.check_purpose === "visual_kyc" ? parseVisualEvidence(k.provider_payload_ref) : null,
    })),
    history: history.rows.map((h) => ({
      action: h.action,
      outcome: h.outcome,
      reason: h.reason,
      actorId: h.decided_by_actor_id,
      previousStatus: h.previous_status,
      newStatus: h.new_status,
      decidedAt: new Date(h.decided_at).toISOString(),
    })),
  };
}

/** Bounded reviewer reason (identity enforces the same limit). */
export function parseReason(body: unknown): string {
  const reason = body && typeof body === "object" ? (body as { reason?: unknown }).reason : undefined;
  if (typeof reason !== "string" || !reason.trim() || reason.trim().length > 2000) {
    throw new PartiesValidationError("A reason of 1 to 2000 characters is required");
  }
  return reason.trim();
}

export async function writeKycAudit(input: {
  actorId: string;
  action: string;
  status: "success" | "failure";
  caseId: string;
  ipAddress: string | null;
  detail?: Record<string, unknown>;
}) {
  await writeAdminAudit({
    adminActorId: input.actorId,
    action: input.action,
    status: input.status,
    targetResourceId: input.caseId,
    ipAddress: input.ipAddress,
    detail: input.detail ?? null,
  });
}
