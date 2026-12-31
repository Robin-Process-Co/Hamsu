import { createServiceTokenSource, logError, logInfo } from "@hamsu/shared";

const SCOPE = "hamsu-document-scan-read";

/** The waiting files of the marketplace, which opportunity-service keeps. Counts and times only. */
export type MarketScanState = { waiting: number; lastVerdictAt: Date | null };

const tokens = createServiceTokenSource(() => ({
  tokenUrl: process.env.SERVICE_TOKEN_URL,
  clientId: process.env.SERVICE_CLIENT_ID,
  secretFile: process.env.SERVICE_CLIENT_SECRET_FILE,
}));

async function read(): Promise<MarketScanState & { scanner: boolean }> {
  const base = process.env.OPPORTUNITY_INTERNAL_URL?.replace(/\/$/, "");
  if (!base || !tokens.configured()) throw new Error("unconfigured");
  const token = await tokens.get(SCOPE).catch(() => {
    throw new Error("token_unavailable");
  });
  const res = await fetch(`${base}/internal/document-scan/state`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(5000),
  }).catch(() => {
    throw new Error("unavailable");
  });
  if (res.status === 401) tokens.forget(SCOPE);
  if (res.status !== 200) throw new Error("refused");
  const body = (await res.json().catch(() => null)) as { waiting_files?: unknown; last_verdict_at?: unknown; scanner_configured?: unknown } | null;
  const [waiting, verdict, scanner] = [body?.waiting_files, body?.last_verdict_at, body?.scanner_configured];
  const lastVerdictAt = typeof verdict === "string" && /^\d{4}-\d\d-\d\dT.*Z$/.test(verdict) ? new Date(verdict) : null;
  if (!Number.isSafeInteger(waiting) || (waiting as number) < 0 || typeof scanner !== "boolean"
    || (verdict !== null && (!lastVerdictAt || Number.isNaN(lastVerdictAt.getTime())))) throw new Error("invalid");
  return { waiting: waiting as number, lastVerdictAt, scanner };
}

let last = "ok";
/** `null` when it cannot be known now. That is never taken for "nothing waits". A state that lasts is logged once. */
export async function marketScanState(): Promise<MarketScanState | null> {
  let state = "ok";
  let answer: MarketScanState | null = null;
  try {
    const { scanner, ...found } = await read();
    answer = found;
    // Its files cannot move then, and an incident with waiting files stays open.
    if (!scanner) state = "scanner_not_configured";
  } catch (err) {
    state = (err as Error).message;
  }
  if (state !== last) (state === "ok" ? logInfo : logError)("identity-service", "market_scan_state", { state });
  last = state;
  return answer;
}
