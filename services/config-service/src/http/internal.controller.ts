import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from "@nestjs/swagger";
import { requireAdminCaller, requireReader, type ConfigPermission } from "../infra/auth";
import { DomainError, badRequest } from "../infra/errors";
import { CONSUMER_SERVICES, SETTINGS } from "../config/registry";
import { acknowledge, consumerStatus, currentSnapshot, getVersion, listVersions, publicationOutcome, publish, validateChanges } from "../config/store";

type HeaderBag = Record<string, string | string[] | undefined>;
const one = (headers: HeaderBag, name: string) => {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
};
const VIEW = ["config:view"] as const;
const admin = (headers: HeaderBag, accepted: readonly ConfigPermission[]) =>
  requireAdminCaller(
    {
      authorization: one(headers, "authorization"), operatorToken: one(headers, "x-admin-operator-token"),
      // Not an input (Decision D-161). Read only to refuse a request that states another operator.
      statedOperatorId: one(headers, "x-admin-operator-id"), permission: one(headers, "x-admin-permission"),
      statedSuperAdmin: one(headers, "x-admin-super-admin"),
    },
    accepted,
  );

function object(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw badRequest("VALIDATION_FAILED", "A JSON object is required");
  return body as Record<string, unknown>;
}

/**
 * Admin commands of config-service (Decisions D-153, D-161). Internal network only: Kong
 * routes nothing under `/internal`. Every command carries the command client's service token
 * and the operator's own token; the operator is that token's subject and is never stated by
 * the caller. The Admin backend checks the `config:*` permission and names it; this service
 * checks that it is the one the route needs. No key implies another: a read needs
 * `config:view`, validation a working key, publication `config:publish` (Decision D-154).
 * Publication is a sensitive command: its operator token is accepted once.
 */
@ApiTags("internal-config-admin")
@ApiBearerAuth("bearer")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from token exchange (D-161). The operator is its subject." })
@ApiHeader({ name: "x-admin-permission", required: true })
@Controller("internal/config")
export class AdminConfigController {
  @Get("registry")
  @ApiOperation({ summary: "Typed registry of settings: type, unit, limits, dependencies, consumers, decisions" })
  async registry(@Headers() headers: HeaderBag) {
    await admin(headers, VIEW);
    return { settings: SETTINGS, consumers: CONSUMER_SERVICES };
  }

  @Get("current")
  @ApiOperation({ summary: "Current published snapshot" })
  async current(@Headers() headers: HeaderBag) {
    // A publisher reads the version the publication is built on.
    await admin(headers, ["config:view", "config:publish"]);
    return currentSnapshot();
  }

  @Get("versions")
  @ApiOperation({ summary: "Published versions, newest first" })
  async versions(@Headers() headers: HeaderBag, @Query("limit") limit?: string, @Query("before") before?: string) {
    await admin(headers, VIEW);
    const b = before === undefined ? undefined : Number(before);
    if (b !== undefined && !Number.isSafeInteger(b)) throw badRequest("VALIDATION_FAILED", "before must be a version number");
    return { items: await listVersions(Number(limit) || 20, b) };
  }

  @Get("versions/:versionNo")
  @ApiOperation({ summary: "One published version with its entries, changes and approval evidence" })
  async version(@Headers() headers: HeaderBag, @Param("versionNo") versionNo: string) {
    await admin(headers, VIEW);
    const n = Number(versionNo);
    if (!Number.isSafeInteger(n) || n < 1) throw badRequest("VALIDATION_FAILED", "versionNo must be a version number");
    return getVersion(n);
  }

  @Get("consumers")
  @ApiOperation({ summary: "Version each consumer service last reported as applied" })
  async consumers(@Headers() headers: HeaderBag) {
    await admin(headers, VIEW);
    return { currentVersionNo: (await currentSnapshot()).versionNo, consumers: await consumerStatus() };
  }

  @Post("validate")
  @HttpCode(200)
  @ApiOperation({ summary: "Checks proposed values against the registry and the current snapshot; writes nothing" })
  async validate(@Headers() headers: HeaderBag, @Body() body: unknown) {
    await admin(headers, ["config:manage", "config:approve", "config:publish"]);
    return validateChanges(object(body).changes);
  }

  @Get("publications/:publicationId")
  @ApiOperation({
    summary: "Outcome of a publication by its id (needs config:publish)",
    description: "200 with the version that id created, or 404 PUBLICATION_NOT_FOUND when no version carries it. For a publisher whose answer was lost.",
  })
  async publicationOutcome(@Headers() headers: HeaderBag, @Param("publicationId") publicationId: string) {
    await admin(headers, ["config:publish"]);
    const found = await publicationOutcome(publicationId);
    if (!found) throw new DomainError("PUBLICATION_NOT_FOUND", "No version was published under this id", 404);
    return found;
  }

  @Post("publications")
  @HttpCode(200)
  @ApiOperation({
    summary: "Publishes approved changes as a new immutable version (needs config:publish)",
    description: "403 SELF_APPROVAL_REJECTED when an approver wrote or edited the change, except the Super Admin who approved and publishes it (D-193, D-199). The version records for each change whether the approval was `self` or `independent`.",
  })
  async publish(@Headers() headers: HeaderBag, @Body() body: unknown) {
    const caller = await admin(headers, ["config:publish"]);
    return publish(object(body), caller.operatorId, {
      tokenId: caller.tokenId, tokenExpiresAt: caller.tokenExpiresAt, sessionId: caller.sessionId, clientId: caller.clientId,
      permission: caller.permission, superAdmin: caller.superAdmin, requestId: one(headers, "x-request-id") ?? null,
    });
  }
}

/**
 * Synchronization API for consumer services (Decisions D-104, D-116, D-153). Internal
 * network only. A consumer receives only the settings the registry assigns to it.
 */
@ApiTags("internal-config-sync")
@ApiBearerAuth("bearer")
@Controller("internal/config/sync")
export class SyncController {
  @Get("current")
  @ApiOperation({ summary: "Current published snapshot for the calling consumer; version 0 when nothing is published" })
  async current(@Headers() headers: HeaderBag) {
    const consumer = await requireReader(one(headers, "authorization"));
    return currentSnapshot(consumer);
  }

  @Post("ack")
  @HttpCode(204)
  @ApiOperation({ summary: "Reports the version the calling consumer has applied" })
  async ack(@Headers() headers: HeaderBag, @Body() body: unknown) {
    const consumer = await requireReader(one(headers, "authorization"));
    await acknowledge(consumer, object(body));
  }
}
