import { useState } from "react";
import { sendAdminCommand } from "../../lib/admin-command";
import { isStale, legalError } from "../../lib/legal-document-view";
import { useAdminRead } from "../../lib/use-admin-read";

const API = "/api/legal-documents";
const WORDS = { forbidden: "حساب شما مجوز «دیدن متن‌های حقوقی» را ندارد.", missing: "این متن پیدا نشد." };

/** Reads one address of the legal documents, and again when a held page is checked. Null reads nothing. */
export function useLegalRead<T>(path: string | null, parse: (body: unknown) => T | null) {
  return useAdminRead(path === null ? null : API + path, parse, WORDS);
}

/** Sends one command. `onStale` runs when the answer shows that the page is behind. */
/** `onSend`: a new step begins, so what the page says about the one before it goes. */
export function useLegalCommand({ onSend, onStale }: { onSend: () => void; onStale: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send(name: "save" | "submit" | "return" | "publish" | "end-test-texts", body: unknown): Promise<Record<string, unknown> | null> {
    setBusy(true);
    setError(null);
    onSend();
    const reply = await sendAdminCommand(`${API}/${name}`, body);
    setBusy(false);
    if (reply.kind === "ok") return reply.body;
    if (reply.kind !== "refused") {
      setError(reply.message || null);
      return null;
    }
    setError(reply.message ?? legalError(reply.code, reply.status));
    if (isStale(reply.code)) onStale();
    return null;
  }
  return { busy, error, send };
}
