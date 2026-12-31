import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import type { PoolClient } from "pg";
import { approvesAlone } from "./approval-mode";
import { query, queryOn, withTransaction } from "./db";
import { IDENTITY_CONFIRMED, inquireIdentity, inquiryNotPossible, newestInquiry } from "./kyc/identity-inquiry";
import { representativeChanged, statusChanged } from "./outbox/identity-notice";
import { activateRepresentative, dropIdentityEvidence, endRepresentative, type Activation } from "./participation/representative-activation";
import { establishTradingParty } from "./participation/trading-party";

/** Granular check purpose recorded with a reviewer outcome (data-models.md §2.5A). */
const REVIEW_CHECK_PURPOSE: Record<string, string> = {
  iranian_individual_kyc: "visual_kyc",
  non_iranian_identity: "support_identity_review",
  non_iranian_mobile: "support_mobile_review",
  company_kyb: "company_info",
  ceo_kyc: "ceo_relationship",
  authority: "signing_authority",
};

/**
 * Case kinds with an approved review procedure (D-144 / admin-menu.md §3.2.2–§3.2.3).
 * Corporate cases carry provider-backed KYB evidence (D-144 amendment 2026-12-21).
 * Non-Iranian identity and mobile review (§3.2.4 / §3.2.5) stay Proposed.
 */
export const REVIEWABLE_CASE_KINDS: ReadonlySet<string> = new Set([
  "iranian_individual_kyc",
  "company_kyb",
  "ceo_kyc",
  "authority",
]);

/** Permission Catalog key that authorizes preliminary review (D-144 amendment). */
export const KYC_PRELIMINARY_REVIEW = "kyc:preliminary:review";

/** Audit outcome of a request for another video; the applicant is shown its reason. */
export const NEW_VIDEO_REQUESTED = "new_video_requested";

/** Each approval of a company takes two different operators, or the Super Admin alone while that is the setting (D-352). */
const COMPANY_CASE_KINDS: ReadonlySet<string> = new Set(["company_kyb", "ceo_kyc", "authority"]);
/** Case kinds that prove who a person is: approved only after the registry confirmed national code and birth date (D-344). */
const PERSON_CASE_KINDS: ReadonlySet<string> = new Set(["iranian_individual_kyc", "ceo_kyc"]);
/** Audit outcomes of a first approval. It changes nothing but this record. */
export const FIRST_APPROVAL = "first_approval";
export const FIRST_ACTIVATION_APPROVAL = "first_activation_approval";

type LockedCase = { verification_case_id: string; case_kind: string; status: string; party_id: string; user_account_id: string | null };

function boundedReason(input: string): string {
  const reason = input.trim();
  if (!reason || reason.length > 2000) {
    throw new BadRequestException({ code: "VALIDATION", message: "Reason required" });
  }
  return reason;
}

/**
 * Main-plane support command operations (§12 review queues).
 * §10 incomplete-registration deactivation remains unavailable until every eligibility
 * integration and D-124 authorization key can be enforced (fail closed).
 * Email-replace Permission Catalog key remains OPEN (D-124) — not implemented.
 * Admin operator scenarios remain unwritten — do not invent role assignments here.
 */
@Injectable()
export class SupportService {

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
    const { rows } = await query(
      `SELECT verification_case_id, user_account_id, case_kind, status, updated_at
       FROM verification_case
       WHERE case_kind = $1 AND status IN ('under_review', 'in_progress', 'correction_required')
       ORDER BY updated_at ASC
       LIMIT 100`,
      [caseKind],
    );
    return { cases: rows };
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
    const existing = await query<{ verification_case_id: string }>(
      `SELECT verification_case_id FROM verification_case
       WHERE user_account_id = $1 AND case_kind = 'non_iranian_identity'
         AND status NOT IN ('approved', 'rejected', 'closed')
       LIMIT 1`,
      [userAccountId],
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
       ) VALUES ($1,'natural_person',$2,$2,'non_iranian_identity','under_review',$3,$3)`,
      [id, userAccountId, now],
    );
    return { verificationCaseId: id };
  }

  /**
   * Final KYC/KYB decision (D-141). Reached only through the internal command endpoint
   * after Admin checked current `kyc:decide`. Only a submitted case (under_review) is decided.
   * The operator id is audit context; identity does not resolve Admin RBAC.
   * An approval of a company case takes two operators, or the Super Admin alone (D-352); one is enough to reject.
   */
  async decideVerificationCase(
    operatorId: string,
    input: { verificationCaseId: string; outcome: "approved" | "rejected"; reason: string },
    superAdmin = false,
  ) {
    const reason = input.reason.trim();
    if (!reason) {
      throw new BadRequestException({ code: "VALIDATION", message: "Reason required" });
    }
    return withTransaction(async (client) => {
      const c = await this.lockCase(client, input.verificationCaseId);
      if (c.status === "approved" || c.status === "rejected") {
        throw new ConflictException({ code: "CASE_ALREADY_DECIDED", message: "Case already decided" });
      }
      if (c.status !== "under_review") {
        throw new ConflictException({ code: "CASE_NOT_SUBMITTED", message: "Only a case under review can be decided" });
      }
      if (input.outcome === "approved" && c.case_kind === "ceo_kyc") {
        const person = await client.query(
          `SELECT 1 FROM organization_operator WHERE user_account_id = $1 AND ceo_identity_evidence_at IS NOT NULL`,
          [c.user_account_id],
        );
        if (person.rowCount === 0) {
          throw new ConflictException({
            code: "REPRESENTATIVE_IDENTITY_MISSING",
            message: "The person named as CEO has not proven their own identity on this account",
          });
        }
      }
      if (input.outcome === "approved" && PERSON_CASE_KINDS.has(c.case_kind)) {
        const { rows } = await client.query<{ confirmed: boolean }>(`SELECT ${IDENTITY_CONFIRMED} AS confirmed`, [c.user_account_id]);
        if (!rows[0].confirmed) {
          throw new ConflictException({
            code: "IDENTITY_NOT_CONFIRMED",
            message: "The registry has not confirmed the national code with the birth date. The case can be returned, or the inquiry repeated",
          });
        }
      }
      const apply = (sole: boolean | null) => this.applyDecision(client, c, operatorId, input.outcome, reason, sole);
      if (input.outcome === "approved" && COMPANY_CASE_KINDS.has(c.case_kind)) {
        if (!(await this.completeApproval(client, c, operatorId, superAdmin, reason, FIRST_APPROVAL, apply))) {
          return { decided: false as const, outcome: "awaiting_second_approval" as const };
        }
      } else {
        await apply(null);
      }
      return { decided: true as const, outcome: input.outcome };
    });
  }

  private async applyDecision(client: PoolClient, c: LockedCase, operatorId: string, outcome: "approved" | "rejected", reason: string, sole: boolean | null): Promise<void> {
    await client.query(
      `UPDATE verification_case
       SET status = $2, decided_by_actor_id = $3, decision_reason = $4, updated_at = NOW()
       WHERE verification_case_id = $1`,
      [c.verification_case_id, outcome, operatorId, reason],
    );
    await client.query(
      `INSERT INTO verification_check (
         verification_check_id, verification_case_id, check_purpose, provider_operation,
         result, provider_payload_ref, recorded_at
       ) VALUES ($1,$2,$3,'support_final_decision',$4,NULL,NOW())`,
      [uuidv4(), c.verification_case_id, REVIEW_CHECK_PURPOSE[c.case_kind] ?? "support_identity_review", outcome],
    );
    if (outcome === "approved") await establishTradingParty(client, c);
    if (c.case_kind === "authority") {
      // The reviewed signing-authority outcome. Activation follows below, with the last approval.
      await client.query(
        `UPDATE representative_authority
         SET signing_authority_status = $2, decided_by_actor_id = $3, decided_at = NOW(), updated_at = NOW()
         WHERE representative_authority_id = $1`,
        [c.party_id, outcome === "approved" ? "established" : "rejected", operatorId],
      );
    }
    await this.writeDecisionAudit(client, {
      caseId: c.verification_case_id,
      action: outcome === "approved" ? "approve" : "reject",
      outcome,
      reason,
      actorId: operatorId,
      permissionKeyUsed: "kyc:decide",
      caseKind: c.case_kind,
      previousStatus: c.status,
      newStatus: outcome,
      sole,
    });
    const activation = outcome === "approved" ? await activateRepresentative(client, c) : null;
    if (activation) await this.writeActivationAudit(client, activation, operatorId, reason, sole);
    if (!c.user_account_id) return;
    // A company is finished with the approval that makes its representative active; a person with their own case.
    const complete = outcome === "approved" && (activation !== null || !COMPANY_CASE_KINDS.has(c.case_kind));
    await statusChanged(queryOn(client), c.user_account_id, c.case_kind, outcome, complete);
    if (activation) await representativeChanged(queryOn(client), { current: c.user_account_id, previous: activation.previousAccountId });
  }

  /**
   * Applies the approval when it is complete: another operator already gave the first one and the case is still as
   * that person saw it, or this operator approves alone (D-352). `apply` learns which, for the record. Otherwise
   * records this one as the first and answers false. A first approval passes the same checks as the last: `apply`
   * runs and is undone, and a refusal in it is the answer.
   */
  private async completeApproval(
    client: PoolClient, c: LockedCase, operatorId: string, superAdmin: boolean, reason: string,
    step: typeof FIRST_APPROVAL | typeof FIRST_ACTIVATION_APPROVAL, apply: (sole: boolean) => Promise<void>,
  ): Promise<boolean> {
    // Any later entry, a change of the case or newer identity evidence ends a first approval.
    const { rows } = await client.query<{ actor: string }>(
      `SELECT a.decided_by_actor_id AS actor
       FROM (SELECT * FROM verification_decision_audit WHERE verification_case_id = $1 ORDER BY decided_at DESC LIMIT 1) a
       JOIN verification_case c USING (verification_case_id)
       WHERE a.outcome = $2 AND a.decided_at >= c.updated_at
         AND NOT ((c.case_kind = 'ceo_kyc' OR a.outcome = '${FIRST_ACTIVATION_APPROVAL}') AND EXISTS (
           SELECT 1 FROM organization_operator op
           WHERE op.user_account_id = c.user_account_id AND op.ceo_identity_evidence_at > a.decided_at))`,
      [c.verification_case_id, step],
    );
    const first = rows[0]?.actor;
    const bySecond = first !== undefined && first !== operatorId;
    if (bySecond || (await approvesAlone(client, "company_approval", superAdmin))) {
      await apply(!bySecond);
      return true;
    }
    if (first === operatorId) {
      throw new ConflictException({ code: "SECOND_APPROVER_REQUIRED", message: "Another operator has to give the second approval" });
    }
    await client.query("SAVEPOINT first_approval");
    await apply(false);
    await client.query("ROLLBACK TO SAVEPOINT first_approval");
    await this.writeDecisionAudit(client, {
      caseId: c.verification_case_id, action: "approve", outcome: step, reason, actorId: operatorId,
      permissionKeyUsed: "kyc:decide", caseKind: c.case_kind, previousStatus: c.status, newStatus: c.status,
    });
    return false;
  }

  /**
   * Runs the activation of D-290 once more for an approved authority case, when a condition was missing at
   * the last approval. No approval is given or changed. The operator also accepts the identity
   * evidence they saw, even after the CEO approval; newer evidence is refused. Reached only through the internal
   * command after Admin checked current `kyc:decide`. Takes as many operators as an approval.
   */
  async activateApprovedRepresentative(operatorId: string, input: { verificationCaseId: string; reason: string; identityEvidenceAt: Date }, superAdmin = false) {
    const reason = boundedReason(input.reason);
    return withTransaction(async (client) => {
      const c = await this.lockCase(client, input.verificationCaseId);
      if (c.case_kind !== "authority" || c.status !== "approved") {
        throw new ConflictException({ code: "AUTHORITY_NOT_APPROVED", message: "Only an approved signing-authority case can be checked again" });
      }
      const apply = async (sole: boolean) => {
        const activation = await activateRepresentative(client, c, input.identityEvidenceAt);
        // Another case than the one the operator looked at is refused, and the transaction undone.
        if (activation?.authorityCaseId !== c.verification_case_id) {
          throw new ConflictException({
            code: "REPRESENTATIVE_CONDITIONS_MISSING",
            message: "The representative is already decided, or an approval or the person's own identity evidence is missing or not the one reviewed",
          });
        }
        await this.writeActivationAudit(client, activation, operatorId, reason, sole);
        // The approvals came earlier and did not finish the verification; this check does.
        await statusChanged(queryOn(client), c.user_account_id!, c.case_kind, "approved", true);
        await representativeChanged(queryOn(client), { current: c.user_account_id!, previous: activation.previousAccountId });
      };
      if (!(await this.completeApproval(client, c, operatorId, superAdmin, reason, FIRST_ACTIVATION_APPROVAL, apply))) {
        return { activated: false as const, outcome: "awaiting_second_approval" as const };
      }
      return { activated: true as const };
    });
  }

  /**
   * Ends an active representative who is known to have lost the authority (TD-012). The approvals of the
   * three cases stay as they are; this person does not become active again on them. Permission as above.
   */
  async deactivateRepresentative(operatorId: string, input: { verificationCaseId: string; reason: string }) {
    const reason = boundedReason(input.reason);
    return withTransaction(async (client) => {
      const c = await this.lockCase(client, input.verificationCaseId);
      const ended = c.case_kind === "authority" && c.user_account_id !== null
        && await endRepresentative(client, { authorityId: c.party_id, userAccountId: c.user_account_id });
      if (!ended) {
        throw new ConflictException({ code: "REPRESENTATIVE_NOT_ACTIVE", message: "This case has no active representative" });
      }
      await this.writeDecisionAudit(client, {
        caseId: c.verification_case_id, action: "status_change", outcome: "representative_deactivated", reason, actorId: operatorId,
        permissionKeyUsed: "kyc:decide", caseKind: c.case_kind, previousStatus: "active", newStatus: "superseded",
      });
      await representativeChanged(queryOn(client), { current: null, previous: c.user_account_id! });
      return { deactivated: true as const };
    });
  }

  /**
   * Asks the person of an approved CEO case for another video while they are not the representative yet.
   * The approval stays; the new video counts only after an operator checks the activation again (D-290).
   */
  async requestNewVideo(operatorId: string, input: { verificationCaseId: string; reason: string }) {
    const reason = boundedReason(input.reason);
    return withTransaction(async (client) => {
      const c = await this.lockCase(client, input.verificationCaseId);
      const dropped = c.case_kind === "ceo_kyc" && c.status === "approved" && c.user_account_id !== null
        && await dropIdentityEvidence(client, c.user_account_id);
      if (!dropped) {
        throw new ConflictException({
          code: "NEW_VIDEO_NOT_POSSIBLE",
          message: "Only the video of an approved CEO case can be asked for again, before the representative is decided and while no case of the company is rejected",
        });
      }
      await this.writeDecisionAudit(client, {
        caseId: c.verification_case_id, action: "request_missing_info", outcome: NEW_VIDEO_REQUESTED, reason, actorId: operatorId,
        permissionKeyUsed: "kyc:decide", caseKind: c.case_kind, previousStatus: c.status, newStatus: c.status,
      });
      // The approval stays, but the person has to act again.
      await statusChanged(queryOn(client), c.user_account_id!, c.case_kind, "correction_required", false);
      return { requested: true as const };
    });
  }

  /**
   * Asks the registry again for a person whose inquiry is missing, unclear or a mismatch. Decides nothing. The request is
   * recorded right before it is sent, and then ends a first approval that was given earlier; a refusal records nothing.
   */
  async repeatIdentityInquiry(operatorId: string, input: { verificationCaseId: string; reason: string }) {
    const reason = boundedReason(input.reason);
    const subject = (record: boolean) => withTransaction(async (client) => {
      const c = await this.lockCase(client, input.verificationCaseId);
      const open = PERSON_CASE_KINDS.has(c.case_kind) && (c.status === "under_review" || c.status === "approved") && c.user_account_id;
      const newest = open ? await newestInquiry(queryOn(client), c.user_account_id!) : null;
      if (!newest || newest.result === "matched") throw inquiryNotPossible();
      if (record) {
        await this.writeDecisionAudit(client, {
          caseId: c.verification_case_id, action: "status_change", outcome: "identity_inquiry_repeated", reason, actorId: operatorId,
          permissionKeyUsed: "kyc:decide", caseKind: c.case_kind, previousStatus: c.status, newStatus: c.status,
        });
      }
      return newest;
    });
    return { result: await inquireIdentity(await subject(false), async () => { await subject(true); }) };
  }

  /**
   * Preliminary review (D-144 amendment): return a submitted case to the applicant for
   * correction. Not a final decision. Reached only through the internal command after the
   * Admin backend checked current `kyc:preliminary:review`; the basis is stored in the audit.
   */
  async requestMissingInformation(
    actorId: string,
    input: { verificationCaseId: string; reason: string; authorizationBasis: string },
  ) {
    const reason = input.reason.trim();
    if (!reason || reason.length > 2000) {
      throw new BadRequestException({ code: "VALIDATION", message: "Reason required" });
    }
    if (input.authorizationBasis !== KYC_PRELIMINARY_REVIEW) {
      throw new BadRequestException({ code: "VALIDATION", message: "Unknown authorization basis" });
    }
    return withTransaction(async (client) => {
      const c = await this.lockCase(client, input.verificationCaseId);
      if (c.status !== "under_review") {
        throw new ConflictException({ code: "CASE_NOT_SUBMITTED", message: "Only a case under review can be returned" });
      }
      await client.query(
        `UPDATE verification_case
         SET status = 'correction_required', decision_reason = $2, updated_at = NOW()
         WHERE verification_case_id = $1`,
        [c.verification_case_id, reason],
      );
      // A returned CEO case needs a new video: sending the company form again must not bring back the old one.
      if (c.case_kind === "ceo_kyc") {
        await client.query(`UPDATE organization_operator SET ceo_identity_evidence_at = NULL WHERE user_account_id = $1`, [c.user_account_id]);
      }
      await this.writeDecisionAudit(client, {
        caseId: c.verification_case_id,
        action: "request_missing_info",
        outcome: null,
        reason,
        actorId,
        permissionKeyUsed: input.authorizationBasis,
        caseKind: c.case_kind,
        previousStatus: c.status,
        newStatus: "correction_required",
      });
      if (c.user_account_id) await statusChanged(queryOn(client), c.user_account_id, c.case_kind, "correction_required", false);
      return { status: "correction_required" as const };
    });
  }

  private async lockCase(client: PoolClient, caseId: string): Promise<LockedCase> {
    const { rows } = await client.query<LockedCase>(
      `SELECT verification_case_id, case_kind, status, party_id, user_account_id
       FROM verification_case WHERE verification_case_id = $1 FOR UPDATE`,
      [caseId],
    );
    if (!rows[0]) {
      throw new NotFoundException({ code: "NOT_FOUND", message: "Case not found" });
    }
    if (!REVIEWABLE_CASE_KINDS.has(rows[0].case_kind)) {
      throw new ConflictException({
        code: "CASE_KIND_NOT_REVIEWABLE",
        message: "No approved review procedure exists for this case kind",
      });
    }
    // Asked after the case is held, so a submission that just finished is seen. The review of a foreign
    // company needs its files, which no route shows yet.
    if (COMPANY_CASE_KINDS.has(rows[0].case_kind)) {
      const foreign = await client.query(`SELECT 1 FROM foreign_company_submission WHERE user_account_id = $1 LIMIT 1`, [rows[0].user_account_id]);
      if (foreign.rowCount) {
        throw new ConflictException({ code: "CASE_KIND_NOT_REVIEWABLE", message: "The review of a foreign company is not open yet" });
      }
    }
    return rows[0];
  }

  private async writeActivationAudit(client: PoolClient, activation: Activation, actorId: string, reason: string, sole: boolean | null) {
    const record = (caseId: string, outcome: string, previousStatus: string, newStatus: string) =>
      this.writeDecisionAudit(client, {
        caseId, action: "status_change", outcome, reason, actorId,
        permissionKeyUsed: "kyc:decide", caseKind: "authority", previousStatus, newStatus, sole,
      });
    for (const caseId of activation.supersededCaseIds) await record(caseId, "representative_superseded", "active", "superseded");
    await record(activation.authorityCaseId, "representative_activated", "pending", "active");
  }

  private async writeDecisionAudit(
    client: PoolClient,
    a: {
      caseId: string;
      action: "approve" | "reject" | "request_missing_info" | "status_change";
      outcome: string | null;
      reason: string;
      actorId: string;
      permissionKeyUsed: string;
      caseKind: string;
      previousStatus: string;
      newStatus: string;
      /** Whether one person completed the approval alone (D-352). Left out where the setting does not apply. */
      sole?: boolean | null;
    },
  ) {
    await client.query(
      `INSERT INTO verification_decision_audit (
         verification_decision_audit_id, verification_case_id, action, outcome, reason,
         decided_by_actor_id, permission_key_used, case_kind, previous_status, new_status, sole_approval, decided_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW())`,
      [uuidv4(), a.caseId, a.action, a.outcome, a.reason, a.actorId, a.permissionKeyUsed,
        a.caseKind, a.previousStatus, a.newStatus, a.sole ?? null],
    );
  }

  /**
   * §10 incomplete-registration deactivation — intentionally unavailable.
   * Missing obligation/contract/finance evidence must not be treated as “no history”.
   * D-124 permission key remains OPEN; Admin scenarios are unwritten.
   */
  async deactivateIncompleteRegistration(
    _operatorId: string,
    _input: { userAccountId: string; supportTicketId: string; reason: string },
  ): Promise<never> {
    throw new ServiceUnavailableException({
      code: "DEACTIVATION_UNAVAILABLE",
      message:
        "Incomplete-registration deactivation is unavailable until obligation, contract, and financial-history eligibility checks and the D-124 authorization key can all be enforced",
    });
  }
}
