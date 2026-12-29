import { ForbiddenException } from "@nestjs/common";
import type { PoolClient } from "pg";
import type { query } from "../db";
import type { ParticipationContextService } from "./participation-context.service";

/** Who confirms something with a code, for which party, and with which number. */
export type PartySigner = { partyId: string; authorityId: string | null; mobileE164: string };

/**
 * The verified party this account acts for now, and its verified mobile number. That participation is
 * closed for everyone (D-138) is not asked: confirming is not taking part.
 */
export async function partySigner(contexts: ParticipationContextService, on: typeof query, userAccountId: string): Promise<PartySigner> {
  const context = await contexts.forAccount(userAccountId, on);
  if (!context.verified || !context.partyId) {
    // The first reason is the account's own; the ones that close participation for everyone follow it.
    throw new ForbiddenException({ code: context.organizer.reasons[0], message: "Only a verified party can confirm this" });
  }
  const mobile = await on<{ e164_number: string }>(
    `SELECT e164_number FROM mobile_contact
     WHERE user_account_id = $1 AND is_primary AND access_verified_at IS NOT NULL ORDER BY recorded_at DESC LIMIT 1`,
    [userAccountId],
  );
  if (!mobile.rows[0]) {
    throw new ForbiddenException({ code: "MOBILE_NOT_VERIFIED", message: "The mobile number of this account is not verified" });
  }
  const authority = context.organizationId === null ? null : await on<{ id: string }>(
    `SELECT representative_authority_id AS id FROM representative_authority
     WHERE organization_id = $1 AND user_account_id = $2 AND is_active_v1`,
    [context.organizationId, userAccountId],
  );
  return { partyId: context.partyId, authorityId: authority?.rows[0]?.id ?? null, mobileE164: mobile.rows[0].e164_number };
}

/** Keeps the account, its authority, membership and number as they are until the evidence is written. */
export async function holdSigner(client: PoolClient, userAccountId: string): Promise<void> {
  for (const table of ["user_account", "organization_membership", "representative_authority", "mobile_contact"]) {
    await client.query(`SELECT 1 FROM ${table} WHERE user_account_id = $1 FOR SHARE`, [userAccountId]);
  }
}
