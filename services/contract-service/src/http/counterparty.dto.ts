import { ApiProperty } from "@nestjs/swagger";

/**
 * The answer of the counterparty read as OpenAPI shows it (Decision D-291;
 * `Docs/proposals/result-confirmation.md` §6.2). The shape is `CounterpartyView`.
 */
export class CounterpartyViewDto {
  @ApiProperty({ format: "uuid" })
  allocationId!: string;

  @ApiProperty({ format: "date-time", description: "When the allocation was established: the moment of mutual disclosure." })
  establishedAt!: string;

  @ApiProperty({ enum: ["organizer", "participant"], description: "The reader's own side." })
  side!: "organizer" | "participant";

  @ApiProperty({
    type: "object", nullable: true, additionalProperties: false, example: null,
    description: "Always null: the disclosed fields are not decided (OD-102), so none is read or returned.",
  })
  counterparty!: null;
}

/** The body of every refusal: a stable code and a message, nothing about other allocations or parties. */
export class ErrorDto {
  @ApiProperty({ example: "COUNTERPARTY_NOT_DISCLOSED" })
  code!: string;

  @ApiProperty()
  message!: string;
}
