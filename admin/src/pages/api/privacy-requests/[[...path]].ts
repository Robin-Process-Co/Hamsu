import type { NextApiRequest, NextApiResponse } from "next";
import { privacyRequest } from "../../../lib/privacy-requests";

/** Requests of people about their own data (D-350). Super Admin only. */
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  return privacyRequest(req, res);
}
