import { forbidden, unauthorized, unavailable } from "./errors";
import { forgetServiceToken, serviceToken } from "./service-token";
import { SYNTHETIC_ACCOUNT_REQUIRED, syntheticOnly } from "./synthetic-only";

export type Session = { userAccountId: string };

export type RoleDecision = { allowed: boolean; reasons: string[] };

/**
 * Who the signed-in account acts for, and whether it may organize or participate now.
 * `partyId` is the canonical trading party of Decision D-172. It is null while identity, membership
 * or authority is not established; such an account may look, and does nothing else.
 */
export type ParticipationContext = {
  partyId: string | null;
  partyType: "natural_person" | "legal_entity";
  organizer: RoleDecision;
  participant: RoleDecision;
  /**
   * True only when identity reports the account as a listed synthetic test account now (D-299,
   * D-362). An answer without the field is read as "not a test account".
   */
  syntheticTest?: boolean;
};

export type IdentityPort = {
  /** Resolves the opaque Main session through identity-service. */
  resolveSession(headers: { cookie?: string; sessionId?: string }): Promise<Session>;
  /** Eligibility, representative authority, restrictions and fee debt (kyc-eligibility.md). */
  participationContext(userAccountId: string): Promise<ParticipationContext>;
  /** CSRF token identity-service issued for the session behind this cookie. */
  sessionCsrfToken(cookie: string): Promise<string>;
};

/** A decision as the contract gives it: a refusal always names its reasons, because `requireLeaving` reads them. */
function isDecision(value: unknown): value is RoleDecision {
  const { allowed, reasons } = (value ?? {}) as Partial<RoleDecision>;
  return typeof allowed === "boolean" && Array.isArray(reasons) && reasons.every((r) => typeof r === "string") && (allowed || reasons.length > 0);
}

const TIMEOUT_MS = 5000; // architecture.md §3.1
const PARTICIPATION_SCOPE = "hamsu-participation-read";

async function getJson(url: string, headers: Record<string, string>): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, body };
}

/**
 * HTTP adapter. Session resolution uses the existing identity endpoint.
 *
 * The participation context (D-172) is read for every decision with this service's own token and
 * never cached. A missing, failing or malformed answer is never treated as eligible.
 */
export const httpIdentityPort: IdentityPort = {
  async resolveSession(headers) {
    const base = process.env.IDENTITY_BASE_URL;
    if (!base) throw unavailable("IDENTITY_UNAVAILABLE", "Identity service is not configured");
    if (!headers.cookie && !headers.sessionId) throw unauthorized();
    let result: { status: number; body: unknown };
    try {
      result = await getJson(`${base}/api/v1/auth/session/me`, {
        ...(headers.cookie ? { cookie: headers.cookie } : {}),
        ...(headers.sessionId ? { "x-session-id": headers.sessionId } : {}),
      });
    } catch {
      throw unavailable("IDENTITY_UNAVAILABLE", "Session could not be verified");
    }
    if (result.status === 401 || result.status === 403) throw unauthorized("Session invalid");
    const id = (result.body as { userAccountId?: unknown } | null)?.userAccountId;
    if (result.status !== 200 || typeof id !== "string" || !id) {
      throw unavailable("IDENTITY_UNAVAILABLE", "Session could not be verified");
    }
    return { userAccountId: id };
  },

  async sessionCsrfToken(cookie) {
    const base = process.env.IDENTITY_BASE_URL;
    if (!base) throw unavailable("IDENTITY_UNAVAILABLE", "Identity service is not configured");
    let result: { status: number; body: unknown };
    try {
      result = await getJson(`${base}/api/v1/auth/session`, { cookie });
    } catch {
      throw unavailable("IDENTITY_UNAVAILABLE", "Session could not be verified");
    }
    if (result.status === 401 || result.status === 403) throw unauthorized("Session invalid");
    const token = (result.body as { csrfToken?: unknown } | null)?.csrfToken;
    if (result.status !== 200 || typeof token !== "string" || !token) {
      throw unavailable("IDENTITY_UNAVAILABLE", "Session could not be verified");
    }
    return token;
  },

  async participationContext(userAccountId) {
    const base = process.env.IDENTITY_INTERNAL_URL;
    if (!base) throw unavailable("PARTICIPATION_CONTEXT_UNAVAILABLE", "Eligibility cannot be verified");
    let result: { status: number; body: unknown };
    try {
      result = await getJson(
        `${base}/internal/identity/participation-context/${encodeURIComponent(userAccountId)}`,
        { authorization: `Bearer ${await serviceToken(PARTICIPATION_SCOPE)}` },
      );
    } catch {
      throw unavailable("PARTICIPATION_CONTEXT_UNAVAILABLE", "Eligibility cannot be verified");
    }
    if (result.status === 401) forgetServiceToken(PARTICIPATION_SCOPE);
    const body = result.body as (Partial<ParticipationContext> & { contractVersion?: unknown }) | null;
    if (
      result.status !== 200 || !body || body.contractVersion !== 1 || (body.partyId !== null && (typeof body.partyId !== "string" || !body.partyId)) ||
      (body.partyType !== "natural_person" && body.partyType !== "legal_entity") ||
      !isDecision(body.organizer) || !isDecision(body.participant) ||
      // Nobody can be allowed to act for a party that is not known.
      (body.partyId === null && (body.organizer.allowed || body.participant.allowed))
    ) {
      throw unavailable("PARTICIPATION_CONTEXT_UNAVAILABLE", "Eligibility cannot be verified");
    }
    return {
      partyId: body.partyId?.toLowerCase() ?? null,
      partyType: body.partyType,
      organizer: { allowed: body.organizer.allowed, reasons: body.organizer.reasons },
      participant: { allowed: body.participant.allowed, reasons: body.participant.reasons },
      syntheticTest: (body as { syntheticTest?: unknown }).syntheticTest === true,
    };
  },
};

let port: IdentityPort = httpIdentityPort;

export function identityPort(): IdentityPort {
  return port;
}

/** Replaces the adapter in tests. */
export function setIdentityPort(next: IdentityPort): void {
  port = next;
}

export type Actor = { accountId: string; partyId: string; correlationId: string | null };
/** Someone who only reads. Without a party nothing is their own, so every "mine" is empty. */
export type Viewer = { accountId: string; partyId: string | null; correlationId: string | null };

type HeaderBag = Record<string, string | string[] | undefined>;

function header(headers: HeaderBag, name: string): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

export async function requireSession(headers: HeaderBag): Promise<Session> {
  return identityPort().resolveSession({
    cookie: header(headers, "cookie"),
    sessionId: header(headers, "x-session-id")?.trim() || undefined,
  });
}

/**
 * Any signed-in account, also before verification (kyc-eligibility.md §4 and §9). For reads only.
 * A null party must never equal an owner: the party columns it is compared with are NOT NULL.
 */
export async function requireViewer(headers: HeaderBag): Promise<{ viewer: Viewer; context: ParticipationContext }> {
  const session = await requireSession(headers);
  const context = await identityPort().participationContext(session.userAccountId);
  return {
    viewer: {
      accountId: session.userAccountId,
      partyId: context.partyId,
      correlationId: header(headers, "x-request-id") ?? null,
    },
    context,
  };
}

/** A viewer whose trading party is established; does not yet decide whether a role is allowed. */
export async function requireParty(headers: HeaderBag): Promise<{ actor: Actor; context: ParticipationContext }> {
  const { viewer, context } = await requireViewer(headers);
  if (viewer.partyId === null) throw forbidden("TRADING_PARTY_NOT_ESTABLISHED", "This account cannot act in the marketplace yet");
  return { actor: { ...viewer, partyId: viewer.partyId }, context };
}

/**
 * The party of a command. Where only test accounts may act (D-362) the account must be a listed one now;
 * decided again for each command. Reads, a document's content and its download link included, use
 * `requireParty` and are not affected.
 */
async function requireCommandParty(headers: HeaderBag): Promise<{ actor: Actor; context: ParticipationContext }> {
  const found = await requireParty(headers);
  if (syntheticOnly() && found.context.syntheticTest !== true) {
    throw forbidden(SYNTHETIC_ACCOUNT_REQUIRED, "Only listed test accounts can act here");
  }
  return found;
}

/**
 * Commands that end or undo something of one's own. A party that is restricted for reasons of its own
 * may still leave; while participation is not activated for anyone (D-138) these are closed too.
 */
export async function requireLeaving(headers: HeaderBag): Promise<Actor> {
  const { actor, context } = await requireCommandParty(headers);
  if ([...context.organizer.reasons, ...context.participant.reasons].includes("PARTICIPATION_NOT_ACTIVATED")) {
    throw forbidden("PARTICIPATION_NOT_ALLOWED", "The marketplace is not open for actions yet");
  }
  return actor;
}


/** Organizer command gate (kyc-eligibility.md; Decision D-049 Under Review). Fails closed. */
export async function requireOrganizer(headers: HeaderBag): Promise<Actor> {
  const { actor, context } = await requireCommandParty(headers);
  if (!context.organizer.allowed) {
    throw forbidden("ORGANIZER_NOT_ALLOWED", "This account cannot create or publish opportunities now");
  }
  return actor;
}

/** Offer evidence and declarations: only for an account that may submit an offer now. Fails closed. */
export async function requireParticipant(headers: HeaderBag): Promise<Actor> {
  const { actor, context } = await requireCommandParty(headers);
  if (!context.participant.allowed) {
    throw forbidden("PARTICIPATION_NOT_ALLOWED", "This account cannot take part in opportunities now");
  }
  return actor;
}
