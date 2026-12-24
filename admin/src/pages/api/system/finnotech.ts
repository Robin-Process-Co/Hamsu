import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "../../../lib/admin-audit";
import { guardFinnotechRequest } from "../../../lib/finnotech-api-guard";
import { withFinnotechReadiness } from "../../../lib/finnotech-readiness";
import {
  FINNOTECH_SERVICE_KEYS,
  getFinnotechPublicSettings,
  publicFinnotechError,
  updateFinnotechSettings,
  type FinnotechEnvironment,
  type FinnotechServiceKey,
} from "../../../lib/finnotech-settings";
import { clearFinnotechTokenCache } from "../../../lib/finnotech-token";

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * Finnotech connection settings (D-139, TASK 11B). Gated by `finnotech:manage` through
 * guardFinnotechRequest. Confidential values (client secret, access token, refresh token) are
 * write-only and live in Vault; responses never include them or the raw caller national ID.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET" && req.method !== "PUT") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  const actor = await guardFinnotechRequest(req, res, { mutation: req.method === "PUT" });
  if (!actor) return;

  if (req.method === "GET") {
    try {
      res.status(200).json(await withFinnotechReadiness(await getFinnotechPublicSettings()));
    } catch (err) {
      const pub = publicFinnotechError(err);
      res.status(pub.status).json({ code: pub.code, message: pub.message });
    }
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const servicesIn = (body.services || {}) as Partial<Record<FinnotechServiceKey, unknown>>;
  const services = {} as Record<FinnotechServiceKey, boolean>;
  for (const key of FINNOTECH_SERVICE_KEYS) services[key] = servicesIn[key] === true;
  const environment = body.environment;
  try {
    const updated = await updateFinnotechSettings({
      actorId: actor.actorId,
      ipAddress: actor.ipAddress,
      authMode: body.authMode === "direct_token" || body.authMode === "client_credentials" ? body.authMode : undefined,
      clientCredentialsFallback:
        typeof body.clientCredentialsFallback === "boolean" ? body.clientCredentialsFallback : undefined,
      clientId: String(body.clientId ?? ""),
      nid: optionalString(body.nid),
      environment:
        environment === "production" || environment === "sandbox" ? (environment as FinnotechEnvironment) : "",
      host: optionalString(body.host),
      secret: optionalString(body.secret),
      accessToken: optionalString(body.accessToken),
      refreshToken: optionalString(body.refreshToken),
      smsFrom: optionalString(body.smsFrom),
      templateId: optionalString(body.templateId),
      services,
      expectedVersion: typeof body.configVersion === "number" ? body.configVersion : undefined,
      replaceCredentials: body.replaceCredentials === true,
    });
    clearFinnotechTokenCache();
    // The change is stored; a failed read afterwards must not deny it.
    const view = await withFinnotechReadiness(updated).catch(() => {
      throw new Error("VAULT_WRITE_UNCONFIRMED");
    });
    res.status(200).json(view);
  } catch (err) {
    const pub = publicFinnotechError(err);
    await writeAdminAudit({
      adminActorId: actor.actorId,
      action: "admin.finnotech.update",
      status: pub.code === "VAULT_WRITE_UNCONFIRMED" || pub.code === "FINNOTECH_UPDATE_FAILED" ? "incomplete" : "failure",
      targetResourceId: "finnotech:default",
      ipAddress: actor.ipAddress,
      detail: { reason: pub.code },
    }).catch(() => undefined);
    res.status(pub.status).json({ code: pub.code, message: pub.message });
  }
}
