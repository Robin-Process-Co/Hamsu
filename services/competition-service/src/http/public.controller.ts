import {
  Body, Controller, Delete, Get, Headers, HttpCode, MessageEvent, Param, Post, Put, Query, Res, Sse,
} from "@nestjs/common";
import { ApiCookieAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { Observable } from "rxjs";
import { configureAutoBid, stopAutoBid } from "../competition/autobid";
import {
  confirmAsOrganizer, confirmAsParticipant, getOrganizerConfirmation, getParticipantConfirmation, requestOrganizerCode, requestParticipantCode,
} from "../competition/result-confirmation";
import { submitOffer, withdrawOffer } from "../competition/offers";
import {
  getCompetitionState, getMyOffer, getRanking, listAllocations, listMyOffers,
} from "../competition/queries";
import { getMyInvoice, listMyInvoices } from "../competition/invoice-reads";
import { rankingHub } from "../competition/ranking-hub";
import { badRequest, requireUuid } from "../infra/errors";
import { requireInvoiceDetailRead } from "../infra/financial-switches";
import { fingerprint, idempotencyTtlSeconds, redisIdempotencyStore, runIdempotent } from "../infra/idempotency";
import { requireLeaving, requireParticipant, requireParty, requireViewer } from "../infra/identity";
import { ConfigureAutoBidDto, ErrorDto, OpportunityRefDto, PayerInvoiceDetailDto, PayerInvoiceListDto, SubmitOfferDto } from "./dto";

type HeaderBag = Record<string, string | string[] | undefined>;

function idempotencyKey(headers: HeaderBag): string {
  const raw = headers["idempotency-key"];
  const key = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? "";
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(key)) {
    throw badRequest("IDEMPOTENCY_KEY_REQUIRED", "A valid Idempotency-Key header is required");
  }
  return key;
}

const SESSION_NOTE =
  "DRAFT transport: the Main session is resolved through identity-service. " +
  "How services receive a proven session is not decided (architecture.md §6, D-134/D-135). " +
  "Every command is refused with 403 SYNTHETIC_ACCOUNT_REQUIRED where only listed test accounts may act (D-362) and the account is not one now; reads are not.";

/** Who may confirm is identity's decision at the moment the code is used; the roles of D-138 are not asked. */
const CONFIRMATION_NOTE =
  "The code is issued and checked by identity-service; it is a security control, not a signature. A confirmation alone creates nothing: " +
  "the transaction is established when both sides have confirmed inside the window. Closed (503) until the code route is enabled.";

@ApiTags("offers")
@ApiCookieAuth()
@Controller("api/v1/offers")
export class OffersController {
  @Get()
  @ApiOperation({ summary: "The caller's offers across opportunities (M04)", description: SESSION_NOTE })
  async mine(
    @Headers() headers: HeaderBag,
    @Query("limit") limit?: string,
    @Query("cursor") cursor?: string,
    @Query("status") status?: string,
  ) {
    const { viewer } = await requireViewer(headers);
    return listMyOffers(viewer.partyId, { limit, cursor, status });
  }

  @Post()
  @ApiOperation({
    summary: "Submit the first offer or revise the current one",
    description:
      "One effective offer per participant and opportunity. Acceptance is decided on server time inside " +
      "[start_time, end_time). A rejected submission never changes the effective offer or the ranking.",
  })
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiResponse({ status: 201, description: "First offer accepted" })
  @ApiResponse({ status: 200, description: "Revision accepted" })
  @ApiResponse({ status: 409, type: ErrorDto, description: "Idempotency conflict" })
  @ApiResponse({ status: 422, type: ErrorDto, description: "Offer rejected by a competition rule" })
  async submit(@Headers() headers: HeaderBag, @Body() body: SubmitOfferDto, @Res({ passthrough: true }) res: Response) {
    const actor = await requireParticipant(headers);
    const outcome = await runIdempotent(
      redisIdempotencyStore,
      {
        operation: "offer_submit",
        scope: actor.partyId,
        key: idempotencyKey(headers),
        fingerprint: fingerprint({ party: actor.partyId, body }),
        ttlSeconds: idempotencyTtlSeconds("offer_submit"),
      },
      () => submitOffer(actor, body),
    );
    res.status(outcome.response.status);
    if (outcome.replayed) res.setHeader("Idempotency-Replayed", "true");
    return outcome.response.body;
  }

  @Post("withdraw")
  @HttpCode(200)
  @ApiOperation({ summary: "Withdraw within the announced penalty-free window" })
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiResponse({ status: 409, type: ErrorDto })
  async withdraw(@Headers() headers: HeaderBag, @Body() body: OpportunityRefDto, @Res({ passthrough: true }) res: Response) {
    const actor = await requireLeaving(headers);
    const outcome = await runIdempotent(
      redisIdempotencyStore,
      {
        operation: "offer_withdraw",
        scope: actor.partyId,
        key: idempotencyKey(headers),
        fingerprint: fingerprint({ party: actor.partyId, body }),
        ttlSeconds: idempotencyTtlSeconds("offer_withdraw"),
      },
      () => withdrawOffer(actor, body.opportunityId),
    );
    res.status(outcome.response.status);
    if (outcome.replayed) res.setHeader("Idempotency-Replayed", "true");
    return outcome.response.body;
  }

  @Put("automatic-bidding")
  @ApiOperation({
    summary: "Enable or reconfigure automatic bidding",
    description: "The next check runs one full interval after this call (Decision D-004).",
  })
  async configure(@Headers() headers: HeaderBag, @Body() body: ConfigureAutoBidDto) {
    const actor = await requireParticipant(headers);
    return configureAutoBid(actor, body);
  }

  @Delete("automatic-bidding/:opportunityId")
  @ApiOperation({ summary: "Stop automatic bidding; the current offer is kept" })
  async stop(@Headers() headers: HeaderBag, @Param("opportunityId") opportunityId: string) {
    const actor = await requireLeaving(headers);
    return stopAutoBid(actor, requireUuid(opportunityId, "opportunityId"));
  }
}

@ApiTags("competitions")
@ApiCookieAuth()
@Controller("api/v1/competitions")
export class CompetitionsController {
  @Get(":id")
  @ApiOperation({
    summary: "Competition parameters, state and server time",
    description: `${SESSION_NOTE} viewerCanParticipate and viewerParticipationReasons are feedback for the page; every offer command decides again. viewerParticipationReasons is a list of codes about the viewer's own account, empty when it can take part: OWN_COMPETITION on the organizer's own competition; otherwise, in identity's order, ACCOUNT_NOT_ACTIVE, IDENTITY_NOT_VERIFIED, TRADING_PARTY_NOT_ESTABLISHED, TRADING_PARTY_SUPERSEDED, REPRESENTATIVE_NOT_AUTHORIZED, REPRESENTED_PARTY_AMBIGUOUS, FEE_DEBT_UNKNOWN, FEE_DEBT_OVERDUE, LEGAL_TEXT_NOT_ACCEPTED, ELIGIBILITY_CHECKS_INCOMPLETE, PARTICIPATION_NOT_ACTIVATED, or RESTRICTED. RESTRICTED stands for every restriction and for any other code and names no cause. Never another party's reasons.`,
  })
  async state(@Headers() headers: HeaderBag, @Param("id") id: string) {
    const { viewer, context } = await requireViewer(headers);
    return getCompetitionState(requireUuid(id, "id"), viewer.partyId, context.participant.allowed, context.participant.reasons);
  }

  @Get(":id/ranking")
  @ApiOperation({ summary: "Anonymous ranking snapshot (alias only, Decision D-113)" })
  async ranking(@Headers() headers: HeaderBag, @Param("id") id: string) {
    const { viewer } = await requireViewer(headers);
    return getRanking(requireUuid(id, "id"), viewer.partyId);
  }

  @Sse(":id/ranking/stream")
  @ApiOperation({
    summary: "Ranking stream (SSE)",
    description: "Sends the current snapshot on connect and reconnect, then a snapshot after each committed change (D-074).",
  })
  async stream(@Headers() headers: HeaderBag, @Param("id") id: string): Promise<Observable<MessageEvent>> {
    const { viewer } = await requireViewer(headers);
    const opportunityId = requireUuid(id, "id");
    const first = await getRanking(opportunityId, viewer.partyId);
    const heartbeatMs = Number(process.env.SSE_HEARTBEAT_MS || 15000);
    return new Observable<MessageEvent>((subscriber) => {
      // The service is stopping: no stream stays open, the client reconnects to another start.
      if (rankingHub.isStopped) {
        subscriber.complete();
        return undefined;
      }
      subscriber.next({ type: "snapshot", data: first });
      let busy = false;
      let again = false;
      const push = async () => {
        if (busy) {
          again = true;
          return;
        }
        busy = true;
        try {
          do {
            again = false;
            subscriber.next({ type: "snapshot", data: await getRanking(opportunityId, viewer.partyId) });
          } while (again);
        } catch {
          // The client reconnects and resyncs from a fresh snapshot.
          subscriber.complete();
        } finally {
          busy = false;
        }
      };
      const onChanged = (changedId: string) => {
        if (changedId === opportunityId) void push();
      };
      const onResync = () => void push();
      rankingHub.on("changed", onChanged);
      rankingHub.on("resync", onResync);
      const onStopping = () => subscriber.complete();
      rankingHub.once("stopping", onStopping);
      const timer = setInterval(
        () => subscriber.next({ type: "ping", data: { serverTime: new Date().toISOString() } }),
        heartbeatMs,
      );
      return () => {
        clearInterval(timer);
        rankingHub.off("changed", onChanged);
        rankingHub.off("resync", onResync);
        rankingHub.off("stopping", onStopping);
      };
    });
  }

  @Get(":id/my-offer")
  @ApiOperation({ summary: "The caller's own offer, versions, rejections and automatic bidding" })
  async myOffer(@Headers() headers: HeaderBag, @Param("id") id: string) {
    const { viewer } = await requireViewer(headers);
    return getMyOffer(viewer.partyId, requireUuid(id, "id"));
  }

  @Get(":id/allocations")
  @ApiOperation({
    summary: "Allocation outcome",
    description: "A participant sees its own rows; the organizer sees all rows by alias. Provisional is not final.",
  })
  async allocations(@Headers() headers: HeaderBag, @Param("id") id: string) {
    const { viewer } = await requireViewer(headers);
    return listAllocations(requireUuid(id, "id"), viewer.partyId);
  }

  @Get(":id/result-confirmation")
  @ApiOperation({
    summary: "Organizer: the result to confirm and the state of every allocation (D-291)",
    description: "Only the organizer of this competition. Nothing about a participant but whether their confirmation is pending.",
  })
  async organizerConfirmation(@Headers() headers: HeaderBag, @Param("id") id: string) {
    const { viewer } = await requireViewer(headers);
    return getOrganizerConfirmation(viewer.partyId, requireUuid(id, "id"));
  }

  @Post(":id/result-confirmation/code")
  @HttpCode(200)
  @ApiOperation({ summary: "Organizer: send a one-time code for the open set of allocations (D-291)", description: CONFIRMATION_NOTE })
  async organizerCode(@Headers() headers: HeaderBag, @Param("id") id: string) {
    const { actor } = await requireParty(headers);
    return requestOrganizerCode(actor, requireUuid(id, "id"));
  }

  @Post(":id/result-confirmation")
  @HttpCode(200)
  @ApiOperation({
    summary: "Organizer: confirm the open set with the code (D-291)",
    description: "Body: setId, setVersion, requestId, code. " + CONFIRMATION_NOTE,
  })
  async organizerConfirm(@Headers() headers: HeaderBag, @Param("id") id: string, @Body() body: unknown) {
    const { actor } = await requireParty(headers);
    return confirmAsOrganizer(actor, requireUuid(id, "id"), body);
  }

  @Get(":id/allocations/:allocationId/confirmation")
  @ApiOperation({ summary: "Selected participant: the confirmation state of the own allocation (D-291)" })
  async participantConfirmation(@Headers() headers: HeaderBag, @Param("id") id: string, @Param("allocationId") allocationId: string) {
    const { viewer } = await requireViewer(headers);
    return getParticipantConfirmation(viewer.partyId, requireUuid(id, "id"), requireUuid(allocationId, "allocationId"));
  }

  @Post(":id/allocations/:allocationId/confirmation/code")
  @HttpCode(200)
  @ApiOperation({ summary: "Selected participant: send a one-time code (D-291)", description: CONFIRMATION_NOTE })
  async participantCode(@Headers() headers: HeaderBag, @Param("id") id: string, @Param("allocationId") allocationId: string) {
    const { actor } = await requireParty(headers);
    return requestParticipantCode(actor, requireUuid(id, "id"), requireUuid(allocationId, "allocationId"));
  }

  @Post(":id/allocations/:allocationId/confirmation")
  @HttpCode(200)
  @ApiOperation({ summary: "Selected participant: confirm with the code (D-291)", description: "Body: requestId, code. " + CONFIRMATION_NOTE })
  async participantConfirm(
    @Headers() headers: HeaderBag, @Param("id") id: string, @Param("allocationId") allocationId: string, @Body() body: unknown,
  ) {
    const { actor } = await requireParty(headers);
    return confirmAsParticipant(actor, requireUuid(id, "id"), requireUuid(allocationId, "allocationId"), body);
  }
}

@ApiTags("invoices")
@ApiCookieAuth()
@Controller("api/v1/invoices")
export class InvoicesController {
  @Get()
  @ApiOperation({
    operationId: "listMyInvoices",
    summary: "The caller's own platform-fee invoices (D-179)",
    description: "Owned by the caller's trading party as identity states it; a party barred from new trading still reads its own invoices. "
      + "Filters: status (issued, debt_posted, settled, voided), outstanding (true, false), invoiceNumber (exact). Keyset cursor, newest first. "
      + "Audience: Main. Authentication: participant session cookie. Lifecycle: active as before for the list; the added fields are subject to contract validation (TASK 17). Amounts are decimal strings.",
  })
  @ApiResponse({ status: 200, type: PayerInvoiceListDto, description: "The payer's invoices and nextCursor" })
  @ApiResponse({ status: 503, type: ErrorDto, description: "IDENTITY_UNAVAILABLE: the session could not be verified" })
  @ApiResponse({ status: 400, type: ErrorDto, description: "VALIDATION_FAILED: limit, cursor, status, outstanding or invoiceNumber is not valid" })
  @ApiResponse({ status: 401, type: ErrorDto, description: "No valid session" })
  async mine(
    @Headers() headers: HeaderBag,
    @Query("limit") limit?: string,
    @Query("cursor") cursor?: string,
    @Query("status") status?: string,
    @Query("outstanding") outstanding?: string,
    @Query("invoiceNumber") invoiceNumber?: string,
  ) {
    // Any signed-in account may ask; without a trading party nothing is its own, so the list is empty (D-195).
    const { viewer } = await requireViewer(headers);
    return listMyInvoices(viewer.partyId, { limit, cursor, status, outstanding, invoiceNumber });
  }

  @Get(":invoiceId")
  @ApiOperation({
    operationId: "getMyInvoice",
    summary: "One of the caller's own invoices with its payment confirmations and status history (D-179)",
    description: "An invoice of another party and an unknown invoice both answer 404. No confirmation identifier, operator, reason or evidence is returned. "
      + "Audience: Main. Authentication: participant session cookie. Lifecycle: implemented but disabled (503 FINANCIAL_READ_DISABLED unless switched on at deployment). Amounts are decimal strings.",
  })
  @ApiResponse({ status: 200, type: PayerInvoiceDetailDto, description: "The payer's invoice with its confirmations and status history" })
  @ApiResponse({ status: 400, type: ErrorDto, description: "VALIDATION_FAILED: invoiceId is not a UUID" })
  @ApiResponse({ status: 401, type: ErrorDto, description: "No valid session" })
  @ApiResponse({ status: 404, type: ErrorDto, description: "NOT_FOUND: no such invoice of the caller (the same answer for another party's invoice)" })
  @ApiResponse({ status: 503, type: ErrorDto, description: "FINANCIAL_READ_DISABLED: the read is switched off (the default). IDENTITY_UNAVAILABLE: the session could not be verified" })
  async one(@Headers() headers: HeaderBag, @Param("invoiceId") invoiceId: string) {
    requireInvoiceDetailRead();
    const { viewer } = await requireViewer(headers);
    return getMyInvoice(viewer.partyId, requireUuid(invoiceId, "invoiceId"));
  }
}
