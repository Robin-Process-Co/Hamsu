import type { InvoiceFacts, InvoiceReadPort } from "../payment/payment-confirmation";
import { unavailable } from "./errors";
import { serviceTokens } from "./service-token";

/**
 * Read of one fee invoice from its owner, competition-service, with this service's own identity
 * (Decision D-163; audience `hamsu-competition-invoice-read`). Asked at request time and never
 * cached: amount, status and liable party are the state of that moment. A missing, failing or
 * malformed answer is never read as an invoice and never as "no invoice".
 */
const SCOPE = "hamsu-competition-invoice-read";
const TIMEOUT_MS = 5000; // architecture.md §3.1
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DECIMAL = /^(0|[1-9]\d*)(\.\d+)?$/;
const down = () => unavailable("INVOICE_SOURCE_UNAVAILABLE", "The invoice cannot be read from its owner");

export const httpInvoiceRead: InvoiceReadPort = {
  async invoice(invoiceId: string): Promise<InvoiceFacts | null> {
    const base = process.env.COMPETITION_INTERNAL_URL;
    if (!base || !UUID.test(invoiceId)) throw down();
    let res: Response;
    try {
      res = await fetch(`${base}/internal/finance/invoices/${encodeURIComponent(invoiceId)}/facts`, {
        headers: { authorization: `Bearer ${await serviceTokens.get(SCOPE)}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw down();
    }
    if (res.status === 401) serviceTokens.forget(SCOPE);
    if (res.status === 404) return null;
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const { invoice_id, allocation_id, liable_party_id, amount, currency, status, synthetic_test, due_at, restriction_paused, invoice_number, fee_account_text } = body ?? {};
    const account = fee_account_text as { text?: unknown; test?: unknown } | null | undefined;
    // The three later fields may be absent (an owner of an earlier release); stated, they must be of the contract.
    const absent = (value: unknown) => value === undefined || value === null;
    if (
      res.status !== 200 || typeof invoice_id !== "string" || invoice_id.toLowerCase() !== invoiceId.toLowerCase() ||
      typeof allocation_id !== "string" || !UUID.test(allocation_id) || typeof liable_party_id !== "string" || !UUID.test(liable_party_id) ||
      typeof amount !== "string" || !DECIMAL.test(amount) || typeof currency !== "string" || !currency || typeof status !== "string" || !status ||
      (!absent(invoice_number) && (typeof invoice_number !== "string" || !/^INV-\d{4}-\d{6,}$/.test(invoice_number))) ||
      (synthetic_test !== undefined && typeof synthetic_test !== "boolean") ||
      (!absent(due_at) && (typeof due_at !== "string" || !Number.isFinite(Date.parse(due_at)))) ||
      (!absent(restriction_paused) && typeof restriction_paused !== "boolean") ||
      (!absent(account) && (typeof account !== "object" || typeof account.text !== "string" || !account.text || account.text.length > 2000 || typeof account.test !== "boolean"))
    ) {
      throw down();
    }
    return { invoiceId: invoice_id.toLowerCase(), allocationId: allocation_id.toLowerCase(), liablePartyId: liable_party_id.toLowerCase(), amount, currency, status,
      invoiceNumber: typeof invoice_number === "string" ? invoice_number : null,
      syntheticTest: synthetic_test === true,
      dueAt: typeof due_at === "string" ? new Date(due_at).toISOString() : null,
      restrictionPaused: typeof restriction_paused === "boolean" ? restriction_paused : null,
      feeAccountText: account ? { text: account.text as string, test: account.test as boolean } : null,
    };
  },
};
