import type { NextApiRequest, NextApiResponse } from "next";
import { handleInvoicePaymentState } from "../../../../../lib/receipt-api";

/** The invoice as its owner states it now, beside the recorded confirmations (`invoice:view`). */
export default function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  return handleInvoicePaymentState(req, res);
}
