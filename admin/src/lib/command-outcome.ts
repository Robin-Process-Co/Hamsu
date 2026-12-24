/**
 * What is known about a command whose request failed without an answer.
 *
 * A connection that was never established carried no command, so nothing changed. Any other
 * failure (a timeout, a connection that broke) may have come after the service received it.
 * The caller must then say that the outcome is unknown, never that nothing was changed.
 */
export class CommandOutcomeUnknown extends Error {
  readonly code = "COMMAND_OUTCOME_UNKNOWN";
}

export const OUTCOME_UNKNOWN_BODY = {
  code: "COMMAND_OUTCOME_UNKNOWN",
  message: "The service did not answer in time. The command may have been carried out; check the current state before sending it again.",
} as const;

const NEVER_CONNECTED = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);

/** True when `fetch` failed before a connection existed. An unrecognized failure is not proof. */
export function neverSent(err: unknown): boolean {
  const cause = (err as { cause?: { code?: unknown } } | null)?.cause;
  return typeof cause?.code === "string" && NEVER_CONNECTED.has(cause.code);
}
