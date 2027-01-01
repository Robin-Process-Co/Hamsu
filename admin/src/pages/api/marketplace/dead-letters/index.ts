import type { NextApiRequest, NextApiResponse } from "next";
import { handleDeadLetters } from "../../../../lib/dead-letters-api";

/** What stands in the dead-letter queue of a service. Singleton Super Admin only. */
export default function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  return handleDeadLetters(req, res);
}
