import { Injectable, NotFoundException } from "@nestjs/common";
import { query } from "../db";
import { COMPANY_STANDING, ParticipationContextService, verifiedParty, type CompanyStanding } from "./participation-context.service";
import { restrictionReasons } from "./party-restriction";

/** Whether a transaction of this party may be established now, version 1 (D-291). No account, name or number. */
export type PartyStanding = {
  contractVersion: 1;
  partyId: string;
  /** `clear`: the party is verified and nothing holds it. Everything else is `held`. */
  standing: "clear" | "held";
  reasons: string[];
};

@Injectable()
export class PartyStandingService {
  constructor(private readonly contexts: ParticipationContextService) {}

  /**
   * About the party, not about who acts for it: a confirmation stands when the representative of a company is
   * replaced later (D-291), so authority and membership are not asked. A person is the own account.
   * A fee debt closes new participation (D-289) and is no reason here.
   */
  async forParty(partyId: string): Promise<PartyStanding> {
    const { rows } = await query<{ party_type: string; superseded: boolean }>(
      `SELECT party_type, EXISTS (SELECT 1 FROM trading_party_mapping x WHERE x.recorded_id = p.trading_party_id) AS superseded
       FROM trading_party p WHERE trading_party_id = $1`,
      [partyId],
    );
    if (!rows[0]) throw new NotFoundException({ code: "PARTY_NOT_FOUND", message: "Party not found" });
    const reasons = rows[0].superseded
      ? ["TRADING_PARTY_SUPERSEDED"]
      : [...(rows[0].party_type === "legal_entity" ? await this.company(partyId) : await this.person(partyId)), ...(await restrictionReasons(partyId))];
    return { contractVersion: 1, partyId: partyId.toLowerCase(), standing: reasons.length === 0 ? "clear" : "held", reasons };
  }

  private async company(partyId: string): Promise<string[]> {
    const { rows } = await query<CompanyStanding>(`SELECT ${COMPANY_STANDING} FROM organization o WHERE o.trading_party_id = $1`, [partyId]);
    return rows.length === 1 ? verifiedParty(rows[0]).reasons : ["PARTY_HOLDER_UNCLEAR"];
  }

  private async person(partyId: string): Promise<string[]> {
    const { rows } = await query<{ id: string }>(`SELECT user_account_id AS id FROM user_account WHERE trading_party_id = $1`, [partyId]);
    if (rows.length !== 1) return ["PARTY_HOLDER_UNCLEAR"];
    const context = await this.contexts.forAccount(rows[0].id);
    // The first reason is the account's own; the ones that close participation for everyone follow it.
    return context.verified && context.partyId === partyId.toLowerCase() ? [] : [context.organizer.reasons[0]];
  }
}
