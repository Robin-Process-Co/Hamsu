import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query } from "./db";
import type { AdminActor } from "./admin-auth";
import { assertCanAccessRestrictedEvidence } from "./admin-auth";
import { EligibilityService } from "./kyc/eligibility.service";

/** Queue kinds aligned with main-plane verification_case.case_kind values. */
export const VERIFICATION_QUEUE_KINDS = [
  "iranian_individual_kyc",
  "company_kyb",
  "ceo_kyc",
  "authority",
  "non_iranian_identity",
  "non_iranian_mobile",
  "representative_change",
] as const;

export type VerificationQueueKind = (typeof VERIFICATION_QUEUE_KINDS)[number];

/**
 * Main-plane support command operations (admin-panel.md §3; §12 review queues).
 * §10 incomplete-registration deactivation remains unavailable until every eligibility
 * integration and D-124 authorization key can be enforced (fail closed).
 * Email-replace Permission Catalog key remains OPEN (D-124) — not implemented.
 * Admin operator scenarios remain unwritten — do not invent role assignments here.
 */
@Injectable()
export class SupportService {
  constructor(private readonly eligibility: EligibilityService) {}

  async listOpenTickets() {
    const { rows } = await query<{
      support_ticket_id: string;
      ticket_type: string;
      status: string;
      user_account_id: string | null;
      summary: string | null;
      updated_at: Date;
    }>(
      `SELECT support_ticket_id, ticket_type, status, user_account_id, summary, updated_at
       FROM support_ticket
       WHERE status IN ('open', 'under_review')
       ORDER BY updated_at DESC
       LIMIT 100`,
    );
    return { tickets: rows };
  }

  async listVerificationQueue(caseKind: string) {
    if (!VERIFICATION_QUEUE_KINDS.includes(caseKind as VerificationQueueKind)) {
      throw new BadRequestException({
        code: "VALIDATION",
        message: "Unsupported verification queue kind",
      });
    }
    const { rows } = await query(
      `SELECT verification_case_id, user_account_id, case_kind, status, party_type, updated_at, created_at
       FROM verification_case
       WHERE case_kind = $1 AND status IN ('under_review', 'in_progress', 'correction_required')
       ORDER BY updated_at ASC
       LIMIT 100`,
      [caseKind],
    );
    return { kind: caseKind, cases: rows };
  }

  async listAllVerificationQueues() {
    const queues: Record<string, unknown[]> = {};
    for (const kind of VERIFICATION_QUEUE_KINDS) {
      const { cases } = await this.listVerificationQueue(kind);
      queues[kind] = cases;
    }
    return { queues };
  }

  async openTicket(input: {
    ticketType: string;
    userAccountId?: string;
    registrationRequestId?: string;
    summary?: string;
  }) {
    const id = uuidv4();
    const now = new Date().toISOString();
    await query(
      `INSERT INTO support_ticket (
         support_ticket_id, user_account_id, registration_request_id, ticket_type,
         status, summary, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,'open',$5,$6,$6)`,
      [
        id,
        input.userAccountId ?? null,
        input.registrationRequestId ?? null,
        input.ticketType,
        input.summary ?? null,
        now,
      ],
    );
    return { supportTicketId: id };
  }

  async ensureNonIranianIdentityCase(userAccountId: string) {
    return this.ensureCase(userAccountId, "non_iranian_identity", "natural_person");
  }

  async ensureCase(
    userAccountId: string,
    caseKind: VerificationQueueKind,
    partyType: "natural_person" | "legal_entity" | "representative_authority" = "natural_person",
  ) {
    const existing = await query<{ verification_case_id: string }>(
      `SELECT verification_case_id FROM verification_case
       WHERE user_account_id = $1 AND case_kind = $2
         AND status NOT IN ('approved', 'rejected')
       LIMIT 1`,
      [userAccountId, caseKind],
    );
    if (existing.rows[0]) {
      return { verificationCaseId: existing.rows[0].verification_case_id };
    }
    const id = uuidv4();
    const now = new Date().toISOString();
    await query(
      `INSERT INTO verification_case (
         verification_case_id, party_type, party_id, user_account_id, case_kind,
         status, created_at, updated_at
       ) VALUES ($1,$2,$3,$3,$4,'under_review',$5,$5)`,
      [id, partyType, userAccountId, caseKind, now],
    );
    return { verificationCaseId: id };
  }

  /**
   * Case workspace without restricted evidence. Document metadata requires kyc:decide.
   */
  async getCaseDetail(actor: AdminActor, verificationCaseId: string) {
    const { rows } = await query<{
      verification_case_id: string;
      party_type: string;
      party_id: string;
      user_account_id: string | null;
      case_kind: string;
      provider: string | null;
      status: string;
      checklist_codes: unknown;
      decided_by_actor_id: string | null;
      decision_reason: string | null;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT verification_case_id, party_type, party_id, user_account_id, case_kind,
              provider, status, checklist_codes, decided_by_actor_id, decision_reason,
              created_at, updated_at
       FROM verification_case WHERE verification_case_id = $1`,
      [verificationCaseId],
    );
    const c = rows[0];
    if (!c) {
      throw new NotFoundException({ code: "NOT_FOUND", message: "Case not found" });
    }

    const checks = await query<{
      verification_check_id: string;
      check_purpose: string;
      provider_operation: string | null;
      result: string;
      recorded_at: Date;
    }>(
      `SELECT verification_check_id, check_purpose, provider_operation, result, recorded_at
       FROM verification_check
       WHERE verification_case_id = $1
       ORDER BY recorded_at DESC
       LIMIT 50`,
      [verificationCaseId],
    );

    const history = await this.listDecisionHistory(verificationCaseId);
    const canEvidence = actor.permissions.includes("kyc:decide") || actor.roles.includes("super_admin");
    let evidenceSummary: { documentCount: number; documents?: unknown[] } = {
      documentCount: 0,
    };
    if (canEvidence) {
      evidenceSummary = await this.listEvidenceMetadata(verificationCaseId);
    } else {
      const count = await query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM verification_document WHERE verification_case_id = $1`,
        [verificationCaseId],
      );
      evidenceSummary = { documentCount: Number(count.rows[0]?.n || 0) };
    }

    let eligibility = null;
    if (c.user_account_id) {
      eligibility = await this.eligibility.evaluate(c.user_account_id);
    }

    return {
      case: {
        verificationCaseId: c.verification_case_id,
        partyType: c.party_type,
        partyId: c.party_id,
        userAccountId: c.user_account_id,
        caseKind: c.case_kind,
        provider: c.provider,
        status: c.status,
        checklistCodes: c.checklist_codes,
        decidedByActorId: c.decided_by_actor_id,
        decisionReason: c.decision_reason,
        createdAt: c.created_at,
        updatedAt: c.updated_at,
      },
      checks: checks.rows.map((r) => ({
        verificationCheckId: r.verification_check_id,
        checkPurpose: r.check_purpose,
        providerOperation: r.provider_operation,
        result: r.result,
        recordedAt: r.recorded_at,
        // Never surface provider payload refs that may point at biometric blobs.
      })),
      decisionHistory: history.entries,
      evidence: evidenceSummary,
      evidenceAccessGranted: canEvidence,
      eligibility,
    };
  }

  /**
   * Restricted evidence metadata only — no document bytes, no biometrics.
   * object_key is returned as a storage reference for authorized retrieval tooling;
   * content is never inlined in API responses or audit payloads.
   */
  async listEvidenceMetadata(verificationCaseId: string) {
    const { rows } = await query<{
      verification_document_id: string;
      document_code: string;
      object_key: string;
      content_type: string | null;
      uploaded_at: Date;
    }>(
      `SELECT verification_document_id, document_code, object_key, content_type, uploaded_at
       FROM verification_document
       WHERE verification_case_id = $1
       ORDER BY uploaded_at DESC
       LIMIT 100`,
      [verificationCaseId],
    );
    return {
      documentCount: rows.length,
      documents: rows.map((d) => ({
        verificationDocumentId: d.verification_document_id,
        documentCode: d.document_code,
        storageRefPresent: Boolean(d.object_key),
        contentType: d.content_type,
        uploadedAt: d.uploaded_at,
        // Intentionally omit object_key from public JSON to reduce accidental log leakage.
      })),
    };
  }

  async getCaseEvidence(actor: AdminActor, verificationCaseId: string) {
    assertCanAccessRestrictedEvidence(actor);
    const exists = await query<{ verification_case_id: string }>(
      `SELECT verification_case_id FROM verification_case WHERE verification_case_id = $1`,
      [verificationCaseId],
    );
    if (!exists.rows[0]) {
      throw new NotFoundException({ code: "NOT_FOUND", message: "Case not found" });
    }
    return this.listEvidenceMetadata(verificationCaseId);
  }

  async listDecisionHistory(verificationCaseId: string) {
    const { rows } = await query<{
      verification_decision_audit_id: string;
      action: string;
      outcome: string | null;
      reason: string;
      decided_by_actor_id: string;
      permission_key_used: string;
      case_kind: string;
      previous_status: string | null;
      new_status: string | null;
      decided_at: Date;
    }>(
      `SELECT verification_decision_audit_id, action, outcome, reason, decided_by_actor_id,
              permission_key_used, case_kind, previous_status, new_status, decided_at
       FROM verification_decision_audit
       WHERE verification_case_id = $1
       ORDER BY decided_at DESC
       LIMIT 100`,
      [verificationCaseId],
    );
    return {
      entries: rows.map((r) => ({
        auditId: r.verification_decision_audit_id,
        action: r.action,
        outcome: r.outcome,
        reason: r.reason,
        decidedByActorId: r.decided_by_actor_id,
        permissionKeyUsed: r.permission_key_used,
        caseKind: r.case_kind,
        previousStatus: r.previous_status,
        newStatus: r.new_status,
        decidedAt: r.decided_at,
      })),
    };
  }

  private async writeDecisionAudit(input: {
    verificationCaseId: string;
    action: "approve" | "reject" | "request_missing_info" | "status_change";
    outcome?: string | null;
    reason: string;
    actorId: string;
    permissionKeyUsed: string;
    caseKind: string;
    previousStatus?: string | null;
    newStatus?: string | null;
  }) {
    await query(
      `INSERT INTO verification_decision_audit (
         verification_decision_audit_id, verification_case_id, action, outcome, reason,
         decided_by_actor_id, permission_key_used, case_kind, previous_status, new_status, decided_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW())`,
      [
        uuidv4(),
        input.verificationCaseId,
        input.action,
        input.outcome ?? null,
        input.reason,
        input.actorId,
        input.permissionKeyUsed,
        input.caseKind,
        input.previousStatus ?? null,
        input.newStatus ?? null,
      ],
    );
  }

  /**
   * Request missing information — preparer workflow. Does not finalize approve/reject.
   * Until D-124 queue scopes exist, any authenticated Admin actor may request (session gate on BFF).
   * Final decide remains kyc:decide only.
   */
  async requestMissingInformation(
    actor: AdminActor,
    input: { verificationCaseId: string; reason: string },
  ) {
    if (!input.reason.trim()) {
      throw new BadRequestException({ code: "VALIDATION", message: "Reason required" });
    }
    const { rows } = await query<{
      verification_case_id: string;
      case_kind: string;
      status: string;
      user_account_id: string | null;
    }>(
      `SELECT verification_case_id, case_kind, status, user_account_id
       FROM verification_case WHERE verification_case_id = $1`,
      [input.verificationCaseId],
    );
    const c = rows[0];
    if (!c) {
      throw new NotFoundException({ code: "NOT_FOUND", message: "Case not found" });
    }
    if (c.status === "approved" || c.status === "rejected") {
      throw new BadRequestException({ code: "VALIDATION", message: "Case already decided" });
    }
    const previous = c.status;
    const now = new Date().toISOString();
    await query(
      `UPDATE verification_case
       SET status = 'correction_required', decision_reason = $1, updated_at = $2
       WHERE verification_case_id = $3`,
      [input.reason.trim(), now, input.verificationCaseId],
    );
    await query(
      `INSERT INTO verification_check (
         verification_check_id, verification_case_id, check_purpose, provider_operation,
         result, provider_payload_ref, recorded_at
       ) VALUES ($1,$2,'missing_information_request',NULL,'pending',NULL,NOW())`,
      [uuidv4(), input.verificationCaseId],
    );
    await this.writeDecisionAudit({
      verificationCaseId: input.verificationCaseId,
      action: "request_missing_info",
      outcome: null,
      reason: input.reason.trim(),
      actorId: actor.actorId,
      permissionKeyUsed: "admin_session",
      caseKind: c.case_kind,
      previousStatus: previous,
      newStatus: "correction_required",
    });
    let eligibility = null;
    if (c.user_account_id) {
      eligibility = await this.eligibility.evaluate(c.user_account_id);
    }
    return { requested: true as const, status: "correction_required" as const, eligibility };
  }

  /**
   * Final non-Iranian identity approval/rejection — requires kyc:decide (§12 / D-076).
   * Does not require video/telephone for all users.
   */
  async decideNonIranianIdentity(
    actor: AdminActor,
    input: {
      verificationCaseId: string;
      outcome: "approved" | "rejected";
      reason: string;
    },
  ) {
    return this.decideVerificationCase(actor, {
      ...input,
      checkPurpose: "support_identity_review",
    });
  }

  /**
   * Final decide for a verification case (Visual KYC human review D-119, mobile review, etc.).
   * D-141: Admin RBAC is enforced before this method is called. `actor.actorId` is
   * audit attribution only. This method does not read Admin RBAC or the actor role.
   */
  async decideVerificationCase(
    actor: AdminActor,
    input: {
      verificationCaseId: string;
      outcome: "approved" | "rejected";
      reason: string;
      checkPurpose?: string;
    },
  ) {
    if (!actor.actorId.trim()) {
      throw new BadRequestException({ code: "VALIDATION", message: "Operator id required" });
    }
    if (!input.reason.trim()) {
      throw new BadRequestException({ code: "VALIDATION", message: "Reason required" });
    }
    const { rows } = await query<{
      verification_case_id: string;
      case_kind: string;
      status: string;
      user_account_id: string | null;
      party_id: string;
    }>(
      `SELECT verification_case_id, case_kind, status, user_account_id, party_id
       FROM verification_case WHERE verification_case_id = $1`,
      [input.verificationCaseId],
    );
    const c = rows[0];
    if (!c) {
      throw new NotFoundException({ code: "NOT_FOUND", message: "Case not found" });
    }
    if (c.status === "approved" || c.status === "rejected") {
      throw new BadRequestException({ code: "VALIDATION", message: "Case already decided" });
    }
    if (c.case_kind === "representative_change") {
      await this.applyRepresentativeDecision(c.party_id, input.outcome, actor.actorId);
    }
    const previous = c.status;
    const now = new Date().toISOString();
    await query(
      `UPDATE verification_case
       SET status = $1, decided_by_actor_id = $2, decision_reason = $3, updated_at = $4
       WHERE verification_case_id = $5`,
      [input.outcome, actor.actorId, input.reason.trim(), now, input.verificationCaseId],
    );
    const purpose =
      input.checkPurpose ||
      (c.case_kind === "iranian_individual_kyc"
        ? "visual_kyc"
        : c.case_kind === "non_iranian_mobile"
          ? "support_mobile_review"
          : c.case_kind === "non_iranian_identity"
            ? "support_identity_review"
            : c.case_kind === "authority"
              ? "signing_authority"
              : c.case_kind === "ceo_kyc"
                ? "ceo_kyc"
                : c.case_kind === "representative_change"
                  ? "representative_change"
                  : "company_info");
    await query(
      `INSERT INTO verification_check (
         verification_check_id, verification_case_id, check_purpose, provider_operation,
         result, provider_payload_ref, recorded_at
       ) VALUES ($1,$2,$3,NULL,$4,NULL,NOW())`,
      [uuidv4(), input.verificationCaseId, purpose, input.outcome],
    );
    await this.writeDecisionAudit({
      verificationCaseId: input.verificationCaseId,
      action: input.outcome === "approved" ? "approve" : "reject",
      outcome: input.outcome,
      reason: input.reason.trim(),
      actorId: actor.actorId,
      permissionKeyUsed: "kyc:decide",
      caseKind: c.case_kind,
      previousStatus: previous,
      newStatus: input.outcome,
    });

    let eligibility = null;
    if (c.user_account_id) {
      eligibility = await this.eligibility.evaluate(c.user_account_id);
    }
    return {
      decided: true as const,
      outcome: input.outcome,
      checkPurpose: purpose,
      eligibility,
    };
  }

  /**
   * Applies the decision to the authority row linked by verification_case.party_id.
   * Does not sweep every pending row for a user. Existing active representative
   * stays active until this approval supersedes them (kyc-eligibility.md §6).
   */
  private async applyRepresentativeDecision(
    representativeAuthorityId: string,
    outcome: "approved" | "rejected",
    actorId: string,
  ) {
    const { rows } = await query<{
      representative_authority_id: string;
      organization_id: string;
      status: string;
    }>(
      `SELECT representative_authority_id, organization_id, status
       FROM representative_authority WHERE representative_authority_id = $1`,
      [representativeAuthorityId],
    );
    const row = rows[0];
    if (!row || row.status !== "pending") {
      throw new BadRequestException({
        code: "REPRESENTATIVE_CASE_UNLINKED",
        message: "Representative change is not linked to a pending authority row",
      });
    }
    if (outcome === "rejected") {
      await query(
        `UPDATE representative_authority
         SET status = 'rejected', is_active_v1 = FALSE,
             decided_by_actor_id = $2, decided_at = NOW(), updated_at = NOW()
         WHERE representative_authority_id = $1`,
        [row.representative_authority_id, actorId],
      );
      return;
    }
    await query(
      `UPDATE representative_authority
       SET status = 'superseded', is_active_v1 = FALSE, updated_at = NOW()
       WHERE organization_id = $1 AND is_active_v1 = TRUE
         AND representative_authority_id <> $2`,
      [row.organization_id, row.representative_authority_id],
    );
    await query(
      `UPDATE representative_authority
       SET status = 'active', is_active_v1 = TRUE,
           signing_authority_status = 'established',
           decided_by_actor_id = $2, decided_at = NOW(), updated_at = NOW()
       WHERE representative_authority_id = $1`,
      [row.representative_authority_id, actorId],
    );
  }

  async listPendingRepresentativeChanges() {
    const fromCases = await this.listVerificationQueue("representative_change");
    const { rows } = await query<{
      representative_authority_id: string;
      organization_id: string;
      user_account_id: string;
      status: string;
      signing_authority_status: string;
      updated_at: Date;
    }>(
      `SELECT representative_authority_id, organization_id, user_account_id, status,
              signing_authority_status, updated_at
       FROM representative_authority
       WHERE status = 'pending'
       ORDER BY updated_at ASC
       LIMIT 100`,
    );
    return {
      cases: fromCases.cases,
      pendingAuthorities: rows.map((r) => ({
        representativeAuthorityId: r.representative_authority_id,
        organizationId: r.organization_id,
        userAccountId: r.user_account_id,
        status: r.status,
        signingAuthorityStatus: r.signing_authority_status,
        updatedAt: r.updated_at,
      })),
    };
  }

  /**
   * §10 incomplete-registration deactivation — intentionally unavailable.
   */
  async deactivateIncompleteRegistration(
    _actor: AdminActor,
    _input: { userAccountId: string; supportTicketId: string; reason: string },
  ): Promise<never> {
    throw new ServiceUnavailableException({
      code: "DEACTIVATION_UNAVAILABLE",
      message:
        "Incomplete-registration deactivation is unavailable until obligation, contract, and financial-history eligibility checks and the D-124 authorization key can all be enforced",
    });
  }
}
