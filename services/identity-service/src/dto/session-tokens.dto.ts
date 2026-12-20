import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class AuthenticatedSessionResponseDto {
  @ApiProperty()
  sessionEstablished!: true;

  @ApiProperty({ format: "uuid" })
  userAccountId!: string;

  @ApiPropertyOptional({ format: "uuid", description: "Product auth_session id (§14.1)" })
  sessionId?: string | null;
}
