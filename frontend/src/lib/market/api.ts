/**
 * Main-plane marketplace client → Kong → opportunity-service / competition-service.
 * Admin APIs are never called from this module (D-054 / D-055).
 *
 * Every command carries the session CSRF token and, where the server asks for one, an
 * Idempotency-Key that stays the same across retries of the same user action.
 */
import { MARKET_COMMANDS_ENABLED } from "@/lib/market/flag";
import { fetchBrowserSession } from "@/lib/auth/api";
import { isHeld, sessionEnded } from "@/lib/auth/sessionHold";
import { resolveBrowserApiBase } from "@/lib/auth/api-base";
import { marketErrorCode } from "./error-code";
import type { DocumentLimits,
  AllocationConfirmation, AllocationList, AutomaticBidding, Catalog, CompetitionState, ConfirmationCode, CounterpartyView, DraftInput, MarketDocument, MyOffer,
  MyOfferRow, OfferAck, OfferInput, Opportunity, Page, ParticipantCompliance, RankingSnapshot, ResultConfirmation,
} from "./types";

export class MarketApiError extends Error {
  /** Stable server code, or NETWORK when no answer arrived. */
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: string, status: number, details?: Record<string, unknown>) {
    super(code);
    this.name = "MarketApiError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function isMarketApiError(value: unknown): value is MarketApiError {
  return value instanceof MarketApiError;
}

export function marketApiBase(): string {
  return resolveBrowserApiBase({
    configuredBase: process.env.NEXT_PUBLIC_API_BASE_URL,
    pageHostname: typeof window === "undefined" ? null : window.location.hostname,
  });
}

/** A fresh key for one user action; reuse it when retrying that same action. */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  idempotencyKey?: string;
  ifMatch?: string;
  /** Statuses whose JSON body is a normal answer (for example a 422 offer rejection). */
  accept?: number[];
  /** A file sent as the request body itself, with its own content type. */
  file?: { blob: Blob; contentType: string; headers: Record<string, string> };
  /**
   * Code used when a gateway refuses the body with 413 before the service answers. That
   * refusal carries no JSON code, so the upload shows its localized size message instead
   * of a generic error.
   */
  tooLargeCode?: string;
  /** Sees the headers of a normal answer. */
  onHeaders?: (headers: Headers) => void;
  /** A POST that only reads, so it also works while the marketplace is read-only. */
  readsOnly?: boolean;
};

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = { Accept: "application/json" };
  if (method !== "GET") {
    if (!MARKET_COMMANDS_ENABLED && !options.readsOnly) throw new MarketApiError("MARKET_READ_ONLY", 0);
    // A held page sends nothing until its user has seen the fresh state and confirmed it.
    if (isHeld()) throw new MarketApiError("SESSION_HELD", 0);
    // The token is read just before the command so an expired session is seen as 401 here.
    let csrf: string;
    try {
      csrf = (await fetchBrowserSession()).csrfToken;
    } catch (err) {
      const unauthorized = (err as { code?: string } | null)?.code === "UNAUTHORIZED";
      if (unauthorized) sessionEnded();
      throw new MarketApiError(unauthorized ? "UNAUTHORIZED" : "NETWORK", unauthorized ? 401 : 0);
    }
    headers["X-Hamsu-CSRF"] = csrf;
  }
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.file) Object.assign(headers, options.file.headers, { "Content-Type": options.file.contentType });
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;
  if (options.ifMatch) headers["If-Match"] = options.ifMatch;

  let response: Response;
  try {
    response = await fetch(`${marketApiBase()}${path}`, {
      method,
      headers,
      credentials: "include",
      body: options.file ? options.file.blob : options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new MarketApiError("NETWORK", 0);
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (response.ok || options.accept?.includes(response.status)) {
    options.onHeaders?.(response.headers);
    return payload as T;
  }
  const body = (payload ?? {}) as { code?: unknown; details?: unknown };
  const code = marketErrorCode(response.status, body, options.tooLargeCode);
  if (code === "UNAUTHORIZED" && method !== "GET") sessionEnded();
  throw new MarketApiError(code, response.status, body.details as Record<string, unknown> | undefined);
}

export function queryString(params: Record<string, string | number | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export type MarketplaceQuery = {
  q?: string;
  mode?: string;
  currency?: string;
  state?: string;
  sort?: "newest" | "ending_soon" | "starting_soon";
  cursor?: string | null;
  limit?: number;
};

export const marketApi = {
  listMarketplace: (query: MarketplaceQuery) => request<Page<Opportunity>>(`/api/v1/opportunities${queryString(query)}`),
  listMyOpportunities: (query: { state?: string; cursor?: string | null; limit?: number }) =>
    request<Page<Opportunity>>(`/api/v1/opportunities/mine${queryString(query)}`),
  getOpportunity: (id: string) => request<Opportunity>(`/api/v1/opportunities/${id}`),
  createDraft: (input: DraftInput, idempotencyKey: string) =>
    request<Opportunity>("/api/v1/opportunities", { method: "POST", body: input, idempotencyKey }),
  updateDraft: (id: string, rowVersion: string, input: DraftInput) =>
    request<Opportunity>(`/api/v1/opportunities/${id}`, { method: "PATCH", body: input, ifMatch: rowVersion }),
  submitDraft: (id: string, rowVersion: string) =>
    request<Opportunity>(`/api/v1/opportunities/${id}/submit`, { method: "POST", ifMatch: rowVersion }),
  cancelOpportunity: (id: string, reason?: string) =>
    request<{ opportunityId: string; state: string }>(`/api/v1/opportunities/${id}/cancel`, {
      method: "POST",
      body: reason ? { reason } : {},
    }),

  getCatalog: () => request<Catalog>("/api/v1/opportunities/catalog"),
  listDocuments: (id: string) => request<{ items: MarketDocument[]; limits?: DocumentLimits }>(`/api/v1/opportunities/${id}/documents`),
  /**
   * Sends one file as the request body. The name travels percent-encoded in a header, never in
   * the address, so it does not reach access logs.
   */
  uploadDocument: (id: string, kind: "opportunity" | "offer", file: File, contentType: string, requirementKey?: string | null) =>
    request<MarketDocument>(`/api/v1/opportunities/${id}/documents${queryString({ kind, requirementKey })}`, {
      method: "POST",
      file: { blob: file, contentType, headers: { "X-Filename": encodeURIComponent(file.name) } },
      tooLargeCode: "DOCUMENT_TOO_LARGE",
    }),
  removeDocument: (documentId: string) =>
    request<{ removed: boolean }>(`/api/v1/opportunities/documents/${documentId}`, { method: "DELETE" }),
  /** A short-lived signed address for one file; the request itself is recorded by the server. */
  requestDownload: (documentId: string) =>
    request<{ url: string; expiresAt: string }>(`/api/v1/opportunities/documents/${documentId}/download`, { method: "POST", readsOnly: true }),
  getCompliance: (id: string) => request<ParticipantCompliance>(`/api/v1/opportunities/${id}/compliance`),
  saveCompliance: (id: string, declared: Record<string, unknown>) =>
    request<ParticipantCompliance>(`/api/v1/opportunities/${id}/compliance`, { method: "PUT", body: { declared } }),

  getCompetition: (id: string) => request<CompetitionState>(`/api/v1/competitions/${id}`),
  getRanking: (id: string) => request<RankingSnapshot>(`/api/v1/competitions/${id}/ranking`),
  getMyOffer: (id: string) => request<MyOffer>(`/api/v1/competitions/${id}/my-offer`),
  getAllocations: (id: string) => request<AllocationList>(`/api/v1/competitions/${id}/allocations`),
  /** Decision D-291: each side confirms the announced result with its own one-time code. */
  getAllocationConfirmation: (id: string, allocationId: string) =>
    request<AllocationConfirmation>(`/api/v1/competitions/${id}/allocations/${allocationId}/confirmation`),
  requestAllocationCode: (id: string, allocationId: string) =>
    request<ConfirmationCode>(`/api/v1/competitions/${id}/allocations/${allocationId}/confirmation/code`, { method: "POST" }),
  confirmAllocation: (id: string, allocationId: string, input: { requestId: string; code: string }) =>
    request<AllocationConfirmation>(`/api/v1/competitions/${id}/allocations/${allocationId}/confirmation`, { method: "POST", body: input }),
  getResultConfirmation: (id: string) => request<ResultConfirmation>(`/api/v1/competitions/${id}/result-confirmation`),
  requestResultCode: (id: string) =>
    request<ConfirmationCode & { setId: string; setVersion: number; allocationIds: string[] }>(
      `/api/v1/competitions/${id}/result-confirmation/code`,
      { method: "POST" },
    ),
  confirmResult: (id: string, input: { setId: string; setVersion: number; requestId: string; code: string }) =>
    request<ResultConfirmation>(`/api/v1/competitions/${id}/result-confirmation`, { method: "POST", body: input }),

  /** D-324: read anew each time and recorded by the server, so it is asked for only when the user wants to see it. */
  getCounterparty: async (allocationId: string) => {
    const view = await request<CounterpartyView>(`/api/v1/contracts/allocations/${allocationId}/counterparty`);
    // A party whose test mark is unknown is not shown without one (D-362).
    if (view.counterparty && typeof view.counterparty.syntheticTest !== "boolean") throw new MarketApiError("UNEXPECTED", 0);
    return view;
  },

  listMyOffers: (query: { status?: string; cursor?: string | null; limit?: number }) =>
    request<Page<MyOfferRow>>(`/api/v1/offers${queryString(query)}`),
  /**
   * A refused offer is an answer, not a failure: the server replies 422 with `code: "OFFER_REJECTED"`
   * and the reason, which is mapped here to the `rejected` acknowledgement the form shows. Any other
   * 422, such as `RULES_NOT_ACCEPTED`, was not judged or recorded as an offer and stays an error.
   */
  submitOffer: async (input: OfferInput, idempotencyKey: string): Promise<OfferAck> => {
    const answer = await request<OfferAck | { code: string; reason: string; serverTime: string }>(
      "/api/v1/offers",
      { method: "POST", body: input, idempotencyKey, accept: [422] },
    );
    if ("status" in answer) return answer;
    if (answer.code !== "OFFER_REJECTED") throw new MarketApiError(marketErrorCode(422, answer), 422);
    return { status: "rejected", reason: answer.reason, submissionTime: answer.serverTime };
  },
  withdrawOffer: (opportunityId: string, idempotencyKey: string) =>
    request<{ status: string }>("/api/v1/offers/withdraw", { method: "POST", body: { opportunityId }, idempotencyKey }),
  configureAutoBid: (input: { opportunityId: string; limitPrice: string; intervalSeconds?: number }) =>
    request<AutomaticBidding>("/api/v1/offers/automatic-bidding", { method: "PUT", body: input }),
  stopAutoBid: (opportunityId: string) =>
    request<{ status: string }>(`/api/v1/offers/automatic-bidding/${opportunityId}`, { method: "DELETE" }),
};

export function rankingStreamUrl(opportunityId: string): string {
  return `${marketApiBase()}/api/v1/competitions/${opportunityId}/ranking/stream`;
}
