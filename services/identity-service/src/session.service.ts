import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { query, withTransaction } from "./db";
import { decryptToken, encryptToken } from "./oidc/token-cipher";
import { decideRefresh } from "./oidc/refresh-race";

/** Absolute session max 12h (D-126 / §14.1). */
export const SESSION_ABSOLUTE_MS = 12 * 60 * 60 * 1000;
/** Idle timeout 30m — recorded for enforcement; background pings must not extend (§14.1). */
export const SESSION_IDLE_MS = 30 * 60 * 1000;

export type ActiveSession = {
  sessionId: string;
  userAccountId: string;
  absoluteExpiresAt: Date;
};

export type SessionSummary = {
  sessionId: string;
  createdAt: Date;
  lastActivityAt: Date;
  absoluteExpiresAt: Date;
};

type TokenRow = {
  session_id: string;
  user_account_id: string;
  absolute_expires_at: Date;
  access_token_ciphertext: string | null;
  refresh_token_ciphertext: string | null;
  access_token_expires_at: Date | null;
  revoked_at: Date | null;
};

/**
 * Persists product auth_session rows (data-models.md §2.1G).
 * PostgreSQL is the only session authority. Redis is not consulted here.
 */
@Injectable()
export class SessionService {
  async createSession(
    userAccountId: string,
    keycloakSessionHint: string | null,
    client?: PoolClient,
  ): Promise<{ sessionId: string; absoluteExpiresAt: Date }> {
    const sessionId = randomUUID();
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
    if (client) await client.query(sql, params);
    else await query(sql, params);
    return { sessionId, absoluteExpiresAt };
  }

  async storeTokens(
    sessionId: string,
    tokens: { accessToken: string; refreshToken: string; expiresIn: number },
  ): Promise<void> {
    const access = encryptToken(tokens.accessToken);
    const refresh = encryptToken(tokens.refreshToken);
    const expiresAt = new Date(Date.now() + tokens.expiresIn * 1000);
    await query(
      `UPDATE auth_session
       SET access_token_ciphertext = $2,
           refresh_token_ciphertext = $3,
           token_key_version = $4,
           access_token_expires_at = $5
       WHERE session_id = $1 AND revoked_at IS NULL`,
      [sessionId, access, refresh, access.split(".")[1], expiresAt.toISOString()],
    );
  }

  /** Revoke all non-revoked sessions for an account (§7.2 / §10). */
  async revokeAllForUser(
    userAccountId: string,
    reason = "revoked",
    client?: PoolClient,
  ): Promise<number> {
    const sql = `UPDATE auth_session
       SET revoked_at = COALESCE(revoked_at, NOW()),
           revoke_reason = COALESCE(revoke_reason, $2),
           access_token_ciphertext = NULL,
           refresh_token_ciphertext = NULL
       WHERE user_account_id = $1 AND revoked_at IS NULL`;
    const params = [userAccountId, reason];
    const result = client ? await client.query(sql, params) : await query(sql, params);
    return result.rowCount ?? 0;
  }

  /**
   * Live sessions of one account for the account's own session list (§14.1). Uses the same
   * validity rules as readSession: not revoked, within the absolute lifetime and idle window.
   * Returns no token material.
   */
  async listActiveForUser(userAccountId: string): Promise<SessionSummary[]> {
    const { rows } = await query<{
      session_id: string;
      created_at: Date;
      last_activity_at: Date;
      absolute_expires_at: Date;
    }>(
      `SELECT session_id, created_at, last_activity_at, absolute_expires_at
       FROM auth_session
       WHERE user_account_id = $1
         AND revoked_at IS NULL
         AND absolute_expires_at > NOW()
         AND last_activity_at > NOW() - INTERVAL '30 minutes'
       ORDER BY last_activity_at DESC`,
      [userAccountId],
    );
    return rows.map((r) => ({
      sessionId: r.session_id,
      createdAt: new Date(r.created_at),
      lastActivityAt: new Date(r.last_activity_at),
      absoluteExpiresAt: new Date(r.absolute_expires_at),
    }));
  }

  /**
   * Revokes the account's sessions other than keepSessionId, or only targetSessionId when given.
   * PostgreSQL is updated first and is the authority; the returned refresh tokens are only for
   * best-effort revocation at the identity provider afterwards.
   */
  async revokeForUser(input: {
    userAccountId: string;
    keepSessionId: string;
    targetSessionId?: string;
    reason: string;
  }): Promise<{ revoked: number; refreshTokens: string[] }> {
    const { rows } = await query<{ refresh_token_ciphertext: string | null }>(
      `WITH target AS (
         SELECT session_id, refresh_token_ciphertext
         FROM auth_session
         WHERE user_account_id = $1
           AND session_id <> $2
           AND ($3::uuid IS NULL OR session_id = $3::uuid)
           AND revoked_at IS NULL
         FOR UPDATE
       )
       UPDATE auth_session a
       SET revoked_at = NOW(),
           revoke_reason = $4,
           access_token_ciphertext = NULL,
           refresh_token_ciphertext = NULL
       FROM target t
       WHERE a.session_id = t.session_id
       RETURNING t.refresh_token_ciphertext`,
      [input.userAccountId, input.keepSessionId, input.targetSessionId ?? null, input.reason],
    );
    const refreshTokens: string[] = [];
    for (const row of rows) {
      if (!row.refresh_token_ciphertext) continue;
      try {
        refreshTokens.push(decryptToken(row.refresh_token_ciphertext));
      } catch {
        /* An unreadable token cannot be revoked upstream; the local revocation stands. */
      }
    }
    return { revoked: rows.length, refreshTokens };
  }

  async readRefreshToken(sessionId: string): Promise<string | null> {
    const { rows } = await query<{ refresh_token_ciphertext: string | null }>(
      `SELECT refresh_token_ciphertext FROM auth_session WHERE session_id = $1`,
      [sessionId],
    );
    const packed = rows[0]?.refresh_token_ciphertext;
    if (!packed) return null;
    try {
      return decryptToken(packed);
    } catch {
      return null;
    }
  }

  async revokeOne(sessionId: string, reason: string): Promise<void> {
    await query(
      `UPDATE auth_session
       SET revoked_at = COALESCE(revoked_at, NOW()),
           revoke_reason = COALESCE(revoke_reason, $2),
           access_token_ciphertext = NULL,
           refresh_token_ciphertext = NULL
       WHERE session_id = $1`,
      [sessionId, reason],
    );
  }

  /**
   * Reads a live session. Does not extend idle.
   * A database failure throws so the caller can fail closed without deleting the row.
   */
  async readSession(sessionId: string): Promise<ActiveSession | null> {
    const { rows } = await query<{
      session_id: string;
      user_account_id: string;
      absolute_expires_at: Date;
    }>(
      `SELECT session_id, user_account_id, absolute_expires_at
       FROM auth_session
       WHERE session_id = $1
         AND revoked_at IS NULL
         AND absolute_expires_at > NOW()
         AND last_activity_at > NOW() - INTERVAL '30 minutes'`,
      [sessionId],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      sessionId: row.session_id,
      userAccountId: row.user_account_id,
      absoluteExpiresAt: new Date(row.absolute_expires_at),
    };
  }

  async recordActivity(sessionId: string): Promise<void> {
    await query(
      `UPDATE auth_session
       SET last_activity_at = NOW()
       WHERE session_id = $1
         AND revoked_at IS NULL
         AND absolute_expires_at > NOW()`,
      [sessionId],
    );
  }

  async loadActiveSession(sessionId: string): Promise<ActiveSession | null> {
    return this.readSession(sessionId);
  }

  /**
   * Rotates the refresh token under a row lock.
   * A second caller that arrives after the write reuses the new access token
   * and does not submit the already-consumed refresh token.
   */
  async refreshTokens(
    sessionId: string,
    rotate: (refreshToken: string) => Promise<{
      accessToken: string;
      refreshToken: string;
      expiresIn: number;
    }>,
  ): Promise<{ refreshed: boolean }> {
    try {
      const outcome = await withTransaction(async (client) => {
        const locked = await client.query<TokenRow>(
          `SELECT session_id, user_account_id, absolute_expires_at, access_token_ciphertext,
                  refresh_token_ciphertext, access_token_expires_at, revoked_at
           FROM auth_session
           WHERE session_id = $1
           FOR UPDATE`,
          [sessionId],
        );
        const row = locked.rows[0];
        if (!row || row.revoked_at) {
          throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
        }
        if (new Date(row.absolute_expires_at).getTime() <= Date.now()) {
          throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
        }
        const decision = decideRefresh({
          accessExpiresAt: row.access_token_expires_at
            ? new Date(row.access_token_expires_at)
            : null,
          now: new Date(),
          keycloakRejectedCurrentToken: false,
          ciphertextChangedWhileWaiting: false,
        });
        if (decision === "reuse" || !row.refresh_token_ciphertext) {
          return { refreshed: false };
        }
        let next: { accessToken: string; refreshToken: string; expiresIn: number };
        try {
          next = await rotate(decryptToken(row.refresh_token_ciphertext));
        } catch (err) {
          const rejected = err instanceof Error && err.message === "refresh_rejected";
          if (!rejected) throw err;
          await client.query(
            `UPDATE auth_session
             SET revoked_at = NOW(), revoke_reason = 'refresh_rejected',
                 access_token_ciphertext = NULL, refresh_token_ciphertext = NULL
             WHERE session_id = $1`,
            [sessionId],
          );
          return { refreshed: false, revoked: true as const };
        }
        const access = encryptToken(next.accessToken);
        const refresh = encryptToken(next.refreshToken);
        await client.query(
          `UPDATE auth_session
           SET access_token_ciphertext = $2,
               refresh_token_ciphertext = $3,
               token_key_version = $4,
               access_token_expires_at = $5
           WHERE session_id = $1 AND revoked_at IS NULL`,
          [
            sessionId,
            access,
            refresh,
            access.split(".")[1],
            new Date(Date.now() + next.expiresIn * 1000).toISOString(),
          ],
        );
        return { refreshed: true, revoked: false as const };
      });
      if ("revoked" in outcome && outcome.revoked) {
        throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
      }
      return { refreshed: outcome.refreshed };
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      throw new ServiceUnavailableException({
        code: "SESSION_STORE_UNAVAILABLE",
        message: "Session store unavailable",
      });
    }
  }
}
