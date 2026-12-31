import type { NextApiRequest, NextApiResponse } from "next";
import { legalDocumentRequest } from "../../../lib/legal-documents";

/** A whole document in two languages; identity-service has the same limit. */
export const config = { api: { bodyParser: { sizeLimit: "1mb" } } };

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  return legalDocumentRequest(req, res);
}
