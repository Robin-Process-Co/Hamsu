import { useCallback, useEffect, useState } from "react";
import { readLegalText } from "@/lib/auth/api";
import { NO_LEGAL_DOCUMENTS, type LegalDocuments } from "@/lib/legal/documents";

export type LegalState = "loading" | "ready" | "failed";
type Read = { documents: LegalDocuments; state: LegalState; testRegistrationOnly: boolean };

/** The texts in force. A text that could not be read is `failed`, never "not published". Reading again keeps what is shown until the answer. */
export function useLegalDocuments(): Read & { reload: () => void } {
  const [read, setRead] = useState<Read>({ documents: NO_LEGAL_DOCUMENTS, state: "loading", testRegistrationOnly: false });
  const [round, setRound] = useState(0);
  useEffect(() => {
    let current = true;
    setRead((before) => ({ ...before, state: "loading" }));
    Promise.all([readLegalText("terms"), readLegalText("privacy")])
      .then(([terms, privacy]) => {
        if (current) setRead({ documents: { terms: terms.document, privacy: privacy.document }, state: "ready", testRegistrationOnly: terms.testRegistrationOnly });
      })
      .catch(() => { if (current) setRead({ documents: NO_LEGAL_DOCUMENTS, state: "failed", testRegistrationOnly: false }); });
    return () => { current = false; };
  }, [round]);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  return { ...read, reload };
}
