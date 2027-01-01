import { randomUUID } from "crypto";
import type { NextApiRequest, NextApiResponse } from "next";
import { reportLostRecord, writeAdminAudit } from "./admin-audit";
import type { AdminSession } from "./admin-auth-service";
import { requireExplicitPermission } from "./admin-permission-gate";
import { OUTCOME_UNKNOWN_BODY } from "./command-delivery";
import { commandOutcome } from "./command-outcome";
import { bearerClaims } from "./config-admin";
import { FinanceCommandDisabled, FinanceCommandUnavailable } from "./finance-command-client";
import { adminMutationOriginAllowed, clientIp, requireSession } from "./http";
import { isMarketUuid, marketObject } from "./market-admin-policy";
import { endRefusedOperatorSession, OPERATOR_REFUSED_BODY } from "./operator-refusal";
import { OperatorTokenRefused, OperatorTokenUnavailable } from "./operator-token";
import { readReceiptFile, readReceipts, sendReceiptCommand, type ReceiptCall, type ReceiptFile } from "./receipt-command-client";
import { REJECTION_REASONS, REVIEW_STATUSES } from "./receipt-view";
import { rejectMainTokenOnAdmin } from "./token-guard";

/**
 * Payment evidence in the panel: the receipts of payers, their review and the confirmation of a payment
 * (Docs/proposals/payment-receipt-routes.md §4; Decisions D-005, D-185, D-300).
 *
 * `invoice:view` reads and `payment:confirm` decides, each checked on the current session for every
 * request. contract-service checks both tokens and the key again. The panel stores no financial data.
 */
type AuditStatus = Parameters<typeof writeAdminAudit>[0]["status"];
type Operation = { action: string; permission: "invoice:view" | "payment:confirm"; method: "GET" | "POST" };
const LIST: Operation = { action: "admin.finance.receipts.list", permission: "invoice:view", method: "GET" };
const VIEW: Operation = { action: "admin.finance.receipts.view", permission: "invoice:view", method: "GET" };
const STATE: Operation = { action: "admin.finance.invoice_payment_state.view", permission: "invoice:view", method: "GET" };
const DOWNLOAD: Operation = { action: "admin.finance.receipts.download", permission: "invoice:view", method: "GET" };
const REVIEW: Operation = { action: "admin.finance.receipts.review", permission: "payment:confirm", method: "POST" };
const CONFIRM: Operation = { action: "admin.finance.payment.confirm", permission: "payment:confirm", method: "POST" };

const record = (req: NextApiRequest, actor: string, action: string, status: AuditStatus, target: string, detail: Record<string, unknown>) =>
  writeAdminAudit({ adminActorId: actor, action, status, targetResourceId: target, ipAddress: clientIp(req), detail });

async function requireOperator(req: NextApiRequest, res: NextApiResponse, operation: Operation, target: string): Promise<AdminSession | null> {
  if (req.method !== operation.method) {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return null;
  }
  const action = `${operation.action}.denied`;
  const deny = async (actor: string, reason: string, status: number, code: string, message: string): Promise<null> => {
    // A failed audit write never turns a denial into an approval.
    await record(req, actor, action, "denied", target, { reason }).catch(reportLostRecord(action));
    res.status(status).json({ code, message });
    return null;
  };
  const claims = bearerClaims(req);
  if (claims && rejectMainTokenOnAdmin(claims)) return deny("unauthenticated", "main_session", 403, "FORBIDDEN", "Main-plane tokens are rejected");
  const session = await requireSession(req);
  if (!session) return deny("unauthenticated", "unauthenticated", 401, "UNAUTHORIZED", "Admin session required");
  const actor = session.keycloakUserId;
  if (session.state !== "active") return deny(actor, "setup_incomplete", 403, "SETUP_INCOMPLETE", "Complete Admin setup first");
  if (operation.method === "POST" && !adminMutationOriginAllowed(req)) return deny(actor, "origin_rejected", 403, "FORBIDDEN", "Cross-origin request rejected");
  const gate = await requireExplicitPermission(session, operation.permission);
  if (gate.ok) return session;
  if (gate.status === 403) return deny(actor, `missing_${operation.permission}`, 403, gate.code, gate.message);
  res.status(gate.status).json({ code: gate.code, message: gate.message });
  return null;
}

/** What a failed call proves. Only a command can have been carried out without an answer. */
async function refuse(res: NextApiResponse, session: AdminSession, err: unknown, command: boolean, note: (status: AuditStatus, reason: string) => Promise<void>): Promise<void> {
  if (err instanceof OperatorTokenRefused) {
    await note("failure", "operator_token_refused");
    await endRefusedOperatorSession(session);
    res.status(401).json(OPERATOR_REFUSED_BODY);
  } else if (err instanceof FinanceCommandDisabled) {
    await note("failure", "command_disabled");
    res.status(503).json({ code: err.code, message: "This financial function is not set up on this server. Nothing was changed." });
  } else if (!command || err instanceof FinanceCommandUnavailable || err instanceof OperatorTokenUnavailable) {
    await note("failure", "command_unavailable");
    res.status(503).json({ code: "MARKET_COMMAND_UNAVAILABLE", message: "The service is unavailable. Nothing was changed." });
  } else {
    await note("incomplete", "outcome_unknown");
    res.status(504).json(OUTCOME_UNKNOWN_BODY);
  }
}

/**
 * Payment evidence leaves the panel only after the record of who read it is stored: without that record
 * nothing is shown (rbac.md §15, `invoice:view`).
 */
async function read(req: NextApiRequest, res: NextApiResponse, operation: Operation, session: AdminSession, input: { path: string; target: string; file?: true; detail?: Record<string, unknown> }): Promise<void> {
  const requestId = randomUUID();
  const actor = session.keycloakUserId;
  const write = (status: AuditStatus, detail: Record<string, unknown>) => record(req, actor, operation.action, status, input.target, { ...input.detail, ...detail, requestId });
  const call: ReceiptCall = { session, permission: operation.permission, path: input.path, requestId };
  let answer: { status: number; body: unknown; file?: ReceiptFile | null };
  try {
    answer = input.file ? await readReceiptFile(call) : await readReceipts(call);
  } catch (err) {
    return refuse(res, session, err, false, (status, reason) => write(status, { reason }).catch(reportLostRecord(operation.action)));
  }
  const ok = answer.status >= 200 && answer.status < 300;
  try {
    await write(ok ? "success" : "failure", { serviceStatus: answer.status });
  } catch {
    reportLostRecord(operation.action)();
    res.status(503).json({ code: "AUDIT_UNAVAILABLE", message: "The read could not be recorded, so nothing is shown." });
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  if (!answer.file) {
    res.status(answer.status).json(answer.body);
    return;
  }
  res.setHeader("Content-Type", answer.file.contentType);
  res.setHeader("Content-Disposition", answer.file.disposition);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
  res.status(200).send(answer.file.bytes);
}

async function command(req: NextApiRequest, res: NextApiResponse, operation: Operation, session: AdminSession, input: { path: string; target: string; body: Record<string, unknown>; detail?: Record<string, unknown> }): Promise<void> {
  const requestId = randomUUID();
  // A lost record does not change what was done; the service keeps its own.
  const write = (status: AuditStatus, detail: Record<string, unknown>) =>
    record(req, session.keycloakUserId, operation.action, status, input.target, { ...input.detail, ...detail, requestId }).catch(reportLostRecord(operation.action));
  let answer: { status: number; body: unknown };
  try {
    answer = await sendReceiptCommand({ session, permission: operation.permission, path: input.path, requestId }, input.body);
  } catch (err) {
    return refuse(res, session, err, true, (status, reason) => write(status, { reason }));
  }
  const code = marketObject(answer.body)?.code;
  const outcome = commandOutcome(answer.status, typeof code === "string" ? code : null);
  await write(outcome === "ok" ? "success" : outcome === "unknown" ? "incomplete" : "failure", { serviceStatus: answer.status });
  res.status(answer.status).json(answer.body);
}

const idOf = (value: unknown): string | null => (isMarketUuid(value) ? value.toLowerCase() : null);
const invalid = (res: NextApiResponse, message: string): void => { res.status(400).json({ code: "VALIDATION", message }); };
const known = (list: readonly unknown[], value: unknown): unknown => (list.includes(value) ? value : "invalid");

/** The receipts of one review status over all invoices, oldest first. */
export async function handleReceiptQueue(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const session = await requireOperator(req, res, LIST, "payment-receipts");
  if (!session) return;
  const { reviewStatus, after } = req.query;
  if (!(REVIEW_STATUSES as readonly unknown[]).includes(reviewStatus)) return invalid(res, "reviewStatus is not valid");
  if (after !== undefined && !isMarketUuid(after)) return invalid(res, "after must be a UUID");
  const params = new URLSearchParams({ reviewStatus: String(reviewStatus) });
  if (after) params.set("after", after);
  await read(req, res, LIST, session, { path: `/receipts?${params}`, target: "payment-receipts", detail: { reviewStatus } });
}

export async function handleInvoiceReceipts(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const id = idOf(req.query.invoiceId);
  const session = await requireOperator(req, res, VIEW, id ?? "payment-receipts");
  if (!session) return;
  if (!id) return invalid(res, "invoiceId must be a UUID");
  await read(req, res, VIEW, session, { path: `/invoices/${id}/receipts`, target: id });
}

/** One invoice as its owner states it now, compared with the confirmations recorded here. */
export async function handleInvoicePaymentState(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const id = idOf(req.query.invoiceId);
  const session = await requireOperator(req, res, STATE, id ?? "payment-receipts");
  if (!session) return;
  if (!id) return invalid(res, "invoiceId must be a UUID");
  await read(req, res, STATE, session, { path: `/invoices/${id}/payment-state`, target: id });
}

export async function handleReceiptContent(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const id = idOf(req.query.receiptId);
  const session = await requireOperator(req, res, DOWNLOAD, id ?? "payment-receipts");
  if (!session) return;
  if (!id) return invalid(res, "receiptId must be a UUID");
  await read(req, res, DOWNLOAD, session, { path: `/receipts/${id}/content`, target: id, file: true });
}

/** One step of the review. What was written stands in the service's record, not twice. */
export async function handleReceiptReview(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const id = idOf(req.query.receiptId);
  const session = await requireOperator(req, res, REVIEW, id ?? "payment-receipts");
  if (!session) return;
  const body = marketObject(req.body);
  if (!id || !body) return invalid(res, "A receipt id and a JSON body are required");
  const { to, expectedStatus, note, reasonCode } = body;
  await command(req, res, REVIEW, session, {
    path: `/receipts/${id}/review`, target: id, body: { to, expectedStatus, note, reasonCode },
    detail: { to: known(REVIEW_STATUSES, to), ...(reasonCode === undefined ? {} : { reasonCode: known(REJECTION_REASONS, reasonCode) }) },
  });
}

/** The confirmation that an invoice was paid in full. `requestId` comes from the page: a repeat of the same one is recorded once. */
export async function handlePaymentConfirmation(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const id = idOf(req.query.invoiceId);
  const session = await requireOperator(req, res, CONFIRM, id ?? "payment-receipts");
  if (!session) return;
  const body = marketObject(req.body);
  if (!id || !body || !isMarketUuid(body.requestId)) return invalid(res, "An invoice id and a JSON body with a requestId are required");
  const { requestId, paidAt, evidenceReference, justification } = body;
  await command(req, res, CONFIRM, session, {
    path: `/invoices/${id}/confirmation`, target: id, body: { requestId, paidAt, evidenceReference, justification }, detail: { confirmationRequestId: requestId },
  });
}
