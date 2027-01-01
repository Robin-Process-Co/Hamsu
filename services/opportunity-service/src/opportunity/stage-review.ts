import { query } from "../infra/db";
import { DomainError, forbidden, notFound, unavailable } from "../infra/errors";
import { identityPort } from "../infra/identity";
import { stageReviewOpen } from "../infra/stage-review";

/**
 * Decision D-362: on the Test/Stage server the publication decision is released for synthetic data
 * only. Before a decision is recorded, identity is asked about the account that created the
 * opportunity (another account of the same party may have submitted it), at that moment: it has to
 * be a listed synthetic test account that acts for the organizer party of the opportunity. Everything else is refused, and no answer is refused too:
 * a real organizer's opportunity is never approved or rejected through this exception.
 */
export async function requireSyntheticOrganizer(opportunityId: string, command: string, caller: { operatorId: string; sessionId: string; clientId: string }): Promise<void> {
  try {
    await syntheticOrganizer(opportunityId);
  } catch (err) {
    // The command was logged as authorized before this check; the refusal is logged too. No party or account.
    console.log(JSON.stringify({
      service: process.env.SERVICE_NAME, event: "admin_command_refused", command, opportunityId,
      code: err instanceof DomainError ? err.code : "ERROR",
      operatorId: caller.operatorId, sessionId: caller.sessionId, clientId: caller.clientId,
    }));
    throw err;
  }
}

async function syntheticOrganizer(opportunityId: string): Promise<void> {
  // The command itself is refused before this point whenever the setting is off; asked again so that
  // this check can never be the only thing between a caller and a decision.
  if (!stageReviewOpen()) throw forbidden("PERMISSION_KEY_NOT_APPROVED", "No approved permission exists for this command");
  const rows = await query<{ created_by_account_id: string; organizer_party_id: string }>(
    "SELECT created_by_account_id, organizer_party_id FROM opportunity WHERE opportunity_id = $1", [opportunityId]);
  if (!rows[0]) throw notFound("Opportunity not found");
  let context: { partyId: string | null; syntheticTest?: boolean };
  try {
    context = await identityPort().participationContext(rows[0].created_by_account_id);
  } catch {
    throw unavailable("SYNTHETIC_STANDING_UNAVAILABLE", "Whether this is a test account cannot be verified now");
  }
  if (context.syntheticTest !== true || context.partyId !== rows[0].organizer_party_id.toLowerCase()) {
    throw forbidden("SYNTHETIC_ACCOUNT_REQUIRED", "Only opportunities of listed test accounts can be decided here");
  }
}
