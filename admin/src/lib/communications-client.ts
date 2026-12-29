/** Browser → the Admin relay of the communications service. */
import { CommandRefused } from "../components/communications/sms-providers";
import { commandOutcome } from "./command-outcome";

/**
 * A refusal proves that nothing changed (`CommandRefused`). Any other error leaves the outcome
 * unknown, as `commandOutcome` decides it.
 */
export async function communicationsCall<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, body === undefined ? undefined : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const answer = await res.json().catch(() => ({}));
  const code = typeof answer.code === "string" ? answer.code : null;
  const outcome = commandOutcome(res.status, code);
  if (outcome === "ok") return answer as T;
  // A read changes nothing: the reason of a service that answered 503 is kept for the page.
  if (body === undefined && res.status === 503 && code) throw new CommandRefused(code);
  if (outcome === "unknown") throw new Error("outcome unknown");
  throw new CommandRefused(code ?? `HTTP_${res.status}`);
}

export const communicationsService = <T,>(path: string, body?: unknown) =>
  communicationsCall<T>(`/api/communications/service/${path}`, body);
