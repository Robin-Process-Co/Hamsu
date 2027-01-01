import { ApiProperty } from "@nestjs/swagger";

/**
 * The disclosed fields of Decision D-324, and the test mark of Decision D-362. No identifier, document,
 * address or banking data is part of them.
 */
export class CounterpartyFieldsDto {
  @ApiProperty({ enum: ["person", "company"] })
  partyKind!: "person" | "company";

  @ApiProperty({ type: String, nullable: true, description: "Of a person, never null for one. Null for a company." })
  name!: string | null;

  @ApiProperty({ type: String, nullable: true, description: "Of a company, never null for one. Null for a person." })
  companyName!: string | null;

  @ApiProperty({ type: String, nullable: true, description: "The representative who is active at the time of the read. Null for a person, and for a company without a representative now." })
  representativeName!: string | null;

  @ApiProperty({
    type: String, nullable: true, example: "+989120000000",
    description: "A verified mobile number in E.164, of any country: the person's own, or the active representative's for a company. Null when none is verified or the company has no representative now.",
  })
  contactMobile!: string | null;

  @ApiProperty({
    type: Boolean,
    description: "True when the account behind the other party is or was a listed test account (D-362); such a party is shown as a test everywhere. It stays true after the listing ended. A label only: it opens nothing, and it is not the `syntheticTest` of the participation context, which means listed now. Always present; when identity does not state it the read fails (503) instead of guessing.",
  })
  syntheticTest!: boolean;
}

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
    type: CounterpartyFieldsDto, nullable: true,
    description: "The fields of D-324, read from identity for this request. Null when identity shows nothing about the other party now, which is an answer and not a failure.",
  })
  counterparty!: CounterpartyFieldsDto | null;
}

/** The body of every refusal: a stable code and a message, nothing about other allocations or parties. */
export class ErrorDto {
  @ApiProperty({ example: "COUNTERPARTY_NOT_DISCLOSED" })
  code!: string;

  @ApiProperty()
  message!: string;
}
