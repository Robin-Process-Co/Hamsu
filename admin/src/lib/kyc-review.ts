import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "./admin-audit";
import type { AdminSession } from "./admin-auth-service";
import { KYC_PRELIMINARY_REVIEW, KYC_QUEUE_VIEW, resolveAdminPermissions } from "./admin-rbac";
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
 * D-144 capabilities, resolved on every request from three independent, explicit keys:
 * `kyc:queue:view`, `kyc:preliminary:review` and `kyc:decide`. The singleton Super Admin holds
 * them as explicit day-one defaults; others need a grant. None implies another.
 */
export type KycCapabilities = {
  queueAccess: boolean;
  preliminaryReview: boolean;
  finalDecision: boolean;
};

export async function resolveKycCapabilities(session: AdminSession): Promise<KycCapabilities> {
  const permissions = await resolveAdminPermissions(session);
  return {
    queueAccess: permissions.includes(KYC_QUEUE_VIEW),
    preliminaryReview: permissions.includes(KYC_PRELIMINARY_REVIEW),
    finalDecision: permissions.includes(KYC_DECIDE),
  };
}

/**
 * Case kinds with an approved review procedure: Iranian individual KYC and the three
 * corporate cases (D-144 amendment). Non-Iranian review (§3.2.4 / §3.2.5) stays Proposed.
 */
export const KYC_QUEUE_KINDS = ["iranian_individual_kyc", "company_kyb", "ceo_kyc", "authority"] as const;

export function isQueueKind(kind: string): boolean {
  return (KYC_QUEUE_KINDS as readonly string[]).includes(kind);
}

/** Queue shows cases that need or await reviewer attention. Decided cases stay in history. */
export const KYC_QUEUE_STATUSES = ["under_review", "correction_required"] as const;
/** Listed only when asked for: an approved case may still wait for the activation of its representative (D-290). */
const KYC_FILTER_STATUSES = [...KYC_QUEUE_STATUSES, "approved"] as const;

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
  capability: Capability | readonly Capability[],
  audit: { action: string; method: "GET" | "POST"; target?: string },
): Promise<{ session: AdminSession; capabilities: KycCapabilities } | null> {
  const required: readonly Capability[] = typeof capability === "string" ? [capability] : capability;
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
  if (!required.some((c) => capabilities[c])) {
    await auditDenied(session.keycloakUserId, audit.action, req, `missing_${required.join("_or_")}`, audit.target);
    res.status(403).json({ code: "FORBIDDEN", message: "This KYC capability is not granted" });
    return null;
  }
  return { session, capabilities };
}

const SYNTHETIC_TEST = "EXISTS (SELECT 1 FROM synthetic_test_account s WHERE s.user_account_id = c.user_account_id) AS synthetic_test";

export type KycQueueItem = {
  verificationCaseId: string;
  caseKind: string;
  status: string;
  accountCategory: string | null;
  applicantName: string | null;
  emailMasked: string;
  userAccountId: string | null;
  /** One reviewer has approved and another one is needed. */
  awaitingSecondApproval: boolean;
  /** The account is or was a test account (D-362), not a real person. */
  syntheticTest: boolean;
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
  if (status && !(KYC_FILTER_STATUSES as readonly string[]).includes(status)) {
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
    awaiting_second: boolean;
    synthetic_test: boolean;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT c.verification_case_id, c.case_kind, c.status, c.user_account_id,
            u.account_category, u.first_name, u.last_name, u.email, c.created_at, c.updated_at,
            COALESCE(a.outcome IN ('first_approval', 'first_activation_approval') AND a.decided_at >= c.updated_at
              AND NOT ((c.case_kind = 'ceo_kyc' OR a.outcome = 'first_activation_approval') AND EXISTS (
                SELECT 1 FROM organization_operator op
                WHERE op.user_account_id = c.user_account_id AND op.ceo_identity_evidence_at > a.decided_at)), FALSE) AS awaiting_second,
            ${SYNTHETIC_TEST}
     FROM verification_case c
     LEFT JOIN LATERAL (SELECT outcome, decided_at FROM verification_decision_audit
       WHERE verification_case_id = c.verification_case_id ORDER BY decided_at DESC LIMIT 1) a ON TRUE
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
      awaitingSecondApproval: r.awaiting_second,
      syntheticTest: r.synthetic_test,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    })),
    total: Number(totalRes.rows[0]?.n || 0),
    limit,
    offset,
    counts,
  };
}

export type KycCaseDetail = {
  /** The account is or was a test account (D-362), not a real person. */
  syntheticTest: boolean;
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
  /** CEO and signing-authority cases: where this person stands as the company's representative. */
  representative: { authority: string | null; identityEvidenceAt: string | null; companyRejected: boolean } | null;
  /** A first approval that still counts and waits for another operator. For display; identity-service decides again. */
  firstApproval: { actorId: string; decidedAt: string; byViewer: boolean } | null;
  checks: Array<{
    checkPurpose: string;
    providerOperation: string | null;
    result: string;
    recordedAt: string;
    /** Typed provider evidence for human review. No threshold is applied (D-119). */
    visual: {
      faceVerification: string;
      liveness: string;
      speechSimilarity: string | null;
      printLiveness: string | null;
      replayLiveness: string | null;
    } | null;
    kyb: {
      companyTitle: string | null;
      registrationNo: string | null;
      registrationStatus: string | null;
      registrationDate: string | null;
      subjectListed: boolean | null;
      subjectRoles: string[];
      signatureCategories: string[];
      newspaperDate: string | null;
    } | null;
  }>;
  history: Array<{
    action: string;
    outcome: string | null;
    reason: string;
    actorId: string;
    previousStatus: string | null;
    newStatus: string | null;
    /** Whether one person completed the approval alone (D-352); null where unknown or not applicable. */
    soleApproval: boolean | null;
    decidedAt: string;
  }>;
};

export async function getKycCase(caseId: string, viewerId?: string): Promise<KycCaseDetail | null> {
  if (!isUuid(caseId)) throw new PartiesValidationError("Case id must be a UUID");
  const caseRes = await identityReadQuery<{
    verification_case_id: string;
    case_kind: string;
    status: string;
    party_type: string;
    party_id: string;
    provider: string | null;
    decision_reason: string | null;
    created_at: Date;
    updated_at: Date;
    user_account_id: string | null;
    account_category: string | null;
    first_name: string | null;
    last_name: string | null;
    email: string | null;
    synthetic_test: boolean;
  }>(
    `SELECT c.verification_case_id, c.case_kind, c.status, c.party_type, c.party_id, c.provider, c.decision_reason,
            c.created_at, c.updated_at, c.user_account_id,
            u.account_category, u.first_name, u.last_name, u.email, ${SYNTHETIC_TEST}
     FROM verification_case c
     LEFT JOIN user_account u ON u.user_account_id = c.user_account_id
     WHERE c.verification_case_id = $1`,
    [caseId],
  );
  const c = caseRes.rows[0];
  if (!c || !isQueueKind(c.case_kind)) return null;

  /** The person this case is about: for a CEO case the CEO, whose name is not the account's. */
  let personName = displayName(c.first_name, c.last_name);
  let representative: KycCaseDetail["representative"] = null;
  if (c.case_kind === "ceo_kyc" || c.case_kind === "authority") {
    const standing = await identityReadQuery<{ ceo_full_name: string | null; authority: string | null; evidence_at: Date | null; company_rejected: boolean }>(
      `SELECT op.ceo_full_name, op.ceo_identity_evidence_at AS evidence_at,
              EXISTS (SELECT 1 FROM (
                SELECT DISTINCT ON (case_kind) status FROM verification_case
                WHERE user_account_id = op.user_account_id AND case_kind IN ('company_kyb', 'ceo_kyc', 'authority')
                ORDER BY case_kind, created_at DESC) newest WHERE newest.status = 'rejected') AS company_rejected,
              (SELECT CASE WHEN ra.signing_authority_status = 'rejected' THEN 'rejected' ELSE ra.status END
               FROM representative_authority ra
               WHERE ra.user_account_id = op.user_account_id AND ra.organization_id = op.organization_id
                 AND ($2::uuid IS NULL OR ra.representative_authority_id = $2::uuid)
               ORDER BY ra.created_at DESC LIMIT 1) AS authority
       FROM organization_operator op WHERE op.user_account_id = $1`,
      [c.user_account_id, c.case_kind === "authority" ? c.party_id : null],
    );
    const row = standing.rows[0];
    if (row) {
      if (c.case_kind === "ceo_kyc") personName = displayName(row.ceo_full_name, null);
      representative = {
        authority: row.authority,
        identityEvidenceAt: row.evidence_at ? new Date(row.evidence_at).toISOString() : null,
        companyRejected: row.company_rejected,
      };
    }
  }

  const checks = await identityReadQuery<{
    check_purpose: string;
    provider_operation: string | null;
    result: string;
    recorded_at: Date;
    face_verification: string | null;
    liveness: string | null;
    speech_similarity: string | null;
    print_liveness: string | null;
    replay_liveness: string | null;
    inquiry_first_name: string | null;
    inquiry_last_name: string | null;
    life_status: string | null;
    kyb_operation: string | null;
    company_title: string | null;
    registration_no: string | null;
    registration_status: string | null;
    registration_date: string | null;
    subject_listed: boolean | null;
    subject_roles: string[] | null;
    signature_categories: string[] | null;
    newspaper_date: string | null;
  }>(
    `SELECT k.check_purpose, k.provider_operation, k.result, k.recorded_at,
            v.face_verification::text AS face_verification, v.liveness::text AS liveness,
            v.speech_similarity::text AS speech_similarity, v.print_liveness, v.replay_liveness,
            r.registry_first_name AS inquiry_first_name, r.registry_last_name AS inquiry_last_name, r.life_status,
            b.operation AS kyb_operation, b.company_title, b.registration_no, b.registration_status,
            b.registration_date, b.subject_listed, b.subject_roles, b.signature_categories, b.newspaper_date
     FROM verification_check k
     LEFT JOIN visual_kyc_result v ON v.verification_check_id = k.verification_check_id
     LEFT JOIN kyb_check_result b ON b.verification_check_id = k.verification_check_id
     LEFT JOIN identity_inquiry_result r ON r.verification_check_id = k.verification_check_id
     WHERE k.verification_case_id = $1
     ORDER BY k.recorded_at DESC LIMIT 200`,
    [caseId],
  );
  const history = await identityReadQuery<{
    action: string;
    outcome: string | null;
    reason: string;
    decided_by_actor_id: string;
    previous_status: string | null;
    new_status: string | null;
    sole_approval: boolean | null;
    decided_at: Date;
  }>(
    `SELECT action, outcome, reason, decided_by_actor_id, previous_status, new_status, sole_approval, decided_at
     FROM verification_decision_audit WHERE verification_case_id = $1
     ORDER BY decided_at DESC LIMIT 200`,
    [caseId],
  );

  const last = history.rows[0];
  const evidenceAt = representative?.identityEvidenceAt ? Date.parse(representative.identityEvidenceAt) : 0;
  const waits = last?.outcome === "first_approval" || last?.outcome === "first_activation_approval";
  const seesEvidence = c.case_kind === "ceo_kyc" || last?.outcome === "first_activation_approval";
  const given = waits ? new Date(last.decided_at).getTime() : 0;
  const firstApproval = waits && given >= new Date(c.updated_at).getTime() && !(seesEvidence && evidenceAt > given)
    ? { actorId: last.decided_by_actor_id, decidedAt: new Date(last.decided_at).toISOString(), byViewer: last.decided_by_actor_id === viewerId }
    : null;

  return {
    syntheticTest: c.synthetic_test,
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
    representative,
    firstApproval,
    // The newest 200 are read, and shown oldest first.
    checks: checks.rows.reverse().map((k) => ({
      checkPurpose: k.check_purpose,
      providerOperation: k.provider_operation,
      result: k.result,
      recordedAt: new Date(k.recorded_at).toISOString(),
      visual:
        k.face_verification != null && k.liveness != null
          ? {
              faceVerification: k.face_verification,
              liveness: k.liveness,
              speechSimilarity: k.speech_similarity,
              printLiveness: k.print_liveness,
              replayLiveness: k.replay_liveness,
            }
          : null,
      // The name in the registry, to be compared with the applicant's by the reviewer. The birth date is not shown.
      inquiry: k.check_purpose === "national_identity"
        ? { registryName: displayName(k.inquiry_first_name, k.inquiry_last_name), recordedName: personName, lifeStatus: k.life_status }
        : null,
      kyb: k.kyb_operation
        ? {
            companyTitle: k.company_title,
            registrationNo: k.registration_no,
            registrationStatus: k.registration_status,
            registrationDate: k.registration_date,
            subjectListed: k.subject_listed,
            subjectRoles: k.subject_roles ?? [],
            signatureCategories: k.signature_categories ?? [],
            newspaperDate: k.newspaper_date,
          }
        : null,
    })),
    history: history.rows.reverse().map((h) => ({
      action: h.action,
      outcome: h.outcome,
      reason: h.reason,
      actorId: h.decided_by_actor_id,
      previousStatus: h.previous_status,
      newStatus: h.new_status,
      soleApproval: h.sole_approval,
      decidedAt: new Date(h.decided_at).toISOString(),
    })),
  };
}

/** Time of the identity evidence that the page showed, exactly as this service wrote it. */
export function parseEvidenceTime(body: unknown): string {
  const at = body && typeof body === "object" ? (body as { identityEvidenceAt?: unknown }).identityEvidenceAt : undefined;
  if (typeof at !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(at) || Number.isNaN(Date.parse(at))) {
    throw new PartiesValidationError("The time of the reviewed identity evidence is required");
  }
  return at;
}

/** Bounded reviewer reason (identity enforces the same limit). */
export function parseReason(body: unknown): string {
  const reason = body && typeof body === "object" ? (body as { reason?: unknown }).reason : undefined;
  if (typeof reason !== "string" || !reason.trim() || reason.trim().length > 2000) {
    throw new PartiesValidationError("A reason of 1 to 2000 characters is required");
  }
  return reason.trim();
}

/**
 * For the audit record of a command that identity-service has already answered. A failed write
 * must not turn that answer into "nothing was changed"; it is reported to the log instead.
 */
export function reportLostAudit(action: string, caseId: string, outcome: string): () => void {
  return () => console.error(JSON.stringify({ level: "error", service: "admin-panel", event: "admin_audit_write_failed", action, caseId, outcome }));
}

export async function writeKycAudit(input: {
  actorId: string;
  action: string;
  status: "success" | "failure" | "incomplete";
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
