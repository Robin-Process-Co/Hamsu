import { Pool, type QueryResultRow } from "pg";

let identityPool: Pool | null = null;

function getIdentityPool(): Pool {
  if (!identityPool) {
    const url = process.env.IDENTITY_DATABASE_URL;
    if (!url) {
      throw new Error("IDENTITY_DATABASE_URL_UNCONFIGURED");
    }
    identityPool = new Pool({ connectionString: url });
  }
  return identityPool;
}

export type RegistrationEmailDeliveryAttempt = {
  attemptId: string;
  recipientEmail: string;
  attemptedAt: string;
  status: string;
  errorCode: string | null;
  errorDetail: string | null;
};

/** Bounded list for Admin report (technical page size — not advanced product filters). */
export async function listRegistrationEmailDeliveryAttempts(input: {
  limit: number;
  offset: number;
}): Promise<{ items: RegistrationEmailDeliveryAttempt[]; total: number }> {
  const limit = Math.max(1, Math.min(input.limit, 100));
  const offset = Math.max(0, input.offset);
  const pool = getIdentityPool();

  const count = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM registration_email_delivery_attempt`,
  );
  const total = Number(count.rows[0]?.count || 0);

  const { rows } = await pool.query<{
    attempt_id: string;
    recipient_email: string;
    attempted_at: Date;
    status: string;
    error_code: string | null;
    error_detail: string | null;
  } & QueryResultRow>(
    `SELECT attempt_id, recipient_email, attempted_at, status, error_code, error_detail
     FROM registration_email_delivery_attempt
     ORDER BY attempted_at DESC
     LIMIT $1 OFFSET $2`,
    [limit, offset],
  );

  return {
    total,
    items: rows.map((r) => ({
      attemptId: r.attempt_id,
      recipientEmail: r.recipient_email,
      attemptedAt: new Date(r.attempted_at).toISOString(),
      status: r.status,
      errorCode: r.error_code,
      errorDetail: r.error_detail,
    })),
  };
}
