import { randomUUID } from "crypto";
import { query, withTransaction, type Db } from "./db";

export type Job = {
  jobId: string;
  jobType: string;
  aggregateId: string | null;
  payload: Record<string, unknown>;
  runAt: Date;
  attemptCount: number;
};

export async function scheduleJob(
  db: Db,
  job: { jobType: string; aggregateId?: string | null; payload?: Record<string, unknown>; runAt: Date | string },
): Promise<string> {
  const jobId = randomUUID();
  await query(
    `INSERT INTO scheduled_job (job_id, job_type, aggregate_id, payload, run_at, status, created_at, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, $5, 'pending', clock_timestamp(), clock_timestamp())`,
    [jobId, job.jobType, job.aggregateId ?? null, JSON.stringify(job.payload ?? {}), job.runAt],
    db,
  );
  return jobId;
}

/** Cancels pending jobs that have not entered processing (competition-rules.md §6.7). */
export async function cancelPendingJobs(
  db: Db,
  jobType: string,
  aggregateId: string,
  payloadMatch?: Record<string, unknown>,
): Promise<void> {
  await query(
    `UPDATE scheduled_job
        SET status = 'cancelled', updated_at = clock_timestamp()
      WHERE job_type = $1 AND aggregate_id = $2 AND status = 'pending'
        AND ($3::jsonb IS NULL OR payload @> $3::jsonb)`,
    [jobType, aggregateId, payloadMatch ? JSON.stringify(payloadMatch) : null],
    db,
  );
}

/**
 * Claims the next due job with a row lease (Decision D-082). Only the lease holder runs
 * it. An expired lease can be claimed again, which is how a crashed worker's job recovers.
 *
 * Order: due time, then the queue-entry number carried in the payload (§6.7), then creation.
 */
export async function claimDueJob(
  workerId: string,
  jobTypes: string[],
  leaseSeconds: number,
): Promise<Job | null> {
  return withTransaction(async (client) => {
    const rows = await query<{
      job_id: string;
      job_type: string;
      aggregate_id: string | null;
      payload: Record<string, unknown> | null;
      run_at: Date;
      attempt_count: number;
    }>(
      `SELECT job_id, job_type, aggregate_id, payload, run_at, attempt_count
         FROM scheduled_job
        WHERE job_type = ANY($1::text[])
          AND run_at <= clock_timestamp()
          AND (status = 'pending' OR (status = 'leased' AND lease_expires_at < clock_timestamp()))
        ORDER BY run_at, COALESCE((payload->>'queue_entry_no')::bigint, 0), created_at, job_id
        LIMIT 1
        FOR UPDATE SKIP LOCKED`,
      [jobTypes],
      client,
    );
    const row = rows[0];
    if (!row) return null;
    await query(
      `UPDATE scheduled_job
          SET status = 'leased', lease_owner = $2,
              lease_expires_at = clock_timestamp() + make_interval(secs => $3),
              attempt_count = attempt_count + 1, updated_at = clock_timestamp()
        WHERE job_id = $1`,
      [row.job_id, workerId, leaseSeconds],
      client,
    );
    return {
      jobId: row.job_id,
      jobType: row.job_type,
      aggregateId: row.aggregate_id,
      payload: row.payload ?? {},
      runAt: row.run_at,
      attemptCount: row.attempt_count + 1,
    };
  });
}

/** Marks the job done. Passing the handler's transaction makes completion atomic with its work. */
export async function completeJob(db: Db, jobId: string, workerId: string): Promise<boolean> {
  const rows = await query(
    `UPDATE scheduled_job
        SET status = 'succeeded', lease_owner = NULL, lease_expires_at = NULL, updated_at = clock_timestamp()
      WHERE job_id = $1 AND status = 'leased' AND lease_owner = $2
      RETURNING job_id`,
    [jobId, workerId],
    db,
  );
  return rows.length === 1;
}

/**
 * Puts a leased job back for `runAt`, in the handler's transaction. For a job that has to look again
 * later and has not failed: the same row waits, so a long wait adds no rows.
 */
export async function deferJob(db: Db, job: Job, workerId: string, runAt: Date | string): Promise<void> {
  const rows = await query(
    `UPDATE scheduled_job
        SET status = 'pending', run_at = $3, lease_owner = NULL, lease_expires_at = NULL, updated_at = clock_timestamp()
      WHERE job_id = $1 AND status = 'leased' AND lease_owner = $2
      RETURNING job_id`,
    [job.jobId, workerId, runAt],
    db,
  );
  if (rows.length !== 1) throw new Error(`Lease lost for job ${job.jobId}`);
}

/** Returns a failed job to the queue after `retrySeconds`, or marks it failed for good. */
export async function failJob(
  jobId: string,
  workerId: string,
  error: string,
  retrySeconds: number | null,
): Promise<void> {
  await query(
    `UPDATE scheduled_job
        SET status = CASE WHEN $4::int IS NULL THEN 'failed' ELSE 'pending' END,
            run_at = CASE WHEN $4::int IS NULL THEN run_at ELSE clock_timestamp() + make_interval(secs => $4) END,
            lease_owner = NULL, lease_expires_at = NULL, last_error = $3, updated_at = clock_timestamp()
      WHERE job_id = $1 AND lease_owner = $2`,
    [jobId, workerId, error.slice(0, 500), retrySeconds],
  );
}

export type JobHandler = (job: Job, workerId: string) => Promise<void>;

/**
 * Runs due jobs one at a time until none is left. Handlers must be idempotent and must
 * call `completeJob` inside their own transaction. Returns the number of jobs handled.
 */
export async function runDueJobs(
  workerId: string,
  handlers: Record<string, JobHandler>,
  leaseSeconds: number,
  retrySeconds: number,
  maxJobs = 100,
): Promise<number> {
  let handled = 0;
  while (handled < maxJobs) {
    const job = await claimDueJob(workerId, Object.keys(handlers), leaseSeconds);
    if (!job) break;
    try {
      await handlers[job.jobType](job, workerId);
    } catch (err) {
      await failJob(job.jobId, workerId, String((err as Error).message || err), retrySeconds);
    }
    handled++;
  }
  return handled;
}

/**
 * Completes the job inside the handler's transaction and aborts that transaction when the
 * lease was lost, so a worker that outlived its lease never commits a duplicate effect.
 */
export async function finishJob(db: Db, job: Job, workerId: string): Promise<void> {
  if (!(await completeJob(db, job.jobId, workerId))) {
    throw new Error(`Lease lost for job ${job.jobId}`);
  }
}
