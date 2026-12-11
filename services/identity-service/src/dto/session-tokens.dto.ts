import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

/** OIDC token bundle from main-plane Keycloak (D-126 lifetimes configured on realm). */
export class SessionTokensDto {
  @ApiProperty({ description: "Access token (lifespan 15m per D-126)" })
  accessToken!: string;

  @ApiProperty({
    description: "Rotating refresh token (max lifespan aligned to 12h absolute session)",
  })
  refreshToken!: string;

  @ApiProperty({ description: "Access token lifetime seconds", example: 900 })
  expiresIn!: number;

  @ApiProperty({ description: "Refresh token lifetime seconds", example: 43200 })
  refreshExpiresIn!: number;

  @ApiProperty({ example: "Bearer" })
  tokenType!: string;
}

export class AuthenticatedSessionResponseDto {
  @ApiProperty()
  sessionEstablished!: true;

  @ApiProperty({ format: "uuid" })
  userAccountId!: string;

  @ApiPropertyOptional({ format: "uuid", description: "Product auth_session id (§14.1)" })
  sessionId?: string | null;

  @ApiPropertyOptional({
    type: SessionTokensDto,
    description:
      "Present when Keycloak is configured; null when IdP linkage is unavailable (fail-soft local session only)",
  })
  tokens?: SessionTokensDto | null;
}
