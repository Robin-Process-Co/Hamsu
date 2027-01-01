import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "crypto";
import { type query, withTransaction } from "../db";
import { resolveRecordedParty } from "./identity-resolution";
import { isTestAccount } from "./synthetic-account";

/** Who a party is and how to reach it, for the other side of an established transaction (D-324). Nothing else is given. */
export type PartyDisclosure = {
  party_id: string;
  party_kind: "person" | "company";
  /** Of a person. */
  name: string | null;
  company_name: string | null;
  /** The representative at the time of this read; `null` when the company has none now. */
  representative_name: string | null;
  /** E.164. `null`: no verified number, which is an answer and not a failure. */
  contact_mobile: string | null;
  /** The account behind the answer is or was a test account (D-362); the other side has to see that. */
  synthetic_test: boolean;
};

/** Why the party is read. The caller decided before that it may be. */
export type DisclosureReason = { caller: string; askingPartyId: string; opportunityId: string; allocationId: string };

type Holder = { name: string | null; company_name: string | null; account_id: string | null; mobile: string | null };

const VERIFIED_MOBILE = `(SELECT m.e164_number FROM mobile_contact m
   WHERE m.user_account_id = u.user_account_id AND m.is_primary AND m.access_verified_at IS NOT NULL
   ORDER BY m.recorded_at DESC LIMIT 1) AS mobile`;

/** The printed name of a passport counts while the case of that person is approved. */
const PERSON = `
  SELECT COALESCE(
           (SELECT d.legal_name FROM passport_document d
            WHERE d.user_account_id = u.user_account_id AND d.is_current AND d.superseded_at IS NULL
              AND 'approved' = (SELECT c.status FROM verification_case c
                WHERE c.user_account_id = u.user_account_id AND c.case_kind = 'non_iranian_identity'
                ORDER BY c.created_at DESC LIMIT 1)
            LIMIT 1),
           NULLIF(btrim(concat_ws(' ', u.first_name, u.last_name)), '')) AS name,
         NULL AS company_name, u.user_account_id AS account_id, ${VERIFIED_MOBILE}
  FROM user_account u WHERE u.trading_party_id = $1 AND u.status = 'active'`;

/** The same condition as in the participation context: an active, established authority with an active membership. */
const COMPANY = `
  SELECT o.legal_name AS company_name, r.name, r.account_id, r.mobile
  FROM organization o
  LEFT JOIN LATERAL (
    SELECT op.ceo_full_name AS name, u.user_account_id AS account_id, ${VERIFIED_MOBILE}
    FROM representative_authority ra
    JOIN organization_membership ms
      ON ms.organization_id = ra.organization_id AND ms.user_account_id = ra.user_account_id AND ms.status = 'active'
    JOIN user_account u ON u.user_account_id = ra.user_account_id AND u.status = 'active'
    JOIN organization_operator op ON op.user_account_id = ra.user_account_id AND op.organization_id = ra.organization_id
    WHERE ra.organization_id = o.organization_id AND ra.status = 'active' AND ra.is_active_v1
      AND ra.signing_authority_status = 'established'
  ) r ON TRUE
  WHERE o.trading_party_id = $1`;

@Injectable()
export class PartyDisclosureService {
  /** The answer is given only when its record is written. */
  async read(partyId: string, reason: DisclosureReason): Promise<PartyDisclosure> {
    const current = (await resolveRecordedParty(partyId)).partyId;
    if (!current) throw new NotFoundException({ code: "PARTY_NOT_FOUND", message: "Party not found" });
    if ((await resolveRecordedParty(reason.askingPartyId)).partyId === current) {
      throw new BadRequestException({ code: "SAME_PARTY", message: "A party is not its own counterparty" });
    }
    return withTransaction(async (client) => {
      const { rows: [party] } = await client.query<{ party_type: string }>(
        `SELECT party_type FROM trading_party WHERE trading_party_id = $1`, [current]);
      const company = party.party_type === "legal_entity";
      const { rows } = await client.query<Holder>(company ? COMPANY : PERSON, [current]);
      const holder = rows[0];
      if (rows.length !== 1 || !(company ? holder.company_name : holder.name)) {
        throw new ConflictException({ code: "PARTY_HOLDER_UNCLEAR", message: "Not exactly one named holder of this party" });
      }
      await client.query(
        `INSERT INTO party_disclosure_access (access_id, trading_party_id, asking_party_id, opportunity_id, allocation_id,
           caller, contact_account_id, mobile_given) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [randomUUID(), current, reason.askingPartyId, reason.opportunityId, reason.allocationId, reason.caller,
          holder.account_id, holder.mobile !== null],
      );
      return {
        party_id: partyId.toLowerCase(),
        party_kind: company ? "company" : "person",
        name: company ? null : holder.name,
        company_name: holder.company_name,
        representative_name: company ? holder.name : null,
        contact_mobile: holder.mobile,
        synthetic_test: holder.account_id !== null && await isTestAccount(holder.account_id, client.query.bind(client) as typeof query),
      };
    });
  }
}
