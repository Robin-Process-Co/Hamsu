import { Injectable } from "@nestjs/common";
import { query } from "../db";
import { resolveRecordedParty } from "./identity-resolution";
import { ParticipationContextService } from "./participation-context.service";

/** Accounts that are told what concerns a trading party, version 1 (TD-034). Ids only. */
export type PartyRecipients = {
  contractVersion: 1;
  /** The id that was asked for, also when it was joined to another party since. */
  partyId: string;
  accounts: Array<{ userAccountId: string }>;
};

@Injectable()
export class PartyRecipientsService {
  constructor(private readonly contexts: ParticipationContextService) {}

  /**
   * An account is a recipient exactly when the participation context says that it acts for the
   * party now, so the two can never disagree about who represents whom. Verification is not asked:
   * a restricted party still has to be told (D-229). An unknown id answers like one without accounts.
   */
  async forParty(partyId: string): Promise<PartyRecipients> {
    const current = (await resolveRecordedParty(partyId)).partyId;
    const accounts: PartyRecipients["accounts"] = [];
    if (current) {
      const { rows } = await query<{ id: string }>(
        `SELECT user_account_id AS id FROM user_account WHERE trading_party_id = $1
         UNION
         SELECT ra.user_account_id FROM representative_authority ra
           JOIN organization o ON o.organization_id = ra.organization_id
          WHERE o.trading_party_id = $1 AND ra.status = 'active' AND ra.is_active_v1
         ORDER BY id`,
        [current],
      );
      for (const { id } of rows) {
        if ((await this.contexts.forAccount(id)).partyId === current) accounts.push({ userAccountId: id });
      }
    }
    return { contractVersion: 1, partyId, accounts };
  }
}
