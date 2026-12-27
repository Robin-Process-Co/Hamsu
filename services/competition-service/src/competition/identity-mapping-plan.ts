import { createHash } from "crypto";
import { Frac, mustNumeric } from "../domain/decimal";
import { query, type Db } from "../infra/db";

/**
 * Dry run of the historical trading-party mapping (`Docs/proposals/FEE-settlement-integration.md` §A.7).
 *
 * PROPOSED and read-only. It lists the party ids recorded on invoices and ledger rows, asks
 * identity for the canonical party of each, and reports collisions and the effect on each
 * party's recorded volume. It writes nothing, records no alias and changes no aggregation:
 * no mapping run is authorized. Identity alone resolves a party; this code only compares ids.
 */

/** Answer of `GET /internal/identity/trading-party-resolution/{recordedId}`, contract version 1 (PR #45 §4.1). */
export type PartyResolution = {
  contractVersion: number;
  recordedId: string;
  status: "canonical" | "mapped" | "unmapped";
  partyId: string | null;
  reason: string | null;
  steps: Array<{ mappingId: string; kind: string; partyId: string; effectiveAt: string }>;
};
/** The identity read. A failure fails the whole dry run: an id is never guessed. */
export type PartyResolutionRead = (recordedId: string) => Promise<PartyResolution>;

export const RESOLUTION_CONTRACT_VERSION = 1;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const KINDS = new Set(["pre_contract_id", "party_join"]);

export type MappingPlanRow = {
  recordedId: string;
  invoices: number;
  ledgerEntries: number;
  /** Net recorded volume under this id: credits and imports less reversals. */
  netVolumeIrr: string;
  classification: "canonical" | "mapped" | "unmapped" | "refused";
  partyId: string | null;
  /** `mappingId` of the last approved step: the audit reference and idempotency key of the alias. */
  mappingId: string | null;
  mappingKind: string | null;
  effectiveAt: string | null;
  /** How many approved steps lead to the party: the version of this id's mapping. */
  mappingVersion: number;
  reason: string | null;
};
export type MappingCollision =
  | { kind: "identity_answer_invalid"; recordedId: string; detail: string }
  | { kind: "target_not_final"; recordedId: string; partyId: string }
  | { kind: "mapping_id_reused"; mappingId: string; recordedIds: string[] }
  | { kind: "both_sides_of_one_allocation"; allocationId: string; partyId: string; recordedIds: string[] }
  | { kind: "same_side_twice"; allocationId: string; side: string; recordedIds: string[] };

export type IdentityMappingPlan = {
  contractVersion: number;
  rows: MappingPlanRow[];
  collisions: MappingCollision[];
  /** Per canonical party: the ids that would be read as that party and the volume recorded under each view. */
  impactByParty: Array<{ partyId: string; recordedIds: string[]; volumeUnderOwnIdIrr: string; volumeAfterMappingIrr: string }>;
  checkpoints: {
    recordedIds: number; canonical: number; mapped: number; unmapped: number; refused: number;
    /** Sum over all recorded ids. The mapping moves volume between views and must never change this. */
    totalNetVolumeIrr: string;
    /** Sum over the canonical parties plus the ids left unmapped or refused. Must equal the total. */
    totalAfterMappingIrr: string;
    /** True when every id is canonical or mapped and there is no collision. Only then could a run be proposed. */
    complete: boolean;
  };
  reportSha256: string;
};

function validate(recordedId: string, answer: PartyResolution): string | null {
  if (!answer || answer.contractVersion !== RESOLUTION_CONTRACT_VERSION) return "unknown contract version";
  if (answer.recordedId !== recordedId) return "answer is for another id";
  const steps = Array.isArray(answer.steps) ? answer.steps : null;
  if (!steps) return "steps missing";
  if (answer.status === "unmapped") return answer.partyId === null ? null : "unmapped answer carries a party";
  if (typeof answer.partyId !== "string" || !UUID.test(answer.partyId)) return "party id missing";
  if (answer.status === "canonical") {
    return answer.partyId === recordedId && steps.length === 0 ? null : "canonical answer names another party or carries steps";
  }
  if (answer.status !== "mapped") return "unknown status";
  if (steps.length === 0) return "mapped answer without steps";
  if (answer.partyId === recordedId) return "mapped answer names the recorded id itself";
  for (const step of steps) {
    if (!step || typeof step.mappingId !== "string" || !UUID.test(step.mappingId)) return "step without mappingId";
    if (!KINDS.has(step.kind)) return "unknown step kind";
    if (typeof step.partyId !== "string" || !UUID.test(step.partyId)) return "step without party";
    if (typeof step.effectiveAt !== "string" || Number.isNaN(Date.parse(step.effectiveAt))) return "step without effective time";
  }
  if (new Set(steps.map((s) => s.mappingId)).size !== steps.length) return "a mappingId repeats within the steps";
  return steps[steps.length - 1].partyId === answer.partyId ? null : "the last step does not lead to the party";
}

/**
 * Builds the dry-run report. Running it twice on unchanged data and unchanged identity
 * answers gives the same hash, which is what an approval would name.
 */
export async function planIdentityMapping(db: Db, resolve: PartyResolutionRead): Promise<IdentityMappingPlan> {
  const inventory = await query<{ recorded_id: string; invoices: string; ledger_entries: string; net: string }>(
    `SELECT ids.recorded_id,
            (SELECT count(*) FROM invoice i WHERE i.liable_party_id = ids.recorded_id)::text AS invoices,
            (SELECT count(*) FROM party_volume_entry e WHERE e.trading_party_id = ids.recorded_id)::text AS ledger_entries,
            (SELECT COALESCE(sum(e.amount_irr), 0) FROM party_volume_entry e WHERE e.trading_party_id = ids.recorded_id)::text AS net
       FROM (SELECT liable_party_id AS recorded_id FROM invoice
             UNION SELECT trading_party_id FROM party_volume_entry) ids
      ORDER BY ids.recorded_id`,
    [],
    db,
  );

  const rows: MappingPlanRow[] = [];
  const collisions: MappingCollision[] = [];
  const resolved = new Map<string, string>();
  const mappingOwners = new Map<string, string[]>();
  for (const item of inventory) {
    const answer = await resolve(item.recorded_id);
    const problem = validate(item.recorded_id, answer);
    const base = {
      recordedId: item.recorded_id, invoices: Number(item.invoices), ledgerEntries: Number(item.ledger_entries), netVolumeIrr: mustNumeric(item.net).toDecimal(),
    };
    if (problem) {
      collisions.push({ kind: "identity_answer_invalid", recordedId: item.recorded_id, detail: problem });
      rows.push({ ...base, classification: "refused", partyId: null, mappingId: null, mappingKind: null, effectiveAt: null, mappingVersion: 0, reason: "identity_answer_invalid" });
      continue;
    }
    if (answer.status === "unmapped") {
      rows.push({ ...base, classification: "unmapped", partyId: null, mappingId: null, mappingKind: null, effectiveAt: null, mappingVersion: 0, reason: answer.reason ?? "NO_APPROVED_MAPPING" });
      continue;
    }
    const last = answer.steps[answer.steps.length - 1] ?? null;
    resolved.set(item.recorded_id, answer.partyId as string);
    for (const step of answer.steps) mappingOwners.set(step.mappingId, [...(mappingOwners.get(step.mappingId) ?? []), item.recorded_id]);
    rows.push({
      ...base, classification: answer.status, partyId: answer.partyId, mappingId: last?.mappingId ?? null, mappingKind: last?.kind ?? null,
      effectiveAt: last ? new Date(Date.parse(last.effectiveAt)).toISOString() : null, mappingVersion: answer.steps.length, reason: null,
    });
  }

  // A target that identity itself does not report as a final party when it is asked about it.
  const classOf = new Map(rows.map((r) => [r.recordedId, r]));
  for (const row of rows) {
    if (row.classification !== "mapped" || !row.partyId) continue;
    const target = classOf.get(row.partyId);
    if (target && target.classification !== "canonical") collisions.push({ kind: "target_not_final", recordedId: row.recordedId, partyId: row.partyId });
  }
  // The last step of an id is its own; the same last step on two ids would write one alias twice.
  const lastOwners = new Map<string, string[]>();
  for (const row of rows) if (row.mappingId) lastOwners.set(row.mappingId, [...(lastOwners.get(row.mappingId) ?? []), row.recordedId]);
  for (const [mappingId, owners] of [...lastOwners.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (owners.length > 1) collisions.push({ kind: "mapping_id_reused", mappingId, recordedIds: [...owners].sort() });
  }

  // After mapping, the two sides of one allocation must still be two parties, and one side one id.
  const sides = await query<{ allocation_id: string; liable_side: string; liable_party_id: string }>(
    "SELECT allocation_id, liable_side, liable_party_id FROM invoice ORDER BY allocation_id, liable_side, liable_party_id",
    [],
    db,
  );
  const byAllocation = new Map<string, Array<{ side: string; recordedId: string }>>();
  for (const s of sides) byAllocation.set(s.allocation_id, [...(byAllocation.get(s.allocation_id) ?? []), { side: s.liable_side, recordedId: s.liable_party_id }]);
  for (const [allocationId, parts] of byAllocation) {
    for (const side of new Set(parts.map((p) => p.side))) {
      const ids = [...new Set(parts.filter((p) => p.side === side).map((p) => p.recordedId))].sort();
      if (ids.length > 1) collisions.push({ kind: "same_side_twice", allocationId, side, recordedIds: ids });
    }
    const parties = new Map<string, Set<string>>();
    for (const p of parts) {
      const party = resolved.get(p.recordedId);
      if (!party) continue;
      parties.set(party, (parties.get(party) ?? new Set<string>()).add(p.side));
    }
    for (const [partyId, sidesOfParty] of parties) {
      if (sidesOfParty.size > 1) {
        collisions.push({ kind: "both_sides_of_one_allocation", allocationId, partyId, recordedIds: [...new Set(parts.filter((p) => resolved.get(p.recordedId) === partyId).map((p) => p.recordedId))].sort() });
      }
    }
  }

  const sum = (values: string[]) => values.reduce((total, v) => total.add(mustNumeric(v)), Frac.ZERO).toDecimal();
  const partyIds = [...new Set(resolved.values())].sort();
  const impactByParty = partyIds.map((partyId) => {
    const members = rows.filter((r) => r.partyId === partyId);
    return {
      partyId, recordedIds: members.map((r) => r.recordedId),
      volumeUnderOwnIdIrr: classOf.get(partyId)?.netVolumeIrr ?? "0",
      volumeAfterMappingIrr: sum(members.map((r) => r.netVolumeIrr)),
    };
  });
  const unresolved = rows.filter((r) => !r.partyId);
  const checkpoints = {
    recordedIds: rows.length,
    canonical: rows.filter((r) => r.classification === "canonical").length,
    mapped: rows.filter((r) => r.classification === "mapped").length,
    unmapped: rows.filter((r) => r.classification === "unmapped").length,
    refused: rows.filter((r) => r.classification === "refused").length,
    totalNetVolumeIrr: sum(rows.map((r) => r.netVolumeIrr)),
    totalAfterMappingIrr: sum([...impactByParty.map((p) => p.volumeAfterMappingIrr), ...unresolved.map((r) => r.netVolumeIrr)]),
    complete: unresolved.length === 0 && collisions.length === 0,
  };
  const body = { contractVersion: RESOLUTION_CONTRACT_VERSION, rows, collisions, impactByParty, checkpoints };
  return { ...body, reportSha256: createHash("sha256").update(JSON.stringify(body)).digest("hex") };
}
