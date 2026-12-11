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

  /** Revoke all non-revoked sessions for an account (§7.2 / §10). */
  async revokeAllForUser(userAccountId: string): Promise<number> {
    const result = await query(
      `UPDATE auth_session
       SET revoked_at = COALESCE(revoked_at, NOW())
       WHERE user_account_id = $1 AND revoked_at IS NULL`,
      [userAccountId],
    );
    return result.rowCount ?? 0;
  }

  async loadActiveSession(sessionId: string): Promise<{
    sessionId: string;
    userAccountId: string;
  } | null> {
    const { rows } = await query<{
      session_id: string;
      user_account_id: string;
    }>(
      `SELECT session_id, user_account_id FROM auth_session
       WHERE session_id = $1
         AND revoked_at IS NULL
         AND absolute_expires_at > NOW()
         AND last_activity_at > NOW() - INTERVAL '30 minutes'`,
      [sessionId],
    );
    const row = rows[0];
    if (!row) return null;
    await query(
      `UPDATE auth_session SET last_activity_at = NOW() WHERE session_id = $1 AND revoked_at IS NULL`,
      [sessionId],
    );
    return { sessionId: row.session_id, userAccountId: row.user_account_id };
  }
}
