import { BadRequestException, ConflictException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { query, withTransaction } from "./db";

/** Processes whose approval the Super Admin sets to one or two people (D-352): only the ones that this service enforces. */
export const APPROVAL_PROCESSES = ["company_approval", "legal_text", "evidence_policy"] as const;
export type ApprovalProcess = (typeof APPROVAL_PROCESSES)[number];
export type Approvers = 1 | 2;

/** Without a recorded change one person is enough: the Super Admin. */
const DEFAULT_APPROVERS: Approvers = 1;
const HISTORY = 50;

const lockName = (process: ApprovalProcess) => `approval-mode:${process}`;

async function currentApprovers(client: PoolClient, process: ApprovalProcess): Promise<Approvers> {
  const { rows } = await client.query<{ approvers: Approvers }>(
    `SELECT approvers FROM approval_mode_change WHERE process = $1 ORDER BY approval_mode_change_id DESC LIMIT 1`, [process]);
  return rows[0]?.approvers ?? DEFAULT_APPROVERS;
}

/**
 * Whether this approval is complete without a second person: the operator is the Super Admin and the process is set to one.
 * Anybody else always needs a second person. A change of the setting waits until this transaction has ended.
 */
export async function approvesAlone(client: PoolClient, process: ApprovalProcess, superAdmin: boolean): Promise<boolean> {
  if (!superAdmin) return false;
  await client.query("SELECT pg_advisory_xact_lock_shared(hashtext($1))", [lockName(process)]);
  return (await currentApprovers(client, process)) === 1;
}

type Change = { approvers: Approvers; reason: string; changedBy: string; changedAt: string };

/** The setting of every process with its newest changes, newest first. */
export async function approvalModes(): Promise<{ modes: Array<{ process: ApprovalProcess; approvers: Approvers; isDefault: boolean; history: Change[] }> }> {
  const modes = await Promise.all(APPROVAL_PROCESSES.map(async (process) => {
    const { rows } = await query<{ approvers: Approvers; reason: string; changed_by: string; changed_at: Date }>(
      `SELECT approvers, reason, changed_by, changed_at FROM approval_mode_change
       WHERE process = $1 ORDER BY approval_mode_change_id DESC LIMIT ${HISTORY}`, [process]);
    return {
      process, approvers: rows[0]?.approvers ?? DEFAULT_APPROVERS, isDefault: rows.length === 0,
      history: rows.map((row) => ({ approvers: row.approvers, reason: row.reason, changedBy: row.changed_by, changedAt: row.changed_at.toISOString() })),
    };
  }));
  return { modes };
}

/**
 * Changes the setting. Decided cases stay as they are, and a recorded first approval decides nothing by itself: it stays
 * a first approval that somebody else completes, or the Super Admin alone while one person is enough.
 */
export async function setApprovalMode(
  operatorId: string, input: { process: ApprovalProcess; approvers: Approvers; reason: string },
): Promise<{ process: ApprovalProcess; approvers: Approvers }> {
  const reason = input.reason.trim();
  if (!reason) throw new BadRequestException({ code: "VALIDATION", message: "Reason required" });
  return withTransaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [lockName(input.process)]);
    if ((await currentApprovers(client, input.process)) === input.approvers) {
      throw new ConflictException({ code: "APPROVAL_MODE_UNCHANGED", message: "This is already the setting" });
    }
    await client.query(`INSERT INTO approval_mode_change (process, approvers, reason, changed_by) VALUES ($1,$2,$3,$4)`,
      [input.process, input.approvers, reason, operatorId]);
    return { process: input.process, approvers: input.approvers };
  });
}
