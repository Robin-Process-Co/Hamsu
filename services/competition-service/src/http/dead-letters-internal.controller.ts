import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiProperty, ApiTags } from "@nestjs/swagger";
import { DeadLetterError, type HeaderBag } from "@hamsu/shared";
import { IsString, IsUUID, Matches, MaxLength, MinLength } from "class-validator";
import { authorizeSuperAdminCommand } from "../infra/admin-command";
import { DomainError } from "../infra/errors";
import { confirmReplay, deadLetterCommands, listDeadLetters, requestReplay } from "../competition/dead-letter-replay";

export class ReplayRequestDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  eventId!: string;

  @ApiProperty({ description: "Of the message, as the list showed it", pattern: "^[0-9a-f]{64}$" })
  @IsString()
  @Matches(/^[0-9a-f]{64}$/)
  sha256!: string;

  @ApiProperty({ minLength: 10, maxLength: 2000, description: "Kept permanently. No personal data." })
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  reason!: string;
}

async function answer<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (err) {
    if (err instanceof DeadLetterError) throw new DomainError(err.code, err.message, err.status);
    throw err;
  }
}

/**
 * The dead letters of this service's own consumer (D-208, runbook 3.4). `/internal/marketplace` is not a Kong
 * route. The Super Admin only: no permission key exists for it, so nobody can be granted it.
 */
@ApiTags("internal-marketplace")
@ApiBearerAuth("bearer")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-permission", required: true, description: "`super_admin`: what the Admin backend checked" })
@Controller("internal/marketplace/dead-letters")
export class InternalDeadLettersController {
  @Get()
  @ApiOperation({
    summary: "The dead letters in their order, without their content (Super Admin)",
    description: "{ queue, readAt, letters: [{ eventId, eventType, aggregateId, eventTime, deadAt, deadReason, sha256, copies, refusal }] }. `refusal` is null or DEAD_LETTER_UNREADABLE, _FINANCIAL, _NOT_ALLOWED, _AMBIGUOUS, _ORDER, _TOO_LATE, _NOT_CHECKED. 409 DEAD_LETTER_REPLAY_CLOSED, DEAD_LETTERS_BUSY, DEAD_LETTERS_TOO_MANY, DEAD_LETTER_QUEUE_ABSENT; 503 DEAD_LETTERS_UNAVAILABLE.",
  })
  async list(@Headers() headers: HeaderBag) {
    await authorizeSuperAdminCommand(headers, "dead_letter.read", "read");
    return answer(listDeadLetters());
  }

  @Get("commands")
  @ApiOperation({
    summary: "The newest 50 replay requests and what became of them (Super Admin)",
    description: "`state`: requested, expired, applied, no_effect (accepted, and the record is as it was), already_applied, refused, unknown. `removed`: the message has left the queue.",
  })
  async commands(@Headers() headers: HeaderBag) {
    await authorizeSuperAdminCommand(headers, "dead_letter.read", "read");
    return deadLetterCommands();
  }

  @Post("commands")
  @HttpCode(200)
  @ApiOperation({
    summary: "Step 1: ask for the replay of one message, with a reason (Super Admin)",
    description: "Applies nothing. To be confirmed by the same person within 15 minutes. 400 REASON_REQUIRED; 409 DEAD_LETTER_CHANGED, the codes of `refusal`, and those of the list.",
  })
  async request(@Headers() headers: HeaderBag, @Body() body: ReplayRequestDto) {
    const { operatorId } = await authorizeSuperAdminCommand(headers, "dead_letter.request", "sensitive");
    return answer(requestReplay(operatorId, body));
  }

  @Post("commands/:commandId/confirm")
  @HttpCode(200)
  @ApiOperation({
    summary: "Step 2: confirm, which applies the event once and removes the message (Super Admin)",
    description: "404 DEAD_LETTER_COMMAND_NOT_FOUND; 409 DEAD_LETTER_COMMAND_OF_ANOTHER, _USED, _EXPIRED, DEAD_LETTER_NOT_APPLIED (the message stays) and the codes of step 1; 503 DEAD_LETTER_OUTCOME_UNKNOWN: read the state before anything else.",
  })
  async confirm(@Headers() headers: HeaderBag, @Param("commandId", ParseUUIDPipe) commandId: string) {
    const { operatorId } = await authorizeSuperAdminCommand(headers, "dead_letter.confirm", "sensitive");
    return answer(confirmReplay(operatorId, commandId));
  }
}
