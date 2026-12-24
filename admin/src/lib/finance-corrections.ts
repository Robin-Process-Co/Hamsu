import { randomUUID } from "crypto";
import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "./admin-audit";
import { sessionIsSuperAdminSingleton } from "./admin-rbac";
import { adminMutationOriginAllowed, clientIp, requireSession } from "./http";
import { MarketCommandUnavailable, dispatchMarketCommand } from "./market-command-client";

/**
 * Withdrawal of an erroneous payment confirmation (Decision D-168).
 *
 * Only the singleton Super Admin may run it. It is not a Permission Catalog key: nobody can
 * be granted it, and holding every catalog key does not open it. The check is made here, on
 * the current session, on every request; the service is told the authority, never a key.
 * The Admin backend writes no financial data itself: the ledger service appends the
 * correction and its reversal.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ACTION = "admin.finance.payment_confirmation.withdraw";

type Body = { paymentConfirmationId: string; invoiceId: string; ledgerEntryId: string | null; reason: string; evidence: Record<string, unknown> };

/** Shape only; the service checks the references against its own records. */
export function correctionBody(input: unknown): Body | null {
  const b = (input ?? {}) as Record<string, unknown>;
  const text = (v: unknown, min: number, max: number) => (typeof v === "string" && v.trim().length >= min && v.trim().length <= max ? v.trim() : null);
  const paymentConfirmationId = text(b.paymentConfirmationId, 1, 200);
  const invoiceId = text(b.invoiceId, 36, 36);
  const reason = text(b.reason, 3, 2000);
  const ledgerEntryId = b.ledgerEntryId === null || b.ledgerEntryId === undefined || b.ledgerEntryId === "" ? null : text(b.ledgerEntryId, 36, 36);
  const evidence = b.evidence && typeof b.evidence === "object" && !Array.isArray(b.evidence) ? (b.evidence as Record<string, unknown>) : null;
  if (!paymentConfirmationId || !invoiceId || !UUID_RE.test(invoiceId) || !reason || !evidence) return null;
  if (b.ledgerEntryId && (!ledgerEntryId || !UUID_RE.test(ledgerEntryId))) return null;
  if (!text(evidence.reference, 3, 500) || JSON.stringify(evidence).length > 8000) return null;
  return { paymentConfirmationId, invoiceId, ledgerEntryId, reason, evidence };
}

async function audit(req: NextApiRequest, actorId: string, status: "success" | "failure" | "denied", target: string | undefined, detail: Record<string, unknown>) {
  try {
    await writeAdminAudit({ adminActorId: actorId, action: status === "denied" ? `${ACTION}.denied` : ACTION, status, targetResourceId: target ?? "finance", ipAddress: clientIp(req), detail });
  } catch {
    // A failed audit write never turns a denial into an approval.
  }
}

export async function handleWithdrawPaymentConfirmation(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  if (req.method !== "POST") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  const session = await requireSession(req);
  if (!session) {
    await audit(req, "unauthenticated", "denied", undefined, { reason: "unauthenticated" });
    res.status(401).json({ code: "UNAUTHORIZED", message: "Admin session required" });
    return;
  }
  if (session.state !== "active") {
    await audit(req, session.keycloakUserId, "denied", undefined, { reason: "setup_incomplete" });
    res.status(403).json({ code: "SETUP_INCOMPLETE", message: "Complete Admin setup first" });
    return;
  }
  if (!adminMutationOriginAllowed(req)) {
    await audit(req, session.keycloakUserId, "denied", undefined, { reason: "origin_rejected" });
    res.status(403).json({ code: "FORBIDDEN", message: "Cross-origin request rejected" });
    return;
  }
  let superAdmin = false;
  try {
    superAdmin = await sessionIsSuperAdminSingleton(session);
  } catch {
    res.status(503).json({ code: "AUTHORITY_LOOKUP_FAILED", message: "The authority could not be checked. Nothing was changed." });
    return;
  }
  if (!superAdmin) {
    await audit(req, session.keycloakUserId, "denied", undefined, { reason: "not_super_admin_singleton" });
    res.status(403).json({ code: "SUPER_ADMIN_REQUIRED", message: "Only the singleton Super Admin may withdraw a payment confirmation" });
    return;
  }
  const body = correctionBody(req.body);
  const header = req.headers["idempotency-key"];
  const idempotencyKey = typeof header === "string" ? header.trim() : "";
  if (!body || idempotencyKey.length < 8 || idempotencyKey.length > 200) {
    res.status(400).json({ code: "VALIDATION", message: "Confirmation, invoice, reason, evidence reference and an idempotency key are required" });
    return;
  }
  const requestId = randomUUID();
  const detail = { paymentConfirmationId: body.paymentConfirmationId, ledgerEntryId: body.ledgerEntryId, reason: body.reason, evidenceReference: body.evidence.reference, requestId };
  try {
    const result = await dispatchMarketCommand({
      service: "competition", method: "POST", path: "/fees/payment-confirmations/withdraw",
      operatorId: session.keycloakUserId, authority: "super_admin_singleton",
      body, requestId, idempotencyKey,
    });
    const answer = (result.body ?? {}) as { correctionId?: unknown; replayed?: unknown; code?: unknown };
    await audit(req, session.keycloakUserId, result.status < 300 ? "success" : "failure", body.invoiceId, {
      ...detail, serviceStatus: result.status, correctionId: answer.correctionId ?? null, replayed: answer.replayed === true, code: answer.code ?? null,
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    await audit(req, session.keycloakUserId, "failure", body.invoiceId, { ...detail, reason: "command_unavailable" });
    res.status(503).json({
      code: err instanceof MarketCommandUnavailable ? err.code : "MARKET_COMMAND_UNAVAILABLE",
      message: "The correction service is unavailable. Nothing was changed.",
    });
  }
}
