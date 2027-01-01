import type { NextApiRequest, NextApiResponse } from "next";
import { handleDeadLetterCommands } from "../../../../../lib/dead-letters-api";

/** Lists replay requests, or asks for the replay of one message. Singleton Super Admin only. */
export default function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  return handleDeadLetterCommands(req, res);
}
