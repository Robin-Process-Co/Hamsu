import { requireSynchronizedConfig } from "../infra/config-sync";
import { currentFeeConditions, feeConditionColumns } from "./fee-conditions";
import { unapprovedDocumentCount } from "../documents/documents";
import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { CONFIG_KEYS, requireConfig, requireNumber } from "../infra/config";
import { query, withTransaction } from "../infra/db";
import { conflict, forbidden, notFound, unavailable } from "../infra/errors";
import { enqueueEvent } from "../infra/outbox";
import { knownRuleVersion } from "@hamsu/shared";
import { quantityStepProblems } from "./drafts";
import { OUTSIDE_OPERATING_HOURS, operatingHoursProblem } from "./operating-hours";
import type { OpportunityRow } from "./model";
import { announcePublished, dbNow, loadOpportunity, transition, type TransitionActor } from "./store";

async function pending(db: PoolClient, id: string): Promise<OpportunityRow> {
  const row = await loadOpportunity(db, id, true);
  if (!row) throw notFound("Opportunity not found");
  if (row.state !== "Pending approval") throw conflict("NOT_PENDING_APPROVAL", "The opportunity is not awaiting approval");
  return row;
}

function refuseSelfApproval(row: OpportunityRow, operatorId: string): void {
  // Decision D-018: never the organizer's own account, whatever roles it holds.
  const operator = operatorId.toLowerCase();
  if (operator === row.created_by_account_id.toLowerCase() || operator === row.organizer_party_id.toLowerCase()) {
    throw forbidden("SELF_APPROVAL_FORBIDDEN", "An organizer cannot decide on its own opportunity");
  }
}

/**
 * Takes one unit of the organizer's daily publication quota (Decisions D-020 / D-051).
 *
 * The counter row for the organizer and platform day is locked for the rest of the
 * approving transaction, so concurrent approvals for one organizer run one after another
 * and the limit cannot be exceeded.
 */
async function consumeDailyQuota(db: PoolClient, organizerPartyId: string): Promise<void> {
  const limit = await requireNumber(CONFIG_KEYS.dailyPublicationLimit, db, 0);
  const zone = await requireConfig<unknown>(CONFIG_KEYS.platformTimezone, db);
  if (typeof zone.value !== "string" || !zone.value) {
    throw unavailable("CONFIGURATION_INVALID", "The platform time zone is not valid");
  }
  const day = await query<{ day: string }>(
    "SELECT (clock_timestamp() AT TIME ZONE $1)::date::text AS day",
    [zone.value],
    db,
  );
  await query(
    `INSERT INTO organizer_publication_day (organizer_party_id, platform_day, published_count)
     VALUES ($1, $2::date, 0) ON CONFLICT DO NOTHING`,
    [organizerPartyId, day[0].day],
    db,
  );
  const counter = await query<{ published_count: number }>(
    `SELECT published_count FROM organizer_publication_day
      WHERE organizer_party_id = $1 AND platform_day = $2::date FOR UPDATE`,
    [organizerPartyId, day[0].day],
    db,
  );
  if (counter[0].published_count >= limit.value) {
    throw conflict("DAILY_PUBLICATION_LIMIT_REACHED", "The organizer reached today's publication limit", {
      limit: limit.value,
      platformDay: day[0].day,
    });
  }
  await query(
    `UPDATE organizer_publication_day SET published_count = published_count + 1
      WHERE organizer_party_id = $1 AND platform_day = $2::date`,
    [organizerPartyId, day[0].day],
    db,
  );
}

/**
 * Records one approval. When the configured number of distinct approvers is reached the
 * opportunity moves to `Published`, provided the start-time and quota guards still hold.
 */
export async function approveOpportunity(id: string, operatorId: string, correlationId: string | null) {
  return withTransaction(async (db) => {
    const row = await pending(db, id);
    refuseSelfApproval(row, operatorId);
    const required = await requireNumber(CONFIG_KEYS.requiredApproverCount, db, 1);
    const lead = await requireNumber(CONFIG_KEYS.minStartLeadHours, db, 0);

    // Decision D-022: blocked when the start is past or inside the lead window from submission.
    const now = await dbNow(db);
    const start = row.start_time!.getTime();
    if (start <= now.getTime() || start < row.submitted_at!.getTime() + Math.round(lead.value * 3_600_000)) {
      throw conflict("START_TIME_NO_LONGER_VALID", "The start time must be corrected by the organizer before approval");
    }

    // Decision D-148: every attached document is reviewed by a person before publication.
    if ((await unapprovedDocumentCount(db, id)) > 0) {
      throw conflict("DOCUMENTS_NOT_REVIEWED", "Every attached document must be approved before the opportunity is approved");
    }

    const inserted = await query(
      `INSERT INTO opportunity_approval
         (opportunity_approval_id, opportunity_id, approver_actor_id, decision, justification, submitted_at, decided_at)
       VALUES ($1, $2, $3, 'approved', NULL, $4, clock_timestamp())
       ON CONFLICT (opportunity_id, submitted_at, approver_actor_id) DO NOTHING
       RETURNING opportunity_approval_id`,
      [randomUUID(), id, operatorId, row.submitted_at],
      db,
    );
    if (inserted.length === 0) throw conflict("ALREADY_DECIDED", "This approver already decided in this round");

    const count = await query<{ n: string }>(
      `SELECT count(DISTINCT approver_actor_id)::text AS n FROM opportunity_approval
        WHERE opportunity_id = $1 AND submitted_at = $2 AND decision = 'approved'`,
      [id, row.submitted_at],
      db,
    );
    const approvals = Number(count[0].n);
    const actor: TransitionActor = { type: "admin", id: operatorId, correlationId };
    await enqueueEvent(db, {
      eventType: "opportunity.approved",
      aggregateId: id,
      actorId: `admin:${operatorId}`,
      correlationId,
      payload: { opportunity_id: id, approvals, required_approvals: required.value },
    });
    if (approvals < required.value) {
      return { state: row.state, approvals, requiredApprovals: required.value };
    }

    // Decision D-157: no new publication on configuration that was not confirmed recently.
    await requireSynchronizedConfig(db);
    await consumeDailyQuota(db, row.organizer_party_id);
    // Decision D-155: the announced fee conditions are bound here and never change afterwards.
    const fees = await currentFeeConditions(db, now);
    const rules = await requireConfig<unknown>(CONFIG_KEYS.ruleVersion, db);
    if (!knownRuleVersion(rules.value)) {
      throw unavailable("CONFIGURATION_INVALID", "The competition rule version is not valid");
    }
    // D-235, D-245: quantities are checked again where the rule version is bound. A draft submitted
    // before these rules, or under another rule version, is not published against them.
    const quantityProblems = quantityStepProblems(row, rules.value);
    if (quantityProblems.length > 0) {
      // The code names the rule, so the approver's screen can say which one failed without reading details.
      const offStep = quantityProblems.some((p) => p.code === "NOT_A_MULTIPLE_OF_QUANTITY_STEP");
      throw conflict(
        offStep ? "QUANTITIES_NOT_MULTIPLES_OF_STEP" : "MINIMUM_PER_WINNER_NOT_MINIMUM_OFFER",
        offStep ? "A quantity is not an exact multiple of the quantity step" : "The minimum per winner must equal the minimum offer quantity",
        { problems: quantityProblems },
      );
    }
    // D-236 item 31: the hours published now also apply to an opportunity that was submitted under
    // earlier ones. An approval of a schedule outside them needs the explicit exception (items 19 to
    // 21), which does not exist yet, so it is refused.
    const outside = await operatingHoursProblem(db, row.start_time!, row.end_time!);
    if (outside) {
      const { code: reason, ...details } = outside;
      throw conflict(OUTSIDE_OPERATING_HOURS, "The schedule is outside the competition operating hours", { reason, ...details });
    }
    const published = await transition(db, row, "Published", actor, null, {
      published_at: now.toISOString(),
      rule_version: rules.value,
      ...feeConditionColumns(fees),
    });
    await announcePublished(db, published, actor);
    return { state: published.state, approvals, requiredApprovals: required.value };
  });
}

/** `Pending approval` → `Draft` with a recorded reason, always shown to the organizer (D-019). */
export async function rejectOpportunity(id: string, operatorId: string, reason: string, correlationId: string | null) {
  return withTransaction(async (db) => {
    const row = await pending(db, id);
    refuseSelfApproval(row, operatorId);
    await query(
      `INSERT INTO opportunity_approval
         (opportunity_approval_id, opportunity_id, approver_actor_id, decision, justification, submitted_at, decided_at)
       VALUES ($1, $2, $3, 'rejected', $4, $5, clock_timestamp())
       ON CONFLICT (opportunity_id, submitted_at, approver_actor_id) DO NOTHING`,
      [randomUUID(), id, operatorId, reason, row.submitted_at],
      db,
    );
    // The binding belongs to the rejected round; the next submission binds the catalog again (D-146).
    const next = await transition(
      db, row, "Draft", { type: "admin", id: operatorId, correlationId }, reason,
      { template_version_id: null, specification_snapshot: null },
    );
    await enqueueEvent(db, {
      eventType: "opportunity.rejected",
      aggregateId: id,
      actorId: `admin:${operatorId}`,
      correlationId,
      payload: { opportunity_id: id, organizer_party_id: row.organizer_party_id, reason },
    });
    return { state: next.state };
  });
}
