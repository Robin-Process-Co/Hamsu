import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { type HeldDeadLetter, isFinancialEvent, replayRefusal } from "@hamsu/shared";
import { deadLetterReplayOpen, REPLAY_RULES, requireDeadLetterReplaySetting } from "../../src/opportunity/dead-letter-replay";
import { EVENT_HANDLERS } from "../../src/opportunity/lifecycle";
import { test } from "../harness";

const held = (eventType: string | null, change: Partial<HeldDeadLetter["letter"]> = {}, payload?: unknown): HeldDeadLetter => {
  const aggregateId = randomUUID();
  return {
    event: { payload: payload === undefined ? { opportunity_id: aggregateId } : payload },
    letter: { eventId: randomUUID(), eventType, aggregateId, eventTime: "2027-01-01T10:00:00.000Z", deadAt: null, deadReason: null, sha256: "a".repeat(64), ...change },
  };
};
const refusal = (item: HeldDeadLetter, others: HeldDeadLetter[] = []) => replayRefusal(item, [item, ...others], REPLAY_RULES);

test("dead letters D-208: only the listed types are replayed; a financial event, an unknown type and every other handled type are refused", async () => {
  const allowed = ["competition.allocation_started", "competition.closed_no_winner", "competition.closed_allocated"];
  assert.deepEqual(Object.keys(REPLAY_RULES).sort(), [...allowed].sort());
  for (const type of allowed) assert.equal(await refusal(held(type)), null, type);
  for (const type of [
    "payment.confirmed", "payment.withdrawn", "payment.rejected", "invoice.issued", "invoice.settled", "settlement.completed", "fee.invoice_created",
    "fee.settlement_deferred", "fee_debt.changed", "identity.fee_debt_changed", "refund.requested", "receipt.accepted", "allocation.established",
    "allocation.finalized", "allocation.released", "contract.rejection_reason_text_changed", "party.volume.credited",
  ]) {
    assert.equal(isFinancialEvent(type), true, type);
    assert.equal(await refusal(held(type)), "DEAD_LETTER_FINANCIAL", type);
    // A list that names one by mistake opens nothing.
    const item = held(type);
    assert.equal(await replayRefusal(item, [item], { [type]: () => null }), "DEAD_LETTER_FINANCIAL", type);
  }
  for (const type of ["competition.remainder_requested", "config.published", "opportunity.published", "something.new", "constructor", "__proto__.x", "competition.closed"]) {
    assert.equal(await refusal(held(type)), "DEAD_LETTER_NOT_ALLOWED", type);
  }
  // Every type this consumer handles has an answer, so a new handler is not replayed until it is listed.
  for (const type of Object.keys(EVENT_HANDLERS)) assert.equal((await refusal(held(type))) === null, allowed.includes(type), type);
});

test("dead letters D-208: a message that is no readable event, or names another record than its handler would change, is refused; so is one id with two contents", async () => {
  const type = "competition.closed_allocated";
  for (const field of ["eventId", "eventType", "aggregateId", "eventTime"] as const) assert.equal(await refusal(held(type, { [field]: null })), "DEAD_LETTER_UNREADABLE", field);
  assert.equal(await refusal({ ...held(type), event: null }), "DEAD_LETTER_UNREADABLE");
  for (const payload of [null, "x", {}, { opportunity_id: randomUUID() }, { opportunity_id: 1 }]) assert.equal(await refusal(held(type, {}, payload)), "DEAD_LETTER_UNREADABLE", JSON.stringify(payload));
  const item = held(type);
  assert.equal(await refusal(item, [{ ...item }]), null, "an equal copy is the same event");
  assert.equal(await refusal(item, [{ ...item, letter: { ...item.letter, sha256: "b".repeat(64) } }]), "DEAD_LETTER_AMBIGUOUS");
});

test("dead letters: the replay is open on Stage only, with the exact word and beside a consumer; another setting stops the start", () => {
  const on = { HAMSU_APP_ENV: "stage", DEAD_LETTER_REPLAY_ENABLED: "true", EVENT_DEDUP_TTL_SECONDS: "604800" };
  assert.equal(deadLetterReplayOpen(on), true);
  for (const change of [
    { HAMSU_APP_ENV: "production" }, { HAMSU_APP_ENV: "development" }, { HAMSU_APP_ENV: undefined }, { DEAD_LETTER_REPLAY_ENABLED: "TRUE" },
    { DEAD_LETTER_REPLAY_ENABLED: "false" }, { DEAD_LETTER_REPLAY_ENABLED: undefined }, { EVENT_DEDUP_TTL_SECONDS: "" }, { EVENT_DEDUP_TTL_SECONDS: undefined }, { EVENT_DEDUP_TTL_SECONDS: "x" },
  ]) assert.equal(deadLetterReplayOpen({ ...on, ...change }), false, JSON.stringify(change));
  for (const env of [{}, on, { HAMSU_APP_ENV: "production", DEAD_LETTER_REPLAY_ENABLED: "false" }]) requireDeadLetterReplaySetting(env);
  for (const env of [{ ...on, HAMSU_APP_ENV: "production" }, { DEAD_LETTER_REPLAY_ENABLED: "true" }, { ...on, DEAD_LETTER_REPLAY_ENABLED: "yes" }, { ...on, DEAD_LETTER_REPLAY_ENABLED: "" }]) {
    assert.throws(() => requireDeadLetterReplaySetting(env), /DEAD_LETTER_REPLAY_ENABLED may be true on Stage only/);
  }
});
