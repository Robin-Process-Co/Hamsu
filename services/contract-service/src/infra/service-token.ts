import { createServiceTokenSource } from "@hamsu/shared";

/**
 * Tokens of this service's own identity (Decision D-163), one per API it calls. The settings are read
 * at each call; with one missing no token exists and the call is not made.
 */
export const serviceTokens = createServiceTokenSource(() => ({
  tokenUrl: process.env.SERVICE_TOKEN_URL,
  clientId: process.env.SERVICE_CLIENT_ID,
  secretFile: process.env.SERVICE_CLIENT_SECRET_FILE,
}));
