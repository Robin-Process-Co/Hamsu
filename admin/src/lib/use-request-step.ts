import { useState } from "react";
import { sendAdminCommand } from "./admin-command";

export type RequestStep = {
  /** Address of the request in the panel's API; the step's name follows it. */
  url: string;
  /** The code that says that somebody else moved the request meanwhile. */
  staleCode: string;
  errorOf: (code: string | null, status: number) => string;
  /** A new step begins, so what the page says about the one before it goes. */
  onSend: () => void;
  onDone: (text: string) => void;
  onStale: () => void;
};

/** Sends one step of a request. The page is read again when the answer shows that it is behind. */
export function useRequestStep({ url, staleCode, errorOf, onSend, onDone, onStale }: RequestStep) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send(name: string, body: Record<string, string>, done: string): Promise<void> {
    setBusy(true);
    setError(null);
    onSend();
    const reply = await sendAdminCommand(`${url}/${name}`, body);
    setBusy(false);
    if (reply.kind === "ok") return onDone(done);
    if (reply.kind !== "refused") return setError(reply.message || null);
    // The form of this step is gone after the next read, so the page itself says why.
    if (reply.code === staleCode) return onStale();
    setError(reply.message ?? errorOf(reply.code, reply.status));
  }
  return { busy, error, send };
}
