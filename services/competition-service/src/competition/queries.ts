import { CONFIG_KEYS, readConfig } from "../infra/config";
import { mustNumeric } from "../domain/decimal";
import { getPool, query } from "../infra/db";
import { badRequest, notFound } from "../infra/errors";
import { complianceSatisfied, dbClock, loadCompetition, type Competition } from "./store";

const dec = (value: string | null) => (value === null ? null : mustNumeric(value).toDecimal());
const iso = (value: Date | null) => (value ? value.toISOString() : null);

export function parseLimit(value: unknown, max = 100): number {
  if (value === undefined || value === null || value === "") return 20;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) throw badRequest("VALIDATION_FAILED", `limit must be 1..${max}`);
  return n;
}

/** Opaque keyset cursor: `<ISO timestamp>|<uuid>`, base64url. */
export function decodeCursor(value: unknown): { at: string; id: string } | null {
  if (value === undefined || value === null || value === "") return null;
  try {
    const [at, id] = Buffer.from(String(value), "base64url").toString("utf8").split("|");
    if (!at || !id || Number.isNaN(Date.parse(at)) || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error("bad");
    return { at, id };
  } catch {
    throw badRequest("VALIDATION_FAILED", "cursor is not valid");
  }
}

export function encodeCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`, "utf8").toString("base64url");
}

function publicParameters(c: Competition) {
  return {
    opportunityId: c.opportunityId,
    title: c.title,
    priceUnit: c.priceUnit,
    quantityUnit: c.quantityUnit,
    mode: c.params.mode,
    divisible: c.params.divisible,
    transactionCurrency: c.transactionCurrency,
    basePrice: c.params.basePrice.toDecimal(),
    priceStep: c.params.priceStep.toDecimal(),
    maxPriceStep: c.params.maxPriceStep?.toDecimal() ?? null,
    quantityCap: c.params.qcap.toDecimal(),
    minimumQuantity: c.params.qmin.toDecimal(),
    quantityStep: c.params.quantityStep.toDecimal(),
    priceWeight: c.scoring.priceWeight.toDecimal(),
    quantityWeight: c.scoring.quantityWeight.toDecimal(),
    minAllocationQuantity: c.conditions.minAllocationQuantity?.toDecimal() ?? null,
    minTotalAllocation: c.conditions.minTotalAllocation?.toDecimal() ?? null,
    maxWinnerCount: c.conditions.maxWinnerCount,
    fullCompletionRequired: c.conditions.fullCompletionRequired,
    startTime: c.startTime.toISOString(),
    endTime: c.endTime.toISOString(),
    withdrawalDeadline: c.withdrawalDeadlineMs === null ? null : new Date(Number(c.withdrawalDeadlineMs)).toISOString(),
    ruleVersion: c.ruleVersion,
  };
}

/**
 * Competition state for an authorized viewer. `serverTime` is the only clock the client may
 * use for the countdown (competition-rules.md §4.5). No party identifier is returned.
 */
export async function getCompetitionState(opportunityId: string, viewerPartyId: string | null, participantAllowed: boolean) {
  const competition = await loadCompetition(getPool(), opportunityId);
  if (!competition) throw notFound("Competition not found");
  const clock = await dbClock(getPool());
  const counts = await query<{ n: string }>(
    "SELECT count(*)::text AS n FROM offer WHERE opportunity_id = $1 AND status = 'active' AND current_offer_version_id IS NOT NULL",
    [opportunityId],
  );
  const status =
    competition.phase === "cancelled" ? "cancelled"
    : competition.phase === "closed" ? (competition.outcome ?? "allocating")
    : clock.ms < competition.startMs ? "scheduled"
    : clock.ms < competition.endMs ? "open"
    : "ended";
  return {
    ...publicParameters(competition),
    status,
    outcomeReason: competition.outcomeReason,
    activeOfferCount: Number(counts[0].n),
    viewerIsOrganizer: competition.organizerPartyId === viewerPartyId,
    // Feedback only: every offer command checks the identity decision again (state-machines.md §12.1).
    viewerCanParticipate: participantAllowed && competition.organizerPartyId !== viewerPartyId,
    complianceRequired: competition.participantComplianceRequired,
    viewerComplianceComplete: await complianceSatisfied(getPool(), competition, viewerPartyId),
    serverTime: clock.iso,
    // Decision D-158: published limits for the automatic-bid form. The command checks them again.
    automaticBidPolicy: {
      defaultIntervalSeconds: await publishedSeconds(CONFIG_KEYS.autobidDefaultIntervalSeconds),
      minIntervalSeconds: await publishedSeconds(CONFIG_KEYS.autobidMinIntervalSeconds),
    },
  };
}

async function publishedSeconds(key: string): Promise<number | null> {
  const n = Number((await readConfig<unknown>(key))?.value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Anonymous ranking snapshot (§8, Decision D-113): alias, price, quantity, scores and rank.
 * The only identity-related field is `mine`, computed for the caller alone.
 */
export async function getRanking(opportunityId: string, viewerPartyId: string | null) {
  const version = await query<{ lock_version: string }>(
    "SELECT lock_version::text FROM competition_lock WHERE opportunity_id = $1",
    [opportunityId],
  );
  if (!version[0]) throw notFound("Competition not found");
  const rows = await query<{
    rank_position: number;
    anonymous_alias: string;
    participant_party_id: string;
    score_total: string;
    score_price: string;
    score_quantity: string;
    unit_price: string;
    quantity: string;
    submission_time: Date;
  }>(
    `SELECT r.rank_position, r.anonymous_alias, r.participant_party_id, r.score_total::text, r.score_price::text,
            r.score_quantity::text, v.unit_price::text, v.quantity::text, v.submission_time
       FROM ranking_entry r JOIN offer_version v ON v.offer_version_id = r.offer_version_id
      WHERE r.opportunity_id = $1 ORDER BY r.rank_position`,
    [opportunityId],
  );
  const clock = await dbClock(getPool());
  return {
    opportunityId,
    version: version[0].lock_version,
    serverTime: clock.iso,
    entries: rows.map((r) => ({
      rank: r.rank_position,
      alias: r.anonymous_alias,
      unitPrice: dec(r.unit_price),
      quantity: dec(r.quantity),
      score: dec(r.score_total),
      priceScore: dec(r.score_price),
      quantityScore: dec(r.score_quantity),
      submissionTime: r.submission_time.toISOString(),
      mine: r.participant_party_id === viewerPartyId,
    })),
  };
}

/** The caller's own offer on one opportunity, with its full version and rejection history (§17). */
export async function getMyOffer(partyId: string | null, opportunityId: string) {
  const heads = await query<{
    offer_id: string;
    status: string;
    current_offer_version_id: string | null;
    exit_reason: string | null;
    exited_at: Date | null;
    anonymous_alias: string | null;
    rank_position: number | null;
  }>(
    `SELECT o.offer_id, o.status, o.current_offer_version_id, o.exit_reason, o.exited_at, a.anonymous_alias, r.rank_position
       FROM offer o
       LEFT JOIN opportunity_participant_alias a
         ON a.opportunity_id = o.opportunity_id AND a.participant_party_id = o.participant_party_id
       LEFT JOIN ranking_entry r ON r.opportunity_id = o.opportunity_id AND r.offer_id = o.offer_id
      WHERE o.opportunity_id = $1 AND o.participant_party_id = $2`,
    [opportunityId, partyId],
  );
  const head = heads[0];
  const autobid = await query<{
    status: string;
    limit_price: string | null;
    interval_seconds: number | null;
    next_check_at: Date | null;
    stop_reason: string | null;
    hold_reason: string | null;
  }>(
    `SELECT status, limit_price::text, interval_seconds, next_check_at, stop_reason, hold_reason
       FROM automatic_bid_instruction WHERE opportunity_id = $1 AND participant_party_id = $2`,
    [opportunityId, partyId],
  );
  const automaticBidding = autobid[0]
    ? {
        status: autobid[0].status,
        limitPrice: dec(autobid[0].limit_price),
        intervalSeconds: autobid[0].interval_seconds,
        nextCheckAt: iso(autobid[0].next_check_at),
        stopReason: autobid[0].stop_reason,
        holdReason: autobid[0].hold_reason,
      }
    : null;
  if (!head) return { offer: null, automaticBidding, versions: [], rejections: [] };

  const versions = await query<{
    offer_version_id: string;
    version_no: number;
    unit_price: string;
    quantity: string;
    all_or_nothing: boolean;
    min_acceptable_quantity: string | null;
    submission_time: Date;
    registration_number: string;
    is_automatic: boolean;
  }>(
    `SELECT offer_version_id, version_no, unit_price::text, quantity::text, all_or_nothing,
            min_acceptable_quantity::text, submission_time, registration_number::text, is_automatic
       FROM offer_version WHERE offer_id = $1 ORDER BY version_no DESC`,
    [head.offer_id],
  );
  const rejections = await query<{
    attempted_unit_price: string | null;
    attempted_quantity: string | null;
    reason_code: string;
    is_automatic: boolean;
    submission_time: Date;
  }>(
    `SELECT attempted_unit_price, attempted_quantity, reason_code, is_automatic, submission_time
       FROM offer_submission_rejection
      WHERE opportunity_id = $1 AND participant_party_id = $2 ORDER BY submission_time DESC LIMIT 100`,
    [opportunityId, partyId],
  );
  return {
    offer: {
      offerId: head.offer_id,
      status: head.status,
      alias: head.anonymous_alias,
      rank: head.status === "active" ? head.rank_position : null,
      exitReason: head.exit_reason,
      exitedAt: iso(head.exited_at),
      currentVersionId: head.current_offer_version_id,
    },
    automaticBidding,
    versions: versions.map((v) => ({
      versionId: v.offer_version_id,
      versionNo: v.version_no,
      unitPrice: dec(v.unit_price),
      quantity: dec(v.quantity),
      allOrNothing: v.all_or_nothing,
      minAcceptableQuantity: dec(v.min_acceptable_quantity),
      submissionTime: v.submission_time.toISOString(),
      registrationNumber: v.registration_number,
      automatic: v.is_automatic,
      effective: v.offer_version_id === head.current_offer_version_id,
    })),
    rejections: rejections.map((r) => ({
      attemptedUnitPrice: r.attempted_unit_price,
      attemptedQuantity: r.attempted_quantity,
      reason: r.reason_code,
      automatic: r.is_automatic,
      submissionTime: r.submission_time.toISOString(),
    })),
  };
}

/** M04 "My Offers": the caller's offers across opportunities, newest first. */
export async function listMyOffers(partyId: string | null, opts: { limit: unknown; cursor: unknown; status?: unknown }) {
  const limit = parseLimit(opts.limit);
  const cursor = decodeCursor(opts.cursor);
  const status = opts.status === undefined || opts.status === "" ? null : String(opts.status);
  if (status && !["active", "withdrawn", "invalidated"].includes(status)) {
    throw badRequest("VALIDATION_FAILED", "status is not valid");
  }
  const rows = await query<{
    offer_id: string;
    opportunity_id: string;
    status: string;
    updated_at: Date;
    unit_price: string | null;
    quantity: string | null;
    version_no: number | null;
    rank_position: number | null;
    competition_mode: string;
    transaction_currency: string;
    start_time: Date;
    end_time: Date;
    phase: string;
    outcome: string | null;
    allocation_status: string | null;
    allocated_quantity: string | null;
    allocation_id: string | null;
    reservation_expires_at: Date | null;
    is_reserve_invitation: boolean | null;
    confirmed_at: Date | null;
    title: string | null;
    price_unit: string | null;
    quantity_unit: string | null;
    withdrawal_deadline: Date | null;
  }>(
    `SELECT o.offer_id, o.opportunity_id, o.status, o.updated_at, v.unit_price::text, v.quantity::text, v.version_no,
            r.rank_position, co.competition_mode, co.transaction_currency, co.start_time, co.end_time, co.phase, co.outcome,
            co.title, co.price_unit, co.quantity_unit, co.withdrawal_deadline,
            al.status AS allocation_status, al.accepted_quantity::text AS allocated_quantity, al.allocation_id,
            al.reservation_expires_at, al.is_reserve_invitation, al.confirmed_at
       FROM offer o
       JOIN competition_opportunity co ON co.opportunity_id = o.opportunity_id
       LEFT JOIN offer_version v ON v.offer_version_id = o.current_offer_version_id
       LEFT JOIN ranking_entry r ON r.opportunity_id = o.opportunity_id AND r.offer_id = o.offer_id
       LEFT JOIN LATERAL (
         SELECT a.* FROM allocation a WHERE a.offer_id = o.offer_id ORDER BY a.allocation_seq DESC LIMIT 1
       ) al ON TRUE
      WHERE o.participant_party_id = $1
        AND ($2::text IS NULL OR o.status = $2)
        AND ($3::timestamptz IS NULL OR (o.updated_at, o.offer_id) < ($3::timestamptz, $4::uuid))
      ORDER BY o.updated_at DESC, o.offer_id DESC
      LIMIT $5`,
    [partyId, status, cursor?.at ?? null, cursor?.id ?? null, limit + 1],
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map((r) => ({
      offerId: r.offer_id,
      opportunityId: r.opportunity_id,
      title: r.title,
      priceUnit: r.price_unit,
      quantityUnit: r.quantity_unit,
      withdrawalDeadline: iso(r.withdrawal_deadline),
      status: r.status,
      mode: r.competition_mode,
      transactionCurrency: r.transaction_currency,
      unitPrice: dec(r.unit_price),
      quantity: dec(r.quantity),
      versionNo: r.version_no,
      rank: r.status === "active" ? r.rank_position : null,
      startTime: r.start_time.toISOString(),
      endTime: r.end_time.toISOString(),
      competitionPhase: r.phase,
      competitionOutcome: r.outcome,
      allocation: r.allocation_id
        ? {
            allocationId: r.allocation_id,
            status: r.allocation_status,
            quantity: dec(r.allocated_quantity),
            reserveInvitation: r.is_reserve_invitation === true,
            reservationExpiresAt: iso(r.reservation_expires_at),
            confirmedAt: iso(r.confirmed_at),
          }
        : null,
      updatedAt: r.updated_at.toISOString(),
    })),
    nextCursor: rows.length > limit && last ? encodeCursor(last.updated_at, last.offer_id) : null,
  };
}

type AllocationView = {
  allocation_id: string;
  opportunity_id: string;
  offer_id: string;
  participant_party_id: string;
  anonymous_alias: string | null;
  accepted_quantity: string;
  unit_price: string;
  rank_at_selection: number | null;
  status: string;
  is_reserve_invitation: boolean;
  reservation_expires_at: Date | null;
  confirmed_at: Date | null;
  finalized_at: Date | null;
  released_at: Date | null;
  release_reason: string | null;
  created_at: Date;
};

const ALLOCATION_SELECT = `
  SELECT al.allocation_id, al.opportunity_id, al.offer_id, al.participant_party_id, a.anonymous_alias,
         al.accepted_quantity::text, al.unit_price::text, al.rank_at_selection, al.status, al.is_reserve_invitation,
         al.reservation_expires_at, al.confirmed_at, al.finalized_at, al.released_at, al.release_reason, al.created_at
    FROM allocation al
    LEFT JOIN opportunity_participant_alias a
      ON a.opportunity_id = al.opportunity_id AND a.participant_party_id = al.participant_party_id`;

function allocationView(r: AllocationView, includeParty: boolean) {
  return {
    allocationId: r.allocation_id,
    opportunityId: r.opportunity_id,
    alias: r.anonymous_alias,
    ...(includeParty ? { participantPartyId: r.participant_party_id, offerId: r.offer_id } : {}),
    quantity: dec(r.accepted_quantity),
    unitPrice: dec(r.unit_price),
    rank: r.rank_at_selection,
    // "provisional" is a conditional selection, never a completed contract (§14.1).
    status: r.status,
    reserveInvitation: r.is_reserve_invitation,
    reservationExpiresAt: iso(r.reservation_expires_at),
    confirmedAt: iso(r.confirmed_at),
    finalizedAt: iso(r.finalized_at),
    releasedAt: iso(r.released_at),
    releaseReason: r.release_reason,
    createdAt: r.created_at.toISOString(),
  };
}

/**
 * Allocations of one opportunity. A participant sees only its own rows. The organizer sees
 * every row by alias only: identity stays masked through provisional selection (§8).
 */
export async function listAllocations(opportunityId: string, viewerPartyId: string | null) {
  const competition = await loadCompetition(getPool(), opportunityId);
  if (!competition) throw notFound("Competition not found");
  const organizer = competition.organizerPartyId === viewerPartyId;
  const rows = await query<AllocationView>(
    `${ALLOCATION_SELECT} WHERE al.opportunity_id = $1 AND ($2::boolean OR al.participant_party_id = $3)
      ORDER BY al.rank_at_selection NULLS LAST, al.created_at`,
    [opportunityId, organizer, viewerPartyId],
  );
  return {
    opportunityId,
    outcome: competition.outcome,
    outcomeReason: competition.outcomeReason,
    onHold: competition.finalizationHoldReason !== null,
    items: rows.map((r) => ({ ...allocationView(r, false), mine: r.participant_party_id === viewerPartyId })),
  };
}

/** The caller's own platform-fee invoices. One party never sees the other side's invoice (§2). */
export async function listMyInvoices(partyId: string | null, opts: { limit: unknown; cursor: unknown }) {
  const limit = parseLimit(opts.limit);
  const cursor = decodeCursor(opts.cursor);
  const rows = await query<{
    invoice_id: string;
    allocation_id: string;
    opportunity_id: string;
    liable_side: string;
    fee_basis_amount: string;
    fee_amount_irr: string;
    fee_rate_percent: string;
    tariff_model: string;
    status: string;
    issued_at: Date;
  }>(
    `SELECT invoice_id, allocation_id, opportunity_id, liable_side, fee_basis_amount::text, fee_amount_irr::text,
            fee_rate_percent::text, tariff_model, status, issued_at
       FROM invoice
      WHERE liable_party_id = $1
        AND ($2::timestamptz IS NULL OR (issued_at, invoice_id) < ($2::timestamptz, $3::uuid))
      ORDER BY issued_at DESC, invoice_id DESC LIMIT $4`,
    [partyId, cursor?.at ?? null, cursor?.id ?? null, limit + 1],
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map((r) => ({
      invoiceId: r.invoice_id,
      allocationId: r.allocation_id,
      opportunityId: r.opportunity_id,
      liableSide: r.liable_side,
      currency: "IRR",
      feeBasisAmount: dec(r.fee_basis_amount),
      feeAmount: dec(r.fee_amount_irr),
      feeRatePercent: dec(r.fee_rate_percent),
      tariffModel: r.tariff_model,
      status: r.status,
      issuedAt: r.issued_at.toISOString(),
    })),
    nextCursor: rows.length > limit && last ? encodeCursor(last.issued_at, last.invoice_id) : null,
  };
}

/** Admin monitoring list. Internal operational view; served only on the internal command API. */
export async function adminListCompetitions(opts: { limit: unknown; cursor: unknown; phase?: unknown }) {
  const limit = parseLimit(opts.limit);
  const cursor = decodeCursor(opts.cursor);
  const phase = opts.phase === undefined || opts.phase === "" ? null : String(opts.phase);
  if (phase && !["open", "closed", "cancelled"].includes(phase)) throw badRequest("VALIDATION_FAILED", "phase is not valid");
  const rows = await query<{
    opportunity_id: string;
    title: string | null;
    quantity_unit: string | null;
    qcap: string;
    organizer_party_id: string;
    competition_mode: string;
    transaction_currency: string;
    start_time: Date;
    end_time: Date;
    phase: string;
    outcome: string | null;
    outcome_reason: string | null;
    finalization_hold_reason: string | null;
    offers: string;
    allocations: string;
  }>(
    `SELECT co.opportunity_id, co.title, co.quantity_unit, co.qcap::text, co.organizer_party_id, co.competition_mode, co.transaction_currency, co.start_time,
            co.end_time, co.phase, co.outcome, co.outcome_reason, co.finalization_hold_reason,
            (SELECT count(*) FROM offer o WHERE o.opportunity_id = co.opportunity_id AND o.status = 'active')::text AS offers,
            (SELECT count(*) FROM allocation a WHERE a.opportunity_id = co.opportunity_id
               AND a.status IN ('provisional', 'finalized'))::text AS allocations
       FROM competition_opportunity co
      WHERE ($1::text IS NULL OR co.phase = $1)
        AND ($2::timestamptz IS NULL OR (co.end_time, co.opportunity_id) < ($2::timestamptz, $3::uuid))
      ORDER BY co.end_time DESC, co.opportunity_id DESC LIMIT $4`,
    [phase, cursor?.at ?? null, cursor?.id ?? null, limit + 1],
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map((r) => ({
      opportunityId: r.opportunity_id,
      title: r.title,
      quantityCap: dec(r.qcap),
      quantityUnit: r.quantity_unit,
      organizerPartyId: r.organizer_party_id,
      mode: r.competition_mode,
      transactionCurrency: r.transaction_currency,
      startTime: r.start_time.toISOString(),
      endTime: r.end_time.toISOString(),
      phase: r.phase,
      outcome: r.outcome,
      outcomeReason: r.outcome_reason,
      holdReason: r.finalization_hold_reason,
      activeOfferCount: Number(r.offers),
      liveAllocationCount: Number(r.allocations),
    })),
    nextCursor: rows.length > limit && last ? encodeCursor(last.end_time, last.opportunity_id) : null,
  };
}

/** Admin detail: parameters, ranking, allocations and invoices of one competition. */
export async function adminCompetitionDetail(opportunityId: string) {
  const competition = await loadCompetition(getPool(), opportunityId);
  if (!competition) throw notFound("Competition not found");
  const clock = await dbClock(getPool());
  const ranking = await query<{
    rank_position: number;
    anonymous_alias: string;
    participant_party_id: string;
    offer_id: string;
    score_total: string;
    unit_price: string;
    quantity: string;
    submission_time: Date;
    registration_number: string;
    is_automatic: boolean;
  }>(
    `SELECT r.rank_position, r.anonymous_alias, r.participant_party_id, r.offer_id, r.score_total::text,
            v.unit_price::text, v.quantity::text, v.submission_time, v.registration_number::text, v.is_automatic
       FROM ranking_entry r JOIN offer_version v ON v.offer_version_id = r.offer_version_id
      WHERE r.opportunity_id = $1 ORDER BY r.rank_position`,
    [opportunityId],
  );
  const allocations = await query<AllocationView>(
    `${ALLOCATION_SELECT} WHERE al.opportunity_id = $1 ORDER BY al.created_at`,
    [opportunityId],
  );
  const invoices = await query<{
    invoice_id: string;
    allocation_id: string;
    liable_party_id: string;
    liable_side: string;
    fee_amount_irr: string;
    status: string;
    issued_at: Date;
  }>(
    `SELECT invoice_id, allocation_id, liable_party_id, liable_side, fee_amount_irr::text, status, issued_at
       FROM invoice WHERE opportunity_id = $1 ORDER BY issued_at`,
    [opportunityId],
  );
  return {
    ...publicParameters(competition),
    organizerPartyId: competition.organizerPartyId,
    phase: competition.phase,
    outcome: competition.outcome,
    outcomeReason: competition.outcomeReason,
    holdReason: competition.finalizationHoldReason,
    remainderRequestedQuantity: competition.remainderRequestedQuantity?.toDecimal() ?? null,
    serverTime: clock.iso,
    ranking: ranking.map((r) => ({
      rank: r.rank_position,
      alias: r.anonymous_alias,
      participantPartyId: r.participant_party_id,
      offerId: r.offer_id,
      score: dec(r.score_total),
      unitPrice: dec(r.unit_price),
      quantity: dec(r.quantity),
      submissionTime: r.submission_time.toISOString(),
      registrationNumber: r.registration_number,
      automatic: r.is_automatic,
    })),
    allocations: allocations.map((r) => allocationView(r, true)),
    invoices: invoices.map((r) => ({
      invoiceId: r.invoice_id,
      allocationId: r.allocation_id,
      liablePartyId: r.liable_party_id,
      liableSide: r.liable_side,
      feeAmount: dec(r.fee_amount_irr),
      status: r.status,
      issuedAt: r.issued_at.toISOString(),
    })),
  };
}
