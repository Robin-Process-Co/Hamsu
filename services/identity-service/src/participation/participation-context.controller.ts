import { Controller, Get, Header, Param, ParseUUIDPipe, Req } from "@nestjs/common";
import { ApiBearerAuth, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import type { Request } from "express";
import { logInfo } from "@hamsu/shared";
import { ParticipationContextService } from "./participation-context.service";
import { requireParticipationCaller } from "./service-caller";

const role = {
  type: "object", required: ["allowed", "reasons"],
  properties: { allowed: { type: "boolean" }, reasons: { type: "array", items: { type: "string" } } },
};

/** Internal contract for the market services (Decision D-172). Kong does not route `internal/`. */
@ApiTags("identity-participation-context")
@ApiBearerAuth("mainService")
@Controller()
export class ParticipationContextController {
  constructor(private readonly contexts: ParticipationContextService) {}

  @Get("internal/identity/participation-context/:userAccountId")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Who an account acts for, and whether that party may take part now",
    description:
      "partyId is the canonical trading party and is not a permission: only organizer.allowed and participant.allowed are. " +
      "It is null when identity, membership or authority cannot be established. Read it for every decision and never cache it.",
  })
  @ApiOkResponse({
    schema: {
      type: "object",
      required: ["contractVersion", "userAccountId", "accountActive", "partyType", "partyId", "organizationId", "representative", "verified", "organizer", "participant"],
      properties: {
        contractVersion: { type: "integer", enum: [1] },
        userAccountId: { type: "string", format: "uuid" },
        accountActive: { type: "boolean" },
        partyType: { type: "string", enum: ["natural_person", "legal_entity"] },
        partyId: { type: "string", format: "uuid", nullable: true },
        organizationId: { type: "string", format: "uuid", nullable: true },
        representative: { type: "object", required: ["required", "authorized"], properties: { required: { type: "boolean" }, authorized: { type: "boolean" } } },
        verified: { type: "boolean" },
        organizer: role,
        participant: role,
      },
    },
  })
  @ApiUnauthorizedResponse({ description: "SERVICE_TOKEN_REJECTED" })
  @ApiForbiddenResponse({ description: "SERVICE_CLIENT_REJECTED" })
  @ApiNotFoundResponse({ description: "ACCOUNT_NOT_FOUND" })
  @ApiServiceUnavailableResponse({ description: "PARTICIPATION_CALLER_UNCONFIGURED, SERVICE_KEYS_UNAVAILABLE" })
  async read(@Req() req: Request, @Param("userAccountId", ParseUUIDPipe) userAccountId: string) {
    const caller = await requireParticipationCaller(req.headers.authorization);
    const context = await this.contexts.forAccount(userAccountId);
    logInfo("identity-service", "participation_context_read", {
      caller, partyResolved: context.partyId !== null, participantAllowed: context.participant.allowed,
    });
    return context;
  }
}
