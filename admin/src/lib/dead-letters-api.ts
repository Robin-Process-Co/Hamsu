import type { NextApiRequest, NextApiResponse } from "next";
import { forwardForSuperAdmin, requireSuperAdmin } from "./finance-super-admin";
import { isMarketUuid, marketObject, type MarketService } from "./market-admin-policy";
import { dispatchMarketCommand } from "./market-command-client";

/**
 * Dead letters of a marketplace service and their replay (D-208, runbook 3.4). The Super Admin only
 * (`finance-super-admin.ts`); the service checks the same from the operator's own token, and decides alone what
 * may be replayed. The panel names one message and a reason, and later confirms; it never sees an event's content.
 */
const LIST = "admin.marketplace.dead_letter.list";
const COMMANDS = "admin.marketplace.dead_letter.commands";
const REQUEST = "admin.marketplace.dead_letter.request";
const CONFIRM = "admin.marketplace.dead_letter.confirm";

/** The services that answer these routes. Another one is added with its own part. */
const SERVICES: readonly MarketService[] = ["opportunity"];
const serviceOf = (value: unknown): MarketService | null => SERVICES.find((service) => service === value) ?? null;

/** States to the service what was checked here. It is not a permission key: nobody can be granted it. */
const permission = "super_admin";
const badInput = (res: NextApiResponse, message: string) => res.status(400).json({ code: "VALIDATION", message });

async function read(req: NextApiRequest, res: NextApiResponse, command: string, path: string): Promise<void> {
  const session = await requireSuperAdmin(req, res, command, "GET", "dead_letter");
  if (!session) return;
  const service = serviceOf(req.query.service);
  if (!service) return void badInput(res, "service is not one of the services with dead letters");
  await forwardForSuperAdmin(req, res, session, {
    command, target: "dead_letter", detail: { service },
    call: (requestId) => dispatchMarketCommand({ service, method: "GET", path, session, sensitive: false, permission, requestId }),
  });
}

/** GET /api/marketplace/dead-letters?service=: what stands in the dead-letter queue now. */
export const handleDeadLetters = (req: NextApiRequest, res: NextApiResponse) => read(req, res, LIST, "/dead-letters");

/** GET: the newest requests. POST { eventId, sha256, reason }: step 1, which applies nothing. */
export async function handleDeadLetterCommands(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  if (req.method !== "POST") return read(req, res, COMMANDS, "/dead-letters/commands");
  const session = await requireSuperAdmin(req, res, REQUEST, "POST", "dead_letter");
  if (!session) return;
  const service = serviceOf(req.query.service);
  const body = marketObject(req.body);
  if (!service || !body || !isMarketUuid(body.eventId)) return void badInput(res, "A service, an event id and a JSON body are required");
  const { eventId, sha256, reason } = body;
  await forwardForSuperAdmin(req, res, session, {
    // The reason stands in the service's own record, not twice.
    command: REQUEST, target: String(eventId).toLowerCase(), detail: { service },
    call: (requestId) => dispatchMarketCommand({ service, method: "POST", path: "/dead-letters/commands", session, sensitive: true, permission, body: { eventId, sha256, reason }, requestId }),
  });
}

/** POST: step 2. The same person confirms, and the service applies the event once. */
export async function handleDeadLetterConfirm(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const id = isMarketUuid(req.query.commandId) ? req.query.commandId.toLowerCase() : null;
  const session = await requireSuperAdmin(req, res, CONFIRM, "POST", id ?? "dead_letter");
  if (!session) return;
  const service = serviceOf(req.query.service);
  if (!service || !id) return void badInput(res, "A service and a request id are required");
  await forwardForSuperAdmin(req, res, session, {
    command: CONFIRM, target: id, detail: { service },
    call: (requestId) => dispatchMarketCommand({ service, method: "POST", path: `/dead-letters/commands/${id}/confirm`, session, sensitive: true, permission, body: {}, requestId }),
  });
}
