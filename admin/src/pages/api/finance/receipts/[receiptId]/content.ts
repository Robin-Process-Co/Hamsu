import type { NextApiRequest, NextApiResponse } from "next";
import { handleReceiptContent } from "../../../../../lib/receipt-api";

/** The stored file of one receipt (`invoice:view`), audited before it is served. */
export default function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  return handleReceiptContent(req, res);
}

/** A receipt may be larger than the size above which Next.js warns. */
export const config = { api: { responseLimit: false } };
