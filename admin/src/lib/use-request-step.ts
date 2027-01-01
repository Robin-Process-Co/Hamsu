import { useState } from "react";
import { sendAdminCommand } from "./admin-command";

export type RequestStep = {
  /** Address of the request in the panel's API; the step's name follows it. */
  url: string;
  /** The codes that say that somebody else, or the time, moved the request meanwhile. */
  staleCode: string | readonly string[];
  errorOf: (code: string | null, status: number) => string;
  /** A new step begins, so what the page says about the one before it goes. */
  onSend: () => void;
  onDone: (text: string) => void;
  onStale: (code: string) => void;
  /** Any other refusal. The form and its message stay; the page may read again what it shows beside them. */
  onRefused?: (code: string | null) => void;
};

/** Sends one step of a request. The page is read again when the answer shows that it is behind. */
export function useRequestStep({ url, staleCode, errorOf, onSend, onDone, onStale, onRefused }: RequestStep) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send(name: string, body: Record<string, string | number | boolean | null>, done: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    onSend();
    const reply = await sendAdminCommand(`${url}/${name}`, body);
    setBusy(false);
    if (reply.kind === "ok") {
      onDone(done);
      return true;
    }
    if (reply.kind !== "refused") {
      setError(reply.message || null);
      return false;
    }
    // The form of this step is gone after the next read, so the page itself says why.
    if (reply.code !== null && [staleCode].flat().includes(reply.code)) onStale(reply.code);
    else {
      setError(reply.message ?? errorOf(reply.code, reply.status));
      onRefused?.(reply.code);
    }
    return false;
  }
  return { busy, error, send };
}
