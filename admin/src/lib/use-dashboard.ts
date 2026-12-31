import { useCallback, useEffect, useState } from "react";
import type { AdminDestination } from "./admin-nav";
import { readUnauthenticated } from "./admin-command";
import { parseCategoryList } from "./category-correction-view";
import { parseReviewList } from "./confirmation-review-view";
import {
  parseActivity, parseCases, parseCompetitions, parseConfig, parseEmails, parseFinnotech, parseIncidents, parseOpportunities, type Activity, type SourceState,
} from "./dashboard";
import { parseList } from "./legal-document-view";
import { parsePrivacyList } from "./privacy-request-view";
import { parseScanStatus } from "./scan-status";
import { useAdminRead } from "./use-admin-read";

export type Source<T> = {
  state: SourceState;
  /** What was read last. It stays when a later read fails; `state` then says so. */
  data: T | null;
  load: () => Promise<boolean>;
};

const WORDS = { forbidden: "restricted", missing: "failed" };

/** One read of a page of the panel, and only for an account that may open that page. The service checks again. */
function useSource<T>(allowed: boolean, url: string, parse: (body: unknown) => T | null): Source<T> {
  const { data, failed, load } = useAdminRead(allowed ? url : null, parse, WORDS);
  return { data, load, state: !allowed ? "off" : failed === "restricted" ? "restricted" : failed ? "failed" : data ? "ready" : "loading" };
}

/**
 * The latest recorded actions, read only when the operator asks: each reading of the audit records is itself recorded, and
 * opening the dashboard is not a review of them. A POST, so that nothing searched for stands in an address.
 */
function useActivity(allowed: boolean): Source<Activity> {
  const [data, setData] = useState<Activity | null>(null);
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
    if (next) setData(next);
    else if (res?.status === 403) setData(null);
    setState(next ? "ready" : res?.status === 403 ? "restricted" : "failed");
    return next !== null;
  }, [allowed]);
  return { data, load, state: allowed ? state : "off" };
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
  // Before the permissions are known every source is off, and nothing has been read yet.
  const settled = all.some((source) => source.state !== "off") && all.every((source) => source.state !== "loading");
  const [readAt, setReadAt] = useState<number | null>(null);
  const [reading, setReading] = useState(false);
  useEffect(() => {
    if (settled && readAt === null) setReadAt(Date.now());
  }, [settled, readAt]);

  async function readAgain() {
    setReading(true);
    await Promise.all(all.filter((source) => source.state !== "off").map((source) => source.load()));
    setReadAt(Date.now());
    setReading(false);
  }
  return { ...sources, activity, all, readAt, reading, readAgain };
}
