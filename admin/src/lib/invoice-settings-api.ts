import type { NextApiRequest, NextApiResponse } from "next";
import { dispatchFinanceCommand } from "./finance-command-client";
import { forwardForSuperAdmin, requireSuperAdmin } from "./finance-super-admin";
import { marketObject } from "./market-admin-policy";
import { readReceipts, sendReceiptCommand } from "./receipt-command-client";
import { REJECTION_REASONS } from "./receipt-view";

/**
 * The switch of invoice issuance (D-205, D-362), the text that says where the fee is paid, and the texts of the
 * rejection reasons (D-363). The Super Admin only (`finance-super-admin.ts`). The first two belong to
 * competition-service, the last to contract-service, each with its own client.
 */
const ISSUANCE_READ = "admin.finance.invoice_issuance.read";
const ISSUANCE_SET = "admin.finance.invoice_issuance.set";
const ACCOUNT_READ = "admin.finance.fee_account_text.read";
const ACCOUNT_ENTER = "admin.finance.fee_account_text.enter";
const REASONS_READ = "admin.finance.rejection_reason_text.read";
const REASONS_ENTER = "admin.finance.rejection_reason_text.enter";

const invalid = (res: NextApiResponse, message: string): void => { res.status(400).json({ code: "VALIDATION", message }); };

/** GET reads and POST enters, at one address of competition-service. */
async function handle(req: NextApiRequest, res: NextApiResponse, route: {
  path: string; read: string; command: string;
  /** The body for the service and what the audit row says of it; text says what is wrong with the request. */
  prepare: (body: Record<string, unknown>) => { body: unknown; detail: Record<string, unknown> } | string;
}): Promise<void> {
  const write = req.method === "POST";
  const target = route.path.slice(1);
  const session = await requireSuperAdmin(req, res, write ? route.command : route.read, write ? "POST" : "GET", target);
  if (!session) return;
  if (!write) {
    return forwardForSuperAdmin(req, res, session, { command: null, target, call: (requestId) => dispatchFinanceCommand({ method: "GET", path: route.path, session, requestId }) });
  }
  const body = marketObject(req.body);
  const prepared = body ? route.prepare(body) : "A JSON body is required";
  if (typeof prepared === "string") return invalid(res, prepared);
  return forwardForSuperAdmin(req, res, session, {
    command: route.command, target, detail: prepared.detail,
    call: (requestId) => dispatchFinanceCommand({ method: "PUT", path: route.path, session, body: prepared.body, requestId }),
  });
}

/** Whether established transactions issue invoices. The service alone decides where it may be enabled. */
export const handleInvoiceIssuance = (req: NextApiRequest, res: NextApiResponse): Promise<void> => handle(req, res, {
  path: "/invoice-issuance", read: ISSUANCE_READ, command: ISSUANCE_SET,
  prepare: ({ enabled }) => (typeof enabled === "boolean" ? { body: { enabled }, detail: { enabled } } : "enabled must be true or false"),
});

/**
 * Where the platform fee is paid. Only invented test content passes: who may enter a real account, and whether one
 * person is enough for it, is not decided. The text stands in the service's record, not in the audit row.
 */
export const handleFeeAccountText = (req: NextApiRequest, res: NextApiResponse): Promise<void> => handle(req, res, {
  path: "/fee-account-text", read: ACCOUNT_READ, command: ACCOUNT_ENTER,
  prepare: ({ text, testContent, expectedVersionNo }) => (testContent === true
    ? { body: { text, testContent, expectedVersionNo }, detail: { removed: text === null, testContent } }
    : "Only invented test content can be entered here"),
});

export async function handleReasonTexts(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const target = "rejection-reason-texts";
  const session = await requireSuperAdmin(req, res, REASONS_READ, "GET", target);
  if (!session) return;
  await forwardForSuperAdmin(req, res, session, { command: null, target, call: (requestId) => readReceipts({ session, permission: null, path: `/${target}`, requestId }) });
}

export async function handleReasonText(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const code = REJECTION_REASONS.find((reason) => reason === req.query.code) ?? null;
  const session = await requireSuperAdmin(req, res, REASONS_ENTER, "POST", code ?? "rejection-reason-texts");
  if (!session) return;
  const body = marketObject(req.body);
  if (!code || !body) return invalid(res, "A standard rejection reason and a JSON body are required");
  const { fa, en, expectedVersionNo } = body;
  await forwardForSuperAdmin(req, res, session, {
    command: REASONS_ENTER, target: code, detail: { ownTextFa: fa === null, ownTextEn: en === null },
    call: (requestId) => sendReceiptCommand({ session, permission: null, path: `/rejection-reason-texts/${code}`, requestId }, { fa, en, expectedVersionNo }, "PUT"),
  });
}
