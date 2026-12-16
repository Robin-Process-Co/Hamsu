import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query } from "./db";
import type { AdminActor } from "./admin-auth";
import { assertCanDecideKyc } from "./admin-auth";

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
         AND status NOT IN ('approved', 'rejected')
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
    assertCanDecideKyc(actor);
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
    if (!c || c.case_kind !== "non_iranian_identity") {
      throw new NotFoundException({ code: "NOT_FOUND", message: "Case not found" });
    }
    if (c.status === "approved" || c.status === "rejected") {
      throw new BadRequestException({ code: "VALIDATION", message: "Case already decided" });
    }

    const now = new Date().toISOString();
    await query(
      `UPDATE verification_case
       SET status = $1, decided_by_actor_id = $2, decision_reason = $3, updated_at = $4
       WHERE verification_case_id = $5`,
      [input.outcome, actor.actorId, input.reason.trim(), now, input.verificationCaseId],
    );
    // Keep granular support_identity_review distinguishable from mobile review.
    await query(
      `INSERT INTO verification_check (
         verification_check_id, verification_case_id, check_purpose, provider_operation,
         result, provider_payload_ref, recorded_at
       ) VALUES ($1,$2,'support_identity_review',NULL,$3,NULL,NOW())`,
      [uuidv4(), input.verificationCaseId, input.outcome],
    );
    return { decided: true as const, outcome: input.outcome };
  }

  /**
   * Final decide for a verification case (Visual KYC human review D-119, mobile review, etc.).
   * Admin UI changes are intentionally out of scope for this method's callers.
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
    assertCanDecideKyc(actor);
    if (!input.reason.trim()) {
      throw new BadRequestException({ code: "VALIDATION", message: "Reason required" });
    }
    const { rows } = await query<{
      verification_case_id: string;
      case_kind: string;
      status: string;
    }>(
      `SELECT verification_case_id, case_kind, status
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
                : "company_info");
    await query(
      `INSERT INTO verification_check (
         verification_check_id, verification_case_id, check_purpose, provider_operation,
         result, provider_payload_ref, recorded_at
       ) VALUES ($1,$2,$3,NULL,$4,NULL,NOW())`,
      [uuidv4(), input.verificationCaseId, purpose, input.outcome],
    );
    return { decided: true as const, outcome: input.outcome, checkPurpose: purpose };
  }

  /**
   * §10 incomplete-registration deactivation — intentionally unavailable.
   * Missing obligation/contract/finance evidence must not be treated as “no history”.
   * D-124 permission key remains OPEN; Admin scenarios are unwritten.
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
