import type { NextApiRequest, NextApiResponse } from "next";
import { identityTestRequest } from "../../../../lib/identity-tests";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  return identityTestRequest(req, res);
}
