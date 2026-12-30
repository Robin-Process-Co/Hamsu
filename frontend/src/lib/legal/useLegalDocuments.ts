import { useCallback, useEffect, useState } from "react";
import { fetchLegalText } from "@/lib/auth/api";
import { NO_LEGAL_DOCUMENTS, type LegalDocuments } from "@/lib/legal/documents";

export type LegalState = "loading" | "ready" | "failed";

/** The texts in force. A text that could not be read is `failed`, never "not published". Reading again keeps what is shown until the answer. */
export function useLegalDocuments(): { documents: LegalDocuments; state: LegalState; reload: () => void } {
  const [read, setRead] = useState<{ documents: LegalDocuments; state: LegalState }>({ documents: NO_LEGAL_DOCUMENTS, state: "loading" });
  const [round, setRound] = useState(0);
  useEffect(() => {
    let current = true;
    setRead(({ documents }) => ({ documents, state: "loading" }));
    Promise.all([fetchLegalText("terms"), fetchLegalText("privacy")])
      .then(([terms, privacy]) => { if (current) setRead({ documents: { terms, privacy }, state: "ready" }); })
      .catch(() => { if (current) setRead({ documents: NO_LEGAL_DOCUMENTS, state: "failed" }); });
    return () => { current = false; };
  }, [round]);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  return { ...read, reload };
}
