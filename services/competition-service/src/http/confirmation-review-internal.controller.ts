import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiProperty, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { HeaderBag } from "@hamsu/shared";
import { Allow } from "class-validator";
import { cancelReviewCase, extendReviewCase, getReviewCase, listReviewCases, recordReviewNote } from "../competition/confirmation-review";
import { authorizeCommand } from "../infra/admin-command";

/** The fields are let through as they come and checked by the service, so that every refusal carries its own code. */
export class ReviewNoteDto {
  @ApiProperty({ description: "The reviewer's note (3 to 2000 characters)." })
  @Allow()
  note!: unknown;
}

export class ReviewExtensionDto {
  @ApiProperty({ description: "Whole hours, from 1 to the published greatest extension (never more than 24). The window never ends after the limit of the case." })
  @Allow()
  hours!: unknown;

  @ApiProperty({ description: "Why the window is extended (3 to 2000 characters)." })
  @Allow()
  reason!: unknown;
}

export class ReviewCancellationDto {
  @ApiProperty({ description: "Why the case is closed (3 to 2000 characters)." })
  @Allow()
  reason!: unknown;
}

/**
 * Review of result confirmations that ended in silence (Decision D-323). Internal network only;
 * Kong routes nothing here.
 *
 * The marketplace command client and the operator's own token, as for every marketplace command.
 * Each command has its own permission key and no key stands for another; none is granted by this
 * service. The recorded operator is the subject of the verified token. No command confirms for a
 * party, establishes a transaction, records a debt or lifts an identity hold.
 */
@ApiTags("internal-marketplace")
@ApiBearerAuth("bearer")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-permission", required: true })
@Controller("internal/marketplace/result-confirmations")
export class InternalConfirmationReviewController {
  @Get()
  @ApiOperation({ operationId: "listConfirmationReviews", summary: "Review cases of silent result confirmations", description: "Permission result_confirmation:view. Open cases first, by their limit; includeClosed=true adds the established and released ones. At most 200. No party, amount or confirmation evidence." })
  async list(@Headers() headers: HeaderBag, @Query("includeClosed") includeClosed?: string) {
    await authorizeCommand(headers, "result_confirmation.view", "read");
    return listReviewCases({ includeClosed: includeClosed === "true" });
  }

  @Get(":allocationId")
  @ApiOperation({ operationId: "getConfirmationReview", summary: "One review case with its record", description: "Permission result_confirmation:view. 404 for an allocation without a case." })
  async one(@Headers() headers: HeaderBag, @Param("allocationId") allocationId: string) {
    await authorizeCommand(headers, "result_confirmation.view", "read");
    return getReviewCase(allocationId);
  }

  @Post(":allocationId/notes")
  @HttpCode(200)
  @ApiResponse({ status: 403, description: "SYNTHETIC_ACCOUNT_REQUIRED: only listed test accounts may act here (D-362) and a party of this case is not one now. The operator token was used: a retry needs a new one." })
  @ApiResponse({ status: 503, description: "SYNTHETIC_STANDING_UNAVAILABLE: identity could not be read. The operator token was used: a retry needs a new one." })
  @ApiOperation({ operationId: "recordConfirmationReviewNote", summary: "Record a reviewer's note", description: "Permission result_confirmation:review. Needs a new operator token, used once. Changes nothing but the record of the case. 400 NOTE_REQUIRED." })
  async note(@Headers() headers: HeaderBag, @Param("allocationId") allocationId: string, @Body() body: ReviewNoteDto) {
    const caller = await authorizeCommand(headers, "result_confirmation.review", "sensitive");
    return recordReviewNote({ operatorId: caller.operatorId }, allocationId, body);
  }

  @Post(":allocationId/extension")
  @HttpCode(200)
  @ApiResponse({ status: 403, description: "SYNTHETIC_ACCOUNT_REQUIRED: only listed test accounts may act here (D-362) and a party of this case is not one now. The operator token was used: a retry needs a new one." })
  @ApiResponse({ status: 503, description: "SYNTHETIC_STANDING_UNAVAILABLE: identity could not be read. The operator token was used: a retry needs a new one." })
  @ApiOperation({ operationId: "extendConfirmationReview", summary: "Extend the confirmation window once", description: "Permission result_confirmation:extend. Needs a new operator token, used once. 400 REASON_REQUIRED, EXTENSION_HOURS_INVALID. 409 REVIEW_NOT_OPEN, REVIEW_ALREADY_EXTENDED, REVIEW_LIMIT_PASSED. 503 CONFIRMATION_NOT_AVAILABLE while no code can be asked for; CONFIGURATION_UNAVAILABLE or CONFIGURATION_INVALID without a usable published limit." })
  async extend(@Headers() headers: HeaderBag, @Param("allocationId") allocationId: string, @Body() body: ReviewExtensionDto) {
    const caller = await authorizeCommand(headers, "result_confirmation.extend", "sensitive");
    return extendReviewCase({ operatorId: caller.operatorId }, allocationId, body);
  }

  @Post(":allocationId/cancellation")
  @HttpCode(200)
  @ApiResponse({ status: 403, description: "SYNTHETIC_ACCOUNT_REQUIRED: only listed test accounts may act here (D-362) and a party of this case is not one now. The operator token was used: a retry needs a new one." })
  @ApiResponse({ status: 503, description: "SYNTHETIC_STANDING_UNAVAILABLE: identity could not be read. The operator token was used: a retry needs a new one." })
  @ApiOperation({ operationId: "cancelConfirmationReview", summary: "Close a review case administratively (not available yet)", description: "Permission result_confirmation:cancel. Needs a new operator token, used once. 400 REASON_REQUIRED, 409 REVIEW_NOT_OPEN. Otherwise 503 REVIEW_CLOSE_NOT_AVAILABLE: what follows the release for the freed quantity is not decided, so nothing is released and nothing is recorded." })
  async cancel(@Headers() headers: HeaderBag, @Param("allocationId") allocationId: string, @Body() body: ReviewCancellationDto) {
    const caller = await authorizeCommand(headers, "result_confirmation.cancel", "sensitive");
    return cancelReviewCase({ operatorId: caller.operatorId }, allocationId, body);
  }
}
