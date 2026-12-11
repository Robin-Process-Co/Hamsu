import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "./db";
import { SessionService } from "./session.service";
import type { AdminActor } from "./admin-auth";
import { assertCanDeactivateIncomplete, assertCanDecideKyc } from "./admin-auth";

/**
 * Main-plane support command operations (§10 / §12).
 * Email-replace Permission Catalog key remains OPEN (D-124) — not implemented here.
 */
@Injectable()
export class SupportService {
  constructor(private readonly sessions: SessionService) {}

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
    return { decided: true as const, outcome: input.outcome };
  }

  /**
   * §10 incomplete-registration deactivation.
   * Obligation/contract/finance flags are checked via eligibility snapshot columns
   * (no obligations tables yet → treat missing tables as "no history" only when
   * identity remains incomplete and lifecycle is active_restricted / pending_*).
   */
  async deactivateIncompleteRegistration(
    actor: AdminActor,
    input: { userAccountId: string; supportTicketId: string; reason: string },
  ) {
    assertCanDeactivateIncomplete(actor);
    if (!input.reason.trim()) {
      throw new BadRequestException({ code: "VALIDATION", message: "Reason required" });
    }

    const ticket = await query<{
      support_ticket_id: string;
      ticket_type: string;
      status: string;
    }>(
      `SELECT support_ticket_id, ticket_type, status FROM support_ticket WHERE support_ticket_id = $1`,
      [input.supportTicketId],
    );
    const t = ticket.rows[0];
    if (!t || t.ticket_type !== "incomplete_registration_deactivation") {
      throw new BadRequestException({
        code: "VALIDATION",
        message: "Ticket must be incomplete_registration_deactivation",
      });
    }
    if (t.status === "resolved") {
      throw new BadRequestException({ code: "VALIDATION", message: "Ticket already resolved" });
    }

    const { rows } = await query<{
      user_account_id: string;
      registration_lifecycle: string;
      email_verified_at: Date | null;
      password_set_at: Date | null;
      account_category: string;
    }>(
      `SELECT user_account_id, registration_lifecycle, email_verified_at, password_set_at, account_category
       FROM user_account WHERE user_account_id = $1`,
      [input.userAccountId],
    );
    const account = rows[0];
    if (!account) {
      throw new NotFoundException({ code: "NOT_FOUND", message: "Account not found" });
    }
    if (account.registration_lifecycle === "deactivated_incomplete") {
      throw new BadRequestException({ code: "VALIDATION", message: "Already deactivated" });
    }
    if (account.registration_lifecycle === "active") {
      throw new BadRequestException({
        code: "VALIDATION",
        message: "Completed identity verification blocks §10 deactivation",
      });
    }

    // No obligation/contract/finance tables in identity DB yet — snapshot records the check basis.
    const eligibilitySnapshot = {
      identityIncomplete: account.registration_lifecycle !== "active",
      registrationLifecycle: account.registration_lifecycle,
      noObligationTablePresent: true,
      noContractTablePresent: true,
      noFinancialHistoryTablePresent: true,
      note: "Cross-service obligation/contract/finance checks remain required when those stores exist",
    };

    const conflictCheck = {
      emailRemainsBoundUntilDeactivated: true,
      otherActiveAccountsNotModified: true,
    };

    const deactivationId = uuidv4();
    const decisionId = uuidv4();
    const now = new Date().toISOString();

    await withTransaction(async (client) => {
      await client.query(
        `UPDATE user_account
         SET registration_lifecycle = 'deactivated_incomplete',
             status = 'disabled',
             deactivated_at = $1,
             deactivation_reason = $2,
             updated_at = $1
         WHERE user_account_id = $3`,
        [now, input.reason.trim(), input.userAccountId],
      );
      await client.query(
        `UPDATE auth_challenge SET status = 'superseded'
         WHERE user_account_id = $1 AND status = 'open'`,
        [input.userAccountId],
      );
      await client.query(
        `INSERT INTO incomplete_registration_deactivation (
           deactivation_id, user_account_id, support_ticket_id, eligibility_snapshot,
           identifier_conflict_check, decided_by_actor_id, decided_at
         ) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7)`,
        [
          deactivationId,
          input.userAccountId,
          input.supportTicketId,
          JSON.stringify(eligibilitySnapshot),
          JSON.stringify(conflictCheck),
          actor.actorId,
          now,
        ],
      );
      await client.query(
        `INSERT INTO support_decision (
           support_decision_id, support_ticket_id, decision_type, outcome,
           decided_by_actor_id, permission_key_used, reason, decided_at
         ) VALUES ($1,$2,'incomplete_registration_deactivation','approved',$3,$4,$5,$6)`,
        [
          decisionId,
          input.supportTicketId,
          actor.actorId,
          "super_admin_interim_until_D-124_key",
          input.reason.trim(),
          now,
        ],
      );
      await client.query(
        `UPDATE support_ticket SET status = 'resolved', updated_at = $1 WHERE support_ticket_id = $2`,
        [now, input.supportTicketId],
      );
    });

    await this.sessions.revokeAllForUser(input.userAccountId);
    return { deactivated: true as const, deactivationId };
  }
}
