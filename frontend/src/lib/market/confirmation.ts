import type { Allocation, AllocationConfirmation, ConfirmationState } from "./types";

/**
 * Confirmation of an announced result by both sides (Decision D-291, `Docs/proposals/result-confirmation.md`).
 * The server decides every state, the window and who may confirm; these helpers only read its answer.
 */
export const CONFIRMATION_STATES: readonly ConfirmationState[] = [
  "announced", "awaiting_you", "awaiting_other_side", "establishment_pending", "established", "lapsed", "released", "suspended",
];

/** Refusals of the confirmation routes that have a text of their own. */
export const CONFIRMATION_REFUSALS = [
  "CONFIRMATION_CODE_INVALID", "CONFIRMATION_ATTEMPTS_EXCEEDED", "CONFIRMATION_RESEND_TOO_EARLY", "CONFIRMATION_SEND_LIMIT",
  "CONFIRMATION_DEADLINE_PASSED", "CONFIRMATION_SET_CHANGED", "CONFIRMATION_ALREADY_RECORDED", "CONFIRMATION_NOT_OPEN",
  "CONFIRMATION_SMS_NOT_SENT", "CONFIRMATION_NOT_AVAILABLE", "CONFIRMATION_MISMATCH", "CONFIRMER_CHANGED", "CONFIRMER_NOT_VERIFIED",
] as const;

/** After these the requested code cannot be used any more, and the state on the page may be an old one. */
const ENDS_REQUEST = new Set<string>([
  "CONFIRMATION_ATTEMPTS_EXCEEDED", "CONFIRMATION_DEADLINE_PASSED", "CONFIRMATION_SET_CHANGED", "CONFIRMATION_ALREADY_RECORDED",
  "CONFIRMATION_NOT_OPEN", "CONFIRMATION_MISMATCH", "CONFIRMER_CHANGED", "CONFIRMER_NOT_VERIFIED",
]);
export const endsRequest = (code: string): boolean => ENDS_REQUEST.has(code);

/** The state an allocation row states by itself; a selected one needs the confirmation read. */
export function stateOfRow(row: Pick<Allocation, "status" | "releaseReason">): ConfirmationState | null {
  if (row.status === "finalized") return "established";
  if (row.status === "released") return row.releaseReason === "response_deadline_expired" ? "lapsed" : "released";
  return null;
}

/** Both instants are the server's: the device clock never closes or opens the window. */
export function windowOver(view: Pick<AllocationConfirmation, "confirmDeadline" | "serverTime">): boolean {
  return view.confirmDeadline !== null && Date.parse(view.confirmDeadline) <= Date.parse(view.serverTime);
}

/** What has to be said instead of the plain text of the state, if anything. */
export function noteVariant(view: AllocationConfirmation): "held" | "late" | "referred" | null {
  if (view.state === "establishment_pending") return view.referredAt ? "referred" : null;
  if (view.state !== "announced" && view.state !== "awaiting_you") return null;
  return view.windowHeld ? "held" : windowOver(view) ? "late" : null;
}

/** True while this side still has to confirm and the window was open at the last reading. */
export function canConfirm(view: AllocationConfirmation): boolean {
  return (view.state === "announced" || view.state === "awaiting_you") && noteVariant(view) === null;
}

/** True while the state may still change without anything done on this page. */
export function isWaiting(state: ConfirmationState): boolean {
  return state === "announced" || state === "awaiting_you" || state === "awaiting_other_side" || state === "establishment_pending";
}

/** Identifies the exact allocations one code covers, whatever order they are listed in. */
export const setKey = (allocationIds: readonly string[]): string => [...allocationIds].sort().join("|");

/** Refusals given before anything was sent or checked. */
const NOTHING_DONE = new Set(["IDENTITY_UNAVAILABLE", "PARTICIPATION_CONTEXT_UNAVAILABLE", "CONFIRMATION_SMS_NOT_SENT"]);

/**
 * True when no answer says what became of the request. A confirmation answered with
 * CONFIRMATION_NOT_AVAILABLE is one of them: the service gives it also when the check timed out.
 */
export function outcomeUnknown(kind: "code" | "confirm", code: string, status: number): boolean {
  if (NOTHING_DONE.has(code) || (kind === "code" && code === "CONFIRMATION_NOT_AVAILABLE")) return false;
  return code === "NETWORK" || status >= 500;
}

/** When the server allows the next code, if a refusal says so. */
export function nextCodeAt(details: Record<string, unknown> | undefined): number | null {
  const at = Date.parse(String(details?.resend_available_at ?? details?.retry_at));
  return Number.isNaN(at) ? null : at;
}
