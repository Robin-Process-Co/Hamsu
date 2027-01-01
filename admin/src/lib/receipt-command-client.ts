import type { AdminSession } from "./admin-auth-service";
import { CommandOutcomeUnknown, answerIsProof, neverSent } from "./command-delivery";
import { FinanceCommandUnavailable, financeClientSettings, serviceToken } from "./finance-command-client";
import { operatorToken } from "./operator-token";

/**
 * Internal client: Admin backend to the payment evidence of contract-service
 * (Docs/proposals/payment-receipt-routes.md §4). Reads and commands have a client, a secret file and
 * an audience each, and neither stands in for the other. Without their settings every call is refused
 * before anything is sent; that is the state of every host.
 */
const READ = "CONTRACT_FINANCE_READ";
const COMMAND = "CONTRACT_COMMAND";
const OTHERS = ["MARKET_COMMAND", "COMPETITION_FINANCE_COMMAND"];

export type ReceiptCall = {
  session: AdminSession;
  /** The catalog key that was verified for this operator. The service compares it with its own. Null: the Super Admin only, no key. */
  permission: string | null;
  /** Built by the server from validated identifiers. */
  path: string;
  requestId: string;
};
export type ReceiptFile = { bytes: Buffer; contentType: string; disposition: string };

async function request(call: ReceiptCall, kind: "read" | "file" | "command", body?: unknown, method: "POST" | "PUT" = "POST"): Promise<Response> {
  const command = kind === "command";
  const s = financeClientSettings(command ? COMMAND : READ, "CONTRACT_COMMAND_BASE_URL", [...OTHERS, command ? READ : COMMAND]);
  const token = await serviceToken(s);
  // A file may hold personal data, so it is asked for with a token of its own, like a command (D-161).
  const operator = await operatorToken(call.session, { audience: s.audience, scope: `${s.audience}-aud`, fresh: kind !== "read" });
  try {
    return await fetch(`${s.baseUrl}/internal/finance/payments${call.path}`, {
      method: command ? method : "GET",
      redirect: "manual", // A redirect could resend the command or its tokens elsewhere.
      headers: {
        Accept: kind === "file" ? "*/*" : "application/json",
        Authorization: `Bearer ${token}`,
        "x-admin-operator-token": operator,
        ...(call.permission === null ? {} : { "x-admin-permission": call.permission }),
        "x-request-id": call.requestId,
        ...(command ? { "Content-Type": "application/json" } : {}),
      },
      body: command ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(kind === "file" ? 30_000 : 15_000),
    });
  } catch (err) {
    if (command && !neverSent(err)) throw new CommandOutcomeUnknown("The service did not answer the command");
    throw new FinanceCommandUnavailable("The payment evidence endpoint is unreachable");
  }
}

async function answerOf(response: Response, command: boolean): Promise<{ status: number; body: unknown }> {
  const body: unknown = await response.json().catch(() => ({}));
  if (answerIsProof(response.status, body)) return { status: response.status, body };
  if (command) throw new CommandOutcomeUnknown("The service gave no usable answer to the command");
  throw new FinanceCommandUnavailable("The service gave no usable answer");
}

export const readReceipts = async (call: ReceiptCall) => answerOf(await request(call, "read"), false);
export const sendReceiptCommand = async (call: ReceiptCall, body: unknown, method: "POST" | "PUT" = "POST") => answerOf(await request(call, "command", body, method), true);

/** The stored file, or the refusal of the service. */
export async function readReceiptFile(call: ReceiptCall): Promise<{ status: number; body: unknown; file: ReceiptFile | null }> {
  const response = await request(call, "file");
  if (response.status !== 200) return { ...(await answerOf(response, false)), file: null };
  const bytes = await response.arrayBuffer().catch(() => {
    throw new FinanceCommandUnavailable("The file did not arrive whole");
  });
  return {
    status: 200, body: null,
    file: {
      bytes: Buffer.from(bytes),
      contentType: response.headers.get("content-type") ?? "application/octet-stream",
      disposition: response.headers.get("content-disposition") ?? "attachment",
    },
  };
}
