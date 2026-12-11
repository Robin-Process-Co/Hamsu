import { Injectable } from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import type { PoolClient } from "pg";
import { query } from "./db";

/** Absolute session max 12h (D-126 / §14.1). */
export const SESSION_ABSOLUTE_MS = 12 * 60 * 60 * 1000;
/** Idle timeout 30m — recorded for enforcement; background pings must not extend (§14.1). */
export const SESSION_IDLE_MS = 30 * 60 * 1000;

/**
 * Persists product auth_session rows (data-models.md §2.1G).
 * Keycloak enforces OIDC token lifetimes; this row supports revoke/list (§14).
 */
@Injectable()
export class SessionService {
  async createSession(
    userAccountId: string,
    keycloakSessionHint: string | null,
    client?: PoolClient,
  ): Promise<{ sessionId: string; absoluteExpiresAt: Date }> {
    const sessionId = uuidv4();
    const now = new Date();
    const absoluteExpiresAt = new Date(now.getTime() + SESSION_ABSOLUTE_MS);
    const sql = `INSERT INTO auth_session (
      session_id, user_account_id, keycloak_session_hint, created_at, last_activity_at, absolute_expires_at
    ) VALUES ($1,$2,$3,$4,$4,$5)`;
    const params = [
      sessionId,
      userAccountId,
      keycloakSessionHint,
      now.toISOString(),
      absoluteExpiresAt.toISOString(),
    ];
    if (client) {
      await client.query(sql, params);
    } else {
      await query(sql, params);
    }
    return { sessionId, absoluteExpiresAt };
  }
}
