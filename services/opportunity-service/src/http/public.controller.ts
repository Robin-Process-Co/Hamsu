import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Query, Res } from "@nestjs/common";
import { ApiBody, ApiCookieAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { badRequest, requireUuid } from "../infra/errors";
import { fingerprint, idempotencyTtlSeconds, redisIdempotencyStore, runIdempotent } from "../infra/idempotency";
import { requireOrganizer, requireLeaving, requireViewer } from "../infra/identity";
import { createDraft, parseIfMatch, submitDraft, updateDraft } from "../opportunity/drafts";
import { cancelByOrganizer } from "../opportunity/lifecycle";
import { getOpportunity, listMarketplace, listMine } from "../opportunity/queries";
import { CancelDto, ErrorDto, OpportunityDraftDto } from "./dto";

type HeaderBag = Record<string, string | string[] | undefined>;

function plainObject(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw badRequest("VALIDATION_FAILED", "A JSON object is required");
  return body as Record<string, unknown>;
}

function idempotencyKey(headers: HeaderBag): string {
  const raw = headers["idempotency-key"];
  const key = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? "";
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(key)) {
    throw badRequest("IDEMPOTENCY_KEY_REQUIRED", "A valid Idempotency-Key header is required");
  }
  return key;
}

@ApiTags("opportunities")
@ApiCookieAuth()
@Controller("api/v1/opportunities")
export class OpportunitiesController {
  @Get()
  @ApiOperation({
    summary: "Marketplace list (M02): published and active opportunities",
    description:
      "Filters: state, mode, currency, q. Sort: newest | ending_soon | starting_soon. Cursor pagination. " +
      "DRAFT transport: the Main session is resolved through identity-service (architecture.md §6).",
  })
  async list(
    @Headers() headers: HeaderBag,
    @Query("limit") limit?: string,
    @Query("cursor") cursor?: string,
    @Query("sort") sort?: string,
    @Query("state") state?: string,
    @Query("mode") mode?: string,
    @Query("currency") currency?: string,
    @Query("q") q?: string,
  ) {
    const { viewer } = await requireViewer(headers);
    return listMarketplace(viewer.partyId, { limit, cursor, sort, state, mode, currency, q });
  }

  @Get("mine")
  @ApiOperation({ summary: "The organizer's own opportunities in every state (M03)" })
  async mine(
    @Headers() headers: HeaderBag,
    @Query("limit") limit?: string,
    @Query("cursor") cursor?: string,
    @Query("state") state?: string,
  ) {
    const { viewer } = await requireViewer(headers);
    return listMine(viewer.partyId, { limit, cursor, state });
  }

  @Get(":id")
  @ApiOperation({ summary: "Opportunity detail; drafts are visible to their organizer only" })
  @ApiResponse({ status: 404, type: ErrorDto })
  async detail(@Headers() headers: HeaderBag, @Param("id") id: string) {
    const { viewer } = await requireViewer(headers);
    return getOpportunity(requireUuid(id, "id"), viewer.partyId);
  }

  @Post()
  @ApiOperation({ summary: "Create a draft" })
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiBody({ type: OpportunityDraftDto })
  @ApiResponse({ status: 403, type: ErrorDto, description: "Organizer role not allowed (eligibility, Under Review, debt)" })
  @ApiResponse({
    status: 422, type: ErrorDto,
    description: "QUANTITY_NOT_ON_STEP: a quantity is not an exact multiple of the quantity step (Decision D-235); "
      + "`details.problems` lists each field, nothing is stored and nothing is rounded. Also CURRENCY_NOT_ALLOWED and CONSTRAINT_VIOLATED.",
  })
  async create(@Headers() headers: HeaderBag, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const actor = await requireOrganizer(headers);
    const input = plainObject(body);
    const outcome = await runIdempotent(
      redisIdempotencyStore,
      {
        operation: "opportunity_create",
        scope: actor.partyId,
        key: idempotencyKey(headers),
        fingerprint: fingerprint({ party: actor.partyId, input }),
        ttlSeconds: idempotencyTtlSeconds("opportunity_create"),
      },
      async () => ({ status: 201, body: await createDraft(actor, input) }),
    );
    res.status(outcome.response.status);
    if (outcome.replayed) res.setHeader("Idempotency-Replayed", "true");
    return outcome.response.body;
  }

  @Patch(":id")
  @ApiOperation({ summary: "Edit a draft (optimistic concurrency)" })
  @ApiHeader({ name: "If-Match", required: true, description: "The draft's rowVersion" })
  @ApiBody({ type: OpportunityDraftDto })
  @ApiResponse({ status: 409, type: ErrorDto, description: "VERSION_CONFLICT or NOT_EDITABLE" })
  @ApiResponse({
    status: 422, type: ErrorDto,
    description: "QUANTITY_NOT_ON_STEP: a quantity is not an exact multiple of the quantity step (Decision D-235); "
      + "`details.problems` lists each field, nothing is stored and nothing is rounded. Also CURRENCY_NOT_ALLOWED and CONSTRAINT_VIOLATED.",
  })
  async update(@Headers() headers: HeaderBag, @Param("id") id: string, @Body() body: unknown) {
    const actor = await requireOrganizer(headers);
    return updateDraft(actor, requireUuid(id, "id"), parseIfMatch(headers["if-match"]), plainObject(body));
  }

  @Post(":id/submit")
  @HttpCode(200)
  @ApiOperation({ summary: "Submit a draft for approval (lead time D-022 / D-052)" })
  @ApiHeader({ name: "If-Match", required: true })
  @ApiResponse({ status: 422, type: ErrorDto, description: "DRAFT_INCOMPLETE, START_TOO_SOON, DURATION_OUT_OF_RANGE, COMPETITION_ENDS_AFTER_DELIVERY_START" })
  async submit(@Headers() headers: HeaderBag, @Param("id") id: string) {
    const actor = await requireOrganizer(headers);
    return submitDraft(actor, requireUuid(id, "id"), parseIfMatch(headers["if-match"]));
  }

  @Post(":id/cancel")
  @HttpCode(200)
  @ApiOperation({
    summary: "Organizer cancellation (D-024)",
    description: "Draft: free. Published / Active: reason required, penalty recorded, participants notified.",
  })
  async cancel(@Headers() headers: HeaderBag, @Param("id") id: string, @Body() body: CancelDto) {
    // Cancelling one's own opportunity stays possible when new organizing is blocked for this account.
    const actor = await requireLeaving(headers);
    return cancelByOrganizer(actor, requireUuid(id, "id"), body?.reason);
  }
}
