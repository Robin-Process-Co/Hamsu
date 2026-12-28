import { query, withAdminTransaction } from "./admin-db";
import { keyedHash } from "./crypto-box";

/**
 * Failed sign-ins per name and source address (O-6), besides the lockout of the identity provider:
 * after 5 failures 60 seconds, 60 more for every further 5, at most 15 minutes; forgotten after 12 hours.
 */
const LIMIT = 5;
const STEP_SECONDS = 60;
const MAX_SECONDS = 15 * 60;
const FORGOTTEN = "INTERVAL '12 hours'";
/** The panel's login cannot delete rows (D-190), so a forgotten row, or beyond this number the oldest, is used again. */
const MAX_ROWS = 10_000;

/** Of the typed name only a keyed hash is kept: people type passwords into the wrong field. */
const rowKey = (username: string, ip: string | undefined) => [
  keyedHash("admin-login-throttle", username.trim().toLowerCase()), (ip || "unknown").slice(0, 64),
];

/** Seconds until another attempt is looked at; 0 when it is looked at now. */
export async function signInWait(username: string, ip?: string): Promise<number> {
  const { rows } = await query<{ seconds: number }>(
    `SELECT CEIL(EXTRACT(EPOCH FROM blocked_until - NOW()))::int AS seconds FROM admin_login_throttle
     WHERE username_sha256 = $1 AND source_ip = $2 AND blocked_until > NOW()`,
    rowKey(username, ip),
  );
  return rows[0]?.seconds ?? 0;
}

export async function countFailedSignIn(username: string, ip?: string): Promise<void> {
  const key = rowKey(username, ip);
  await withAdminTransaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('admin_login_throttle', 0))");
    const { rows } = await client.query<{ failures: number }>(
      `SELECT CASE WHEN last_failure_at < NOW() - ${FORGOTTEN} THEN 0 ELSE failures END AS failures
       FROM admin_login_throttle WHERE username_sha256 = $1 AND source_ip = $2`,
      key,
    );
    if (rows[0]) {
      const failures = rows[0].failures + 1;
      const wait = Math.min(Math.floor(failures / LIMIT) * STEP_SECONDS, MAX_SECONDS);
      await client.query(
        `UPDATE admin_login_throttle SET failures = $3, last_failure_at = NOW(),
           blocked_until = CASE WHEN $4::int > 0 THEN NOW() + make_interval(secs => $4::int) END
         WHERE username_sha256 = $1 AND source_ip = $2`,
        [...key, failures, wait],
      );
      return;
    }
    const reused = await client.query(
      `UPDATE admin_login_throttle SET username_sha256 = $1, source_ip = $2, failures = 1, last_failure_at = NOW(), blocked_until = NULL
       WHERE (username_sha256, source_ip) = (SELECT username_sha256, source_ip FROM admin_login_throttle ORDER BY last_failure_at LIMIT 1)
         AND (last_failure_at < NOW() - ${FORGOTTEN} OR (SELECT count(*) FROM admin_login_throttle) >= ${MAX_ROWS})`,
      key,
    );
    if (reused.rowCount) return;
    await client.query(
      `INSERT INTO admin_login_throttle (username_sha256, source_ip, failures, last_failure_at) VALUES ($1, $2, 1, NOW())`, key,
    );
  });
}

/** After a complete sign-in only: a correct password without the second factor proves too little. */
export async function forgetFailedSignIns(username: string, ip?: string): Promise<void> {
  await query(
    `UPDATE admin_login_throttle SET failures = 0, blocked_until = NULL WHERE username_sha256 = $1 AND source_ip = $2`,
    rowKey(username, ip),
  );
}
