import { Controller, Get, Header, Param, ParseUUIDPipe, Query, Req } from "@nestjs/common";
import { ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiServiceUnavailableResponse, ApiTags, ApiUnauthorizedResponse } from "@nestjs/swagger";
import type { Request } from "express";
import { logInfo } from "@hamsu/shared";
import { resolveRecordedParty } from "./identity-resolution";
import { ParticipationContextService } from "./participation-context.service";
import { PartyRecipientsService } from "./party-recipients";
import { PartyDisclosureService } from "./party-disclosure";
import { partyRestrictionSnapshot } from "./party-restriction";
import { PartyStandingService } from "./party-standing";
import { isTestParty } from "./synthetic-account";
import { requireParticipationCaller, requirePartyRecipientsCaller, requirePartyRestrictionCaller, requirePartyStandingCaller } from "./service-caller";

const role = {
  type: "object", required: ["allowed", "reasons"],
  properties: { allowed: { type: "boolean" }, reasons: { type: "array", items: { type: "string" } } },
};

/** Internal contract for the market services (Decision D-172). Kong does not route `internal/`. */
@ApiTags("identity-participation-context")
@ApiBearerAuth("mainService")
@Controller()
export class ParticipationContextController {
  constructor(private readonly contexts: ParticipationContextService, private readonly recipients: PartyRecipientsService,
    private readonly standings: PartyStandingService, private readonly disclosures: PartyDisclosureService) {}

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
      required: ["contractVersion", "userAccountId", "accountActive", "partyType", "partyId", "organizationId", "representative", "verified", "syntheticTest", "organizer", "participant"],
      properties: {
        contractVersion: { type: "integer", enum: [1] },
        userAccountId: { type: "string", format: "uuid" },
        accountActive: { type: "boolean" },
        partyType: { type: "string", enum: ["natural_person", "legal_entity"] },
        partyId: { type: "string", format: "uuid", nullable: true },
        organizationId: { type: "string", format: "uuid", nullable: true },
        representative: { type: "object", required: ["required", "authorized"], properties: { required: { type: "boolean" }, authorized: { type: "boolean" } } },
        verified: { type: "boolean" },
        syntheticTest: { type: "boolean", description: "A listed test account on Stage; false everywhere else (D-299, D-362)" },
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

  @Get("internal/identity/party-test-standing/:partyId")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Whether the person behind a party is a listed test account now",
    description:
      "For commands that name a party and may touch test data only (D-362). Only `true` lets such a command go on; false, any other answer and no answer stop it. " +
      "An unknown party is false. It says nothing about verification or permission. Read it for every command and never cache it.",
  })
  @ApiOkResponse({
    schema: {
      type: "object",
      required: ["contractVersion", "partyId", "syntheticTest"],
      properties: {
        contractVersion: { type: "integer", enum: [1] },
        partyId: { type: "string", format: "uuid" },
        syntheticTest: { type: "boolean", description: "Never true outside Stage" },
      },
    },
  })
  @ApiUnauthorizedResponse({ description: "SERVICE_TOKEN_REJECTED" })
  @ApiForbiddenResponse({ description: "SERVICE_CLIENT_REJECTED" })
  @ApiServiceUnavailableResponse({ description: "PARTICIPATION_CALLER_UNCONFIGURED, SERVICE_KEYS_UNAVAILABLE" })
  async testStanding(@Req() req: Request, @Param("partyId", ParseUUIDPipe) partyId: string) {
    const caller = await requireParticipationCaller(req.headers.authorization);
    const syntheticTest = await isTestParty(partyId);
    logInfo("identity-service", "party_test_standing_read", { caller, syntheticTest });
    return { contractVersion: 1, partyId: partyId.toLowerCase(), syntheticTest };
  }

  @Get("internal/identity/trading-party-resolution/:recordedId")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "The canonical trading party for an id that a service recorded earlier",
    description:
      "Exactly one answer per id. partyId is the final party, never an intermediate one. An id without an approved mapping, " +
      "known or not, is `unmapped` and must not be replaced by a guess. The answer grants nothing.",
  })
  @ApiOkResponse({
    schema: {
      type: "object",
      required: ["contractVersion", "recordedId", "status", "partyId", "reason", "steps"],
      properties: {
        contractVersion: { type: "integer", enum: [1] },
        recordedId: { type: "string", format: "uuid" },
        status: { type: "string", enum: ["canonical", "mapped", "unmapped"] },
        partyId: { type: "string", format: "uuid", nullable: true },
        reason: { type: "string", enum: ["NO_APPROVED_MAPPING"], nullable: true },
        steps: {
          type: "array",
          items: {
            type: "object", required: ["mappingId", "kind", "partyId", "effectiveAt"],
            properties: {
              mappingId: { type: "string", format: "uuid" },
              kind: { type: "string", enum: ["party_join"] },
              partyId: { type: "string", format: "uuid" },
              effectiveAt: { type: "string", format: "date-time" },
            },
          },
        },
      },
    },
  })
  @ApiUnauthorizedResponse({ description: "SERVICE_TOKEN_REJECTED" })
  @ApiForbiddenResponse({ description: "SERVICE_CLIENT_REJECTED" })
  @ApiServiceUnavailableResponse({ description: "PARTICIPATION_CALLER_UNCONFIGURED, SERVICE_KEYS_UNAVAILABLE" })
  async resolve(@Req() req: Request, @Param("recordedId", ParseUUIDPipe) recordedId: string) {
    const caller = await requireParticipationCaller(req.headers.authorization);
    const resolution = await resolveRecordedParty(recordedId);
    logInfo("identity-service", "trading_party_resolution_read", { caller, status: resolution.status });
    return resolution;
  }

  @Get("internal/identity/party-recipients/:partyId")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "The accounts that are told what concerns a trading party",
    description:
      "For notification-service only. Account ids and nothing else; accounts of a restricted party are included, closed ones are not. " +
      "An unknown id answers with an empty list. Being listed grants nothing. Read it for every notice and never cache it.",
  })
  @ApiOkResponse({
    schema: {
      type: "object",
      required: ["contractVersion", "partyId", "accounts"],
      properties: {
        contractVersion: { type: "integer", enum: [1] },
        partyId: { type: "string", format: "uuid", description: "The id that was asked for" },
        accounts: {
          type: "array",
          items: { type: "object", required: ["userAccountId"], properties: { userAccountId: { type: "string", format: "uuid" } } },
        },
      },
    },
  })
  @ApiUnauthorizedResponse({ description: "SERVICE_TOKEN_REJECTED" })
  @ApiForbiddenResponse({ description: "SERVICE_CLIENT_REJECTED" })
  @ApiServiceUnavailableResponse({ description: "PARTICIPATION_CALLER_UNCONFIGURED, SERVICE_KEYS_UNAVAILABLE" })
  async partyRecipients(@Req() req: Request, @Param("partyId", ParseUUIDPipe) partyId: string) {
    const caller = await requirePartyRecipientsCaller(req.headers.authorization);
    const answer = await this.recipients.forParty(partyId);
    logInfo("identity-service", "party_recipients_read", { caller, accounts: answer.accounts.length });
    return answer;
  }

  @Get("internal/identity/party-standing/:partyId")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Whether a party is verified and nothing holds it",
    description:
      "For competition-service only, before it establishes a transaction that both sides confirmed. It says nothing about who acts for the party. " +
      "Only `clear` lets the establishment go on; `held`, any other answer and no answer hold it. Read it each time and never cache it.",
  })
  @ApiOkResponse({
    schema: {
      type: "object",
      required: ["contractVersion", "partyId", "standing", "reasons"],
      properties: {
        contractVersion: { type: "integer", enum: [1] },
        partyId: { type: "string", format: "uuid" },
        standing: { type: "string", enum: ["clear", "held"] },
        reasons: { type: "array", items: { type: "string" }, description: "Empty exactly when `clear`" },
      },
    },
  })
  @ApiUnauthorizedResponse({ description: "SERVICE_TOKEN_REJECTED" })
  @ApiForbiddenResponse({ description: "SERVICE_CLIENT_REJECTED" })
  @ApiNotFoundResponse({ description: "PARTY_NOT_FOUND" })
  @ApiServiceUnavailableResponse({ description: "PARTICIPATION_CALLER_UNCONFIGURED, SERVICE_KEYS_UNAVAILABLE" })
  async standing(@Req() req: Request, @Param("partyId", ParseUUIDPipe) partyId: string) {
    const caller = await requirePartyStandingCaller(req.headers.authorization);
    const answer = await this.standings.forParty(partyId);
    logInfo("identity-service", "party_standing_read", { caller, standing: answer.standing, reasons: answer.reasons });
    return answer;
  }

  @Get("internal/identity/party-disclosure/:partyId")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Name and verified contact of a party for the other side of an established transaction",
    description:
      "For competition-service only, which decides before the call that the disclosure is allowed. Every answer leaves a permanent record " +
      "of who asked, for which allocation and about whom. The representative is the one active at the time of the read. A null contact_mobile " +
      "means that no number is verified. Read it each time and never store it.",
  })
  @ApiQuery({ name: "opportunity_id", format: "uuid" })
  @ApiQuery({ name: "allocation_id", format: "uuid" })
  @ApiQuery({ name: "asking_party_id", format: "uuid", description: "The party that will see the answer" })
  @ApiOkResponse({
    schema: {
      type: "object",
      required: ["party_id", "party_kind", "name", "company_name", "representative_name", "contact_mobile", "synthetic_test"],
      properties: {
        party_id: { type: "string", format: "uuid", description: "The id that was asked for" },
        party_kind: { type: "string", enum: ["person", "company"] },
        name: { type: "string", nullable: true, description: "Of a person; null for a company" },
        company_name: { type: "string", nullable: true, description: "Null for a person" },
        representative_name: { type: "string", nullable: true, description: "Null for a person and for a company without a representative now" },
        contact_mobile: { type: "string", nullable: true, description: "E.164" },
        synthetic_test: { type: "boolean", description: "A test account of Test/Stage (D-362); to be shown to the other side" },
      },
    },
  })
  @ApiBadRequestResponse({ description: "An id is missing or no UUID; SAME_PARTY: the asking party is the party itself" })
  @ApiUnauthorizedResponse({ description: "SERVICE_TOKEN_REJECTED" })
  @ApiForbiddenResponse({ description: "SERVICE_CLIENT_REJECTED" })
  @ApiNotFoundResponse({ description: "PARTY_NOT_FOUND" })
  @ApiConflictResponse({ description: "PARTY_HOLDER_UNCLEAR" })
  @ApiServiceUnavailableResponse({ description: "PARTICIPATION_CALLER_UNCONFIGURED, SERVICE_KEYS_UNAVAILABLE" })
  async disclosure(
    @Req() req: Request, @Param("partyId", ParseUUIDPipe) partyId: string, @Query("opportunity_id", ParseUUIDPipe) opportunityId: string,
    @Query("allocation_id", ParseUUIDPipe) allocationId: string, @Query("asking_party_id", ParseUUIDPipe) askingPartyId: string,
  ) {
    const caller = await requirePartyStandingCaller(req.headers.authorization);
    const answer = await this.disclosures.read(partyId, { caller, askingPartyId, opportunityId, allocationId });
    logInfo("identity-service", "party_disclosure_read", { caller, kind: answer.party_kind });
    return answer;
  }

  @Get("internal/identity/party-restrictions/snapshot")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Every party that was ever restricted, with its current revision",
    description:
      "For competition-service and opportunity-service only. Cleared parties are included; a party that is not listed was never restricted. " +
      "Every page of one snapshot has the same snapshot_at; next_cursor goes into cursor, and only null ends the snapshot. A part of the pages is no snapshot.",
  })
  @ApiQuery({ name: "cursor", required: false, description: "next_cursor of the page before." })
  @ApiOkResponse({
    schema: {
      type: "object",
      required: ["snapshot_at", "parties", "next_cursor"],
      properties: {
        snapshot_at: { type: "string", format: "date-time" },
        parties: {
          type: "array",
          items: {
            type: "object", required: ["party_id", "restricted", "causes", "revision", "occurred_at"],
            properties: {
              party_id: { type: "string", format: "uuid" },
              restricted: { type: "boolean", description: "True exactly when causes is not empty" },
              causes: {
                type: "array",
                items: {
                  type: "object", required: ["cause", "since"],
                  properties: {
                    cause: { type: "string", enum: ["passport_expired", "verification_revoked"] },
                    since: { type: "string", format: "date-time" },
                  },
                },
              },
              revision: { type: "integer", minimum: 1 },
              occurred_at: { type: "string", format: "date-time" },
            },
          },
        },
        next_cursor: { type: "string", nullable: true },
      },
    },
  })
  @ApiBadRequestResponse({ description: "CURSOR_INVALID" })
  @ApiUnauthorizedResponse({ description: "SERVICE_TOKEN_REJECTED" })
  @ApiForbiddenResponse({ description: "SERVICE_CLIENT_REJECTED" })
  @ApiServiceUnavailableResponse({ description: "PARTICIPATION_CALLER_UNCONFIGURED, SERVICE_KEYS_UNAVAILABLE" })
  async restrictions(@Req() req: Request, @Query("cursor") cursor?: unknown) {
    const caller = await requirePartyRestrictionCaller(req.headers.authorization);
    const page = await partyRestrictionSnapshot(cursor);
    logInfo("identity-service", "party_restrictions_read", { caller, parties: page.parties.length });
    return page;
  }
}
