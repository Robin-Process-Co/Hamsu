import { useCallback, useEffect, useState } from "react";
import type { AdminDestination } from "./admin-nav";
import { readUnauthenticated } from "./admin-command";
import { parseCategoryList } from "./category-correction-view";
import { parseReviewList } from "./confirmation-review-view";
import {
  parseActivity, parseCases, parseCompetitions, parseConfig, parseEmails, parseFinnotech, parseIncidents, parseOpportunities, oldestRead, type Activity, type SourceState,
} from "./dashboard";
import { parseList } from "./legal-document-view";
import { parsePrivacyList } from "./privacy-request-view";
import { parseScanStatus } from "./scan-status";
import { useAdminRead } from "./use-admin-read";

export type Source<T> = {
  state: SourceState;
  /** What was read last. It stays when a later read fails; `state` then says so, until a new answer comes. */
  data: T | null;
  /** When `data` was read. A failed read leaves it as it is. */
  readAt: number | null;
  /** An answer is awaited, also while an earlier one is still shown. */
  reading: boolean;
  load: () => Promise<boolean>;
};

const WORDS = { forbidden: "restricted", missing: "failed" };

/** One read of a page of the panel, and only for an account that may open that page. The service checks again. */
function useSource<T>(allowed: boolean, url: string, parse: (body: unknown) => T | null): Source<T> {
  const { data, failed, load: read } = useAdminRead(allowed ? url : null, parse, WORDS);
  const [reading, setReading] = useState(false);
  const load = useCallback(async () => {
    setReading(true);
    try {
      return await read();
    } finally {
      setReading(false);
    }
  }, [read]);
  // The held data whose last read failed. A new read clears `failed` before it has an answer; the data is no newer by that.
  const [lapsed, setLapsed] = useState<T | null>(null);
  const [readAt, setReadAt] = useState<number | null>(null);
  useEffect(() => {
    if (failed) setLapsed(data);
  }, [failed, data]);
  // Every answer is a new object, also when it says the same.
  useEffect(() => {
    if (data !== null) setReadAt(Date.now());
  }, [data]);
  const old = data !== null && lapsed === data;
  return { data, readAt, reading, load, state: !allowed ? "off" : failed === "restricted" ? "restricted" : failed || old ? "failed" : data !== null ? "ready" : "loading" };
}

/**
 * The latest recorded actions, read only when the operator asks: each reading of the audit records is itself recorded, and
 * opening the dashboard is not a review of them. A POST, so that nothing searched for stands in an address.
 */
function useActivity(allowed: boolean): Source<Activity> {
  const [data, setData] = useState<Activity | null>(null);
  const [readAt, setReadAt] = useState<number | null>(null);
  const [state, setState] = useState<SourceState>("idle");
  const load = useCallback(async () => {
    if (!allowed) return true;
    setState("loading");
    const res = await fetch("/api/audit/search", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ range: "7", limit: "100" }),
    }).catch(() => null);
    if (res?.status === 401) {
      readUnauthenticated();
      return false;
    }
    const next = res?.ok ? parseActivity(await res.json().catch(() => null)) : null;
    if (next) {
      setData(next);
      setReadAt(Date.now());
    } else if (res?.status === 403) setData(null);
    setState(next ? "ready" : res?.status === 403 ? "restricted" : "failed");
    return next !== null;
  }, [allowed]);
  return { data, readAt, reading: state === "loading", load, state: allowed ? state : "off" };
}

/**
 * Every read of the dashboard, once when it opens and again only when asked: some of these reads are recorded, so
 * nothing here repeats by itself. `activity` stands apart from all of this and has its own button.
 */
export function useDashboard(open: ReadonlySet<AdminDestination["id"]>) {
  const market = open.has("market-opportunities");
  const sources = {
    cases: useSource(open.has("kyc-queues"), "/api/identity/kyc/queues?status=under_review&limit=25", parseCases),
    approvals: useSource(market, "/api/marketplace/opportunities?state=Pending%20approval&limit=100", parseOpportunities),
    pastEnd: useSource(market, "/api/marketplace/opportunities?attention=unactivated_past_end&limit=100", parseOpportunities),
    competitions: useSource(open.has("market-competitions"), "/api/marketplace/competitions?limit=100", parseCompetitions),
    confirmations: useSource(open.has("confirmation-reviews"), "/api/marketplace/result-confirmations", parseReviewList),
    privacy: useSource(open.has("privacy-requests"), "/api/privacy-requests", parsePrivacyList),
    category: useSource(open.has("category-corrections"), "/api/category-corrections", parseCategoryList),
    config: useSource(open.has("config"), "/api/config/overview", parseConfig),
    legal: useSource(open.has("legal-documents"), "/api/legal-documents", parseList),
    emails: useSource(open.has("registration-email-delivery"), "/api/communications/registration-email-delivery?limit=25", parseEmails),
    incidents: useSource(open.has("incident-log"), "/api/communications/service/incidents?openOnly=true&limit=100", parseIncidents),
    scanner: useSource(open.has("malware-scanner"), "/api/system/malware-scanner", parseScanStatus),
    finnotech: useSource(open.has("finnotech"), "/api/system/finnotech", parseFinnotech),
  };
  const activity = useActivity(open.has("audit-search"));
  const all: Array<Source<unknown>> = Object.values(sources);

  async function readAgain() {
    await Promise.all(all.filter((source) => source.state !== "off").map((source) => source.load()));
  }
  return { ...sources, activity, all, readAt: oldestRead(all), reading: all.some((source) => source.reading), readAgain };
}
