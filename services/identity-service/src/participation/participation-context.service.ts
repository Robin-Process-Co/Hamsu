import { Injectable, NotFoundException } from "@nestjs/common";
import { query } from "../db";
import { feeDebtReason } from "./fee-debt";
import { restrictionReasons } from "./party-restriction";
import { testStanding } from "./synthetic-account";
import { dueLegalTexts } from "../legal/legal-text";

export type RoleDecision = { allowed: boolean; reasons: string[] };

/** Participation context, version 1 (Decision D-172). Carries no national identifier, name or contact. */
export type ParticipationContext = {
  contractVersion: 1;
  /** The signed-in user the question was asked about. */
  userAccountId: string;
  accountActive: boolean;
  partyType: "natural_person" | "legal_entity";
  /** Canonical trading party this account may act for now; null when that cannot be established. */
  partyId: string | null;
  /** Organization the account is authorized to represent; null for a person and without authority. */
  organizationId: string | null;
  representative: { required: boolean; authorized: boolean };
  verified: boolean;
  /** A listed test account on Stage (D-299, D-362); `verified` may then rest on a test verification. Never true elsewhere. */
  syntheticTest: boolean;
  organizer: RoleDecision;
  participant: RoleDecision;
};

/**
 * D-138 is not activated, and identity has no source yet for manual restrictions or the
 * organizer's Under Review state (kyc-eligibility.md §12). Both reasons apply to everyone except a
 * listed test account on Stage. Removing them is a code change that needs an owner decision.
 */
const CLOSED_FOR_EVERYONE = ["ELIGIBILITY_CHECKS_INCOMPLETE", "PARTICIPATION_NOT_ACTIVATED"];

type Resolved = Pick<ParticipationContext, "partyId" | "organizationId" | "verified"> & { authorized: boolean; reasons: string[] };

/**
 * A party that was joined to another one gives no access to that other one: moving access is a
 * separate decision (D-172), so its accounts act for nobody until then.
 */
const SUPERSEDED = (owner: "u" | "o") =>
  `EXISTS (SELECT 1 FROM trading_party_mapping x WHERE x.recorded_id = ${owner}.trading_party_id) AS superseded`;

/** What a decision about a company needs from its row `o`, whoever acts for it. */
export const COMPANY_STANDING = `o.organization_id, o.trading_party_id, ${SUPERSEDED("o")},
              (SELECT c.status FROM verification_case c
               WHERE c.party_type = 'legal_entity' AND c.party_id = o.organization_id AND c.case_kind = 'company_kyb'
               ORDER BY c.created_at DESC LIMIT 1) AS company_status,
              (SELECT c.status FROM verification_case c
               WHERE c.party_type = 'legal_entity' AND c.party_id = o.organization_id AND c.case_kind = 'ceo_kyc'
               ORDER BY c.created_at DESC LIMIT 1) AS ceo_status`;
export type CompanyStanding = {
  organization_id: string; trading_party_id: string | null; superseded: boolean; company_status: string | null; ceo_status: string | null;
};

@Injectable()
export class ParticipationContextService {
  /** `on` lets a caller read inside its own transaction. */
  async forAccount(userAccountId: string, on: typeof query = query): Promise<ParticipationContext> {
    const { rows } = await on<{ account_category: string; status: string; registration_lifecycle: string }>(
      `SELECT account_category, status, registration_lifecycle FROM user_account WHERE user_account_id = $1`,
      [userAccountId],
    );
    const account = rows[0];
    if (!account) throw new NotFoundException({ code: "ACCOUNT_NOT_FOUND", message: "Account not found" });

    const accountActive = account.status === "active" && ["active", "active_restricted"].includes(account.registration_lifecycle);
    const legal = account.account_category === "legal_entity_operator";
    const test = await testStanding(userAccountId, on);
    const resolved = !accountActive
      ? nothing("ACCOUNT_NOT_ACTIVE")
      : legal
        ? await this.company(userAccountId, on)
        : await this.person(userAccountId, on, test.verified);
    // D-289: an overdue fee debt closes both roles until every overdue one is closed.
    const debt = resolved.partyId ? await feeDebtReason(resolved.partyId, on) : null;
    // D-221, D-222: no new activity after a passport expired or the verification was revoked.
    const restricted = resolved.partyId ? await restrictionReasons(resolved.partyId, on) : [];
    // D-347: a text in force that this account has not accepted. Nothing is asked while nothing is published.
    const unread = (await dueLegalTexts(userAccountId, on)).length > 0 ? ["LEGAL_TEXT_NOT_ACCEPTED"] : [];
    const reasons = [...resolved.reasons, ...restricted, ...(debt ? [debt] : []), ...unread, ...(test.listed ? [] : CLOSED_FOR_EVERYONE)];
    const decision = (): RoleDecision => ({ allowed: reasons.length === 0, reasons: [...reasons] });
    return {
      contractVersion: 1,
      userAccountId,
      accountActive,
      partyType: legal ? "legal_entity" : "natural_person",
      partyId: resolved.partyId,
      organizationId: resolved.organizationId,
      representative: { required: legal, authorized: legal && resolved.authorized },
      verified: resolved.verified,
      syntheticTest: test.listed,
      organizer: decision(),
      participant: decision(),
    };
  }

  /** The same rule for every nationality; only the case that proves the identity differs. */
  private async person(userAccountId: string, on: typeof query, testVerified: boolean): Promise<Resolved> {
    const { rows } = await on<{ trading_party_id: string | null; superseded: boolean; case_status: string | null }>(
      `SELECT u.trading_party_id, ${SUPERSEDED("u")},
              (SELECT c.status FROM verification_case c
               WHERE c.user_account_id = $1 AND c.case_kind = CASE u.account_category
                 WHEN 'iranian_individual' THEN 'iranian_individual_kyc' ELSE 'non_iranian_identity' END
               ORDER BY c.created_at DESC LIMIT 1) AS case_status
       FROM user_account u WHERE u.user_account_id = $1`,
      [userAccountId],
    );
    return resolvedParty(rows[0]?.trading_party_id ?? null, null, testVerified || rows[0]?.case_status === "approved", rows[0]?.superseded ?? false);
  }

  /**
   * A company acts only through an active member with active, established authority (D-114).
   * Registering a company, or knowing its national ID, gives neither; without them the answer
   * names no organization and no trading party.
   */
  private async company(userAccountId: string, on: typeof query): Promise<Resolved> {
    const { rows } = await on<CompanyStanding>(
      `SELECT ${COMPANY_STANDING}
       FROM representative_authority ra
       JOIN organization_membership m
         ON m.organization_id = ra.organization_id AND m.user_account_id = ra.user_account_id AND m.status = 'active'
       JOIN organization o ON o.organization_id = ra.organization_id
       WHERE ra.user_account_id = $1 AND ra.status = 'active' AND ra.is_active_v1
         AND ra.signing_authority_status = 'established'`,
      [userAccountId],
    );
    if (rows.length === 0) return nothing("REPRESENTATIVE_NOT_AUTHORIZED");
    // Choosing between companies needs a rule nobody approved.
    if (rows.length > 1) return nothing("REPRESENTED_PARTY_AMBIGUOUS");
    return verifiedParty(rows[0]);
  }
}

function nothing(reason: string): Resolved {
  return { partyId: null, organizationId: null, verified: false, authorized: false, reasons: [reason] };
}

/** The company itself: its party and its two cases. Who may act for it was asked before, or does not matter. */
export function verifiedParty(org: CompanyStanding): Resolved {
  return resolvedParty(
    org.trading_party_id, org.organization_id, org.company_status === "approved" && org.ceo_status === "approved", org.superseded,
  );
}

function resolvedParty(partyId: string | null, organizationId: string | null, casesApproved: boolean, superseded: boolean): Resolved {
  if (superseded) return nothing("TRADING_PARTY_SUPERSEDED");
  const reasons: string[] = [];
  if (!casesApproved) reasons.push("IDENTITY_NOT_VERIFIED");
  if (!partyId) reasons.push("TRADING_PARTY_NOT_ESTABLISHED");
  return { partyId, organizationId, verified: reasons.length === 0, authorized: true, reasons };
}
