/** Browser → the Admin relay of the communications service. */
import { CommandRefused } from "../components/communications/sms-providers";

/** A refusal proves that nothing changed (`CommandRefused`). Anything else leaves the outcome unknown. */
export async function communicationsService<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/communications/service/${path}`, body === undefined ? undefined : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const answer = await res.json().catch(() => ({}));
  if (res.ok) return answer as T;
  if (res.status !== 504 && typeof answer.code === "string") throw new CommandRefused(answer.code);
  throw new Error("outcome unknown");
}
