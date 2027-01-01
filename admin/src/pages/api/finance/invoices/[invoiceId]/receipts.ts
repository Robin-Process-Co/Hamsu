import type { NextApiRequest, NextApiResponse } from "next";
import { handleInvoiceReceipts } from "../../../../../lib/receipt-api";

/** The receipts of one invoice with their review record (`invoice:view`). */
export default function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  return handleInvoiceReceipts(req, res);
}
