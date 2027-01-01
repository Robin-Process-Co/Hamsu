/** The payer's own invoices (competition-service) and receipts (contract-service), through Kong. */
import { queryString, request } from "@/lib/market/api";
import { serverOffsetMs } from "@/lib/market/time";
import type { Page } from "@/lib/market/types";
import type { OwnReceipts, PayerInvoice, PayerInvoiceDetail, PayerReceipt } from "./types";

export const financeApi = {
  listInvoices: (query: { outstanding?: boolean; cursor?: string | null; limit?: number }) =>
    request<Page<PayerInvoice>>(`/api/v1/invoices${queryString({ ...query, outstanding: query.outstanding === undefined ? null : String(query.outstanding) })}`),
  getInvoice: (invoiceId: string) => request<PayerInvoiceDetail>(`/api/v1/invoices/${invoiceId}`),
  /** The answer states a deadline but no time of its own, so the time of the answer itself is kept with it. */
  listReceipts: async (invoiceId: string): Promise<OwnReceipts> => {
    let offsetMs: number | null = null;
    const answer = await request<OwnReceipts>(`/api/v1/payments/invoices/${invoiceId}/receipts`, {
      onHeaders: (headers) => {
        const offset = serverOffsetMs(headers.get("date") ?? "", Date.now());
        offsetMs = Number.isNaN(offset) ? null : offset;
      },
    });
    return { ...answer, offsetMs };
  },
  /** The file is the body. Its name and the bank reference travel in headers, never in the address, so no access log holds them. */
  sendReceipt: (invoiceId: string, input: { file: File; contentType: string; reference: string }, idempotencyKey: string) =>
    request<PayerReceipt>(`/api/v1/payments/invoices/${invoiceId}/receipts`, {
      method: "POST",
      idempotencyKey,
      file: {
        blob: input.file,
        contentType: input.contentType,
        headers: {
          "X-File-Name": encodeURIComponent(input.file.name),
          ...(input.reference ? { "X-Transaction-Reference": encodeURIComponent(input.reference) } : {}),
        },
      },
      tooLargeCode: "DOCUMENT_TOO_LARGE",
    }),
};
