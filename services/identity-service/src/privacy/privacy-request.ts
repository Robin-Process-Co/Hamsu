import { randomBytes } from "crypto";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { query, withTransaction } from "../db";

export const PRIVACY_REQUEST_TYPES = ["access", "copy", "correction", "account_closure", "deletion"] as const;
export type PrivacyRequestType = (typeof PRIVACY_REQUEST_TYPES)[number];
export type PrivacyRequestStatus = "received" | "in_review" | "answered" | "declined";
const LIST = 100;

type Row = { id: string; reference: string; type: PrivacyRequestType; status: PrivacyRequestStatus; created_at: Date };
const COLUMNS = `r.privacy_request_id AS id, r.reference, r.request_type AS type, r.status, r.created_at`;
const shown = <T extends Row>({ created_at, ...row }: T) => ({ ...row, createdAt: created_at.toISOString() });
const invalid = (field: string) => new BadRequestException({ code: "VALIDATION", message: `${field} is missing`, field });

/** Records a request (D-350). It approves nothing: a person reads it and answers. */
export async function createPrivacyRequest(userAccountId: string, input: { type: PrivacyRequestType; description?: string }) {
  const description = (input.description ?? "").trim();
  // Nobody can correct something without knowing what is wrong.
  if (input.type === "correction" && !description) throw invalid("description");
  const { rows: [row] } = await query<Row>(
    `INSERT INTO privacy_request AS r (reference, user_account_id, request_type, description) VALUES ($1,$2,$3,$4)
     ON CONFLICT (user_account_id, request_type) WHERE status IN ('received', 'in_review') DO NOTHING RETURNING ${COLUMNS}`,
    [`PR-${randomBytes(5).toString("hex").toUpperCase()}`, userAccountId, input.type, description]);
  if (!row) throw new ConflictException({ code: "PRIVACY_REQUEST_OPEN", message: "A request of this type is open already. Wait for its answer." });
  return shown(row);
}

/** The person's own requests with the answers, newest first. Who answered is not shown. */
export async function ownPrivacyRequests(userAccountId: string) {
  const { rows } = await query<Row & { description: string; answer: string | null; answered_at: Date | null }>(
    `SELECT ${COLUMNS}, r.description, e.answer, e.occurred_at AS answered_at FROM privacy_request r
     LEFT JOIN privacy_request_event e ON e.privacy_request_id = r.privacy_request_id AND e.answer IS NOT NULL
     WHERE r.user_account_id = $1 ORDER BY r.created_at DESC, r.reference LIMIT ${LIST}`, [userAccountId]);
  return { requests: rows.map(({ answered_at, ...row }) => ({ ...shown(row), answeredAt: answered_at?.toISOString() ?? null })) };
}

/** For operators: the open requests, oldest first, or the closed ones, newest first. What the person wrote is in the single request only. */
export async function privacyRequests(open: boolean) {
  const { rows } = await query<Row & { total: number }>(
    `SELECT ${COLUMNS}, count(*) OVER ()::int AS total FROM privacy_request r
     WHERE (r.status IN ('received', 'in_review')) = $1 ORDER BY r.created_at ${open ? "ASC" : "DESC"} LIMIT ${LIST}`, [open]);
  return { total: rows[0]?.total ?? 0, requests: rows.map(({ total: _total, ...row }) => shown(row)) };
}

export async function privacyRequest(id: string) {
  const { rows: [row] } = await query<Row & { description: string; userAccountId: string }>(
    `SELECT ${COLUMNS}, r.description, r.user_account_id AS "userAccountId" FROM privacy_request r WHERE r.privacy_request_id = $1`, [id]);
  if (!row) throw new NotFoundException({ code: "PRIVACY_REQUEST_NOT_FOUND", message: "No such request" });
  const { rows: events } = await query<{ status: string; operatorId: string; answer: string | null; authorityCheck: string | null; at: Date }>(
    `SELECT status, operator_id AS "operatorId", answer, authority_check AS "authorityCheck", occurred_at AS at
     FROM privacy_request_event WHERE privacy_request_id = $1 ORDER BY occurred_at`, [id]);
  return { ...shown(row), events: events.map(({ at, ...event }) => ({ ...event, at: at.toISOString() })) };
}

/**
 * One step of an operator: take a received request into review, then answer or decline it. An answer states how the
 * person's authority was checked. The step itself discloses and deletes nothing.
 */
export async function movePrivacyRequest(
  operatorId: string, id: string, step: { status: "in_review" } | { status: "answered"; answer: string; authorityCheck: string } | { status: "declined"; answer: string },
) {
  const answer = "answer" in step ? step.answer.trim() : null;
  const authorityCheck = "authorityCheck" in step ? step.authorityCheck.trim() : null;
  if (answer === "") throw invalid("answer");
  if (authorityCheck === "") throw invalid("authorityCheck");
  const from = step.status === "in_review" ? "received" : "in_review";
  return withTransaction(async (client) => {
    const { rowCount } = await client.query(`UPDATE privacy_request SET status = $2 WHERE privacy_request_id = $1 AND status = $3`, [id, step.status, from]);
    if (!rowCount) {
      const { rows: [row] } = await client.query<{ status: string }>(`SELECT status FROM privacy_request WHERE privacy_request_id = $1`, [id]);
      if (!row) throw new NotFoundException({ code: "PRIVACY_REQUEST_NOT_FOUND", message: "No such request" });
      throw new ConflictException({ code: "PRIVACY_REQUEST_CHANGED", message: `The request is ${row.status}; this step needs one that is ${from}` });
    }
    await client.query(
      `INSERT INTO privacy_request_event (privacy_request_id, status, operator_id, answer, authority_check) VALUES ($1,$2,$3,$4,$5)`,
      [id, step.status, operatorId, answer, authorityCheck]);
    return { id, status: step.status };
  });
}
