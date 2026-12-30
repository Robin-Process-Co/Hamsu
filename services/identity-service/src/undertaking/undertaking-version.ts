import type { query } from "../db";

export type Version = {
  undertaking_version_id: string; version_number: number; effective_at: Date;
  text_fa: string; text_en: string; text_fa_sha256: string; text_en_sha256: string;
};

/** The newest version whose effective date has come. */
export async function versionInForce(on: typeof query): Promise<Version | null> {
  const { rows } = await on<Version>(
    `SELECT undertaking_version_id, version_number, effective_at, text_fa, text_en, text_fa_sha256, text_en_sha256
     FROM undertaking_version WHERE kind = 'platform_fee' AND effective_at <= NOW() ORDER BY version_number DESC LIMIT 1`,
  );
  return rows[0] ?? null;
}

/**
 * The versions whose acceptance counts while number $1 is in force, oldest first: from the last material change on. A version
 * without a declaration counts as material. A replaced representative or a repeated verification asks for nothing new: the
 * acceptance belongs to the party.
 */
const COUNTING = `SELECT v.undertaking_version_id, v.version_number FROM undertaking_version v
  WHERE v.kind = 'platform_fee' AND v.version_number <= $1 AND v.version_number >= COALESCE((
    SELECT max(m.version_number) FROM undertaking_version m
    WHERE m.kind = 'platform_fee' AND m.version_number <= $1 AND m.is_material IS NOT FALSE), 1)`;

/** The acceptance of this party that counts for the version in force, or null. */
export async function standingAcceptance(on: typeof query, partyId: string, inForce: Version): Promise<Date | null> {
  const { rows } = await on<{ accepted_at: Date }>(
    `SELECT a.accepted_at FROM undertaking_acceptance a JOIN (${COUNTING}) c USING (undertaking_version_id)
     WHERE a.trading_party_id = $2 ORDER BY c.version_number DESC LIMIT 1`,
    [inForce.version_number, partyId],
  );
  return rows[0]?.accepted_at ?? null;
}

/** The oldest version whose acceptance counts now: it stays the same until the next material change. */
export async function dueVersionId(on: typeof query, inForce: Version): Promise<string> {
  const { rows } = await on<{ undertaking_version_id: string }>(`${COUNTING} ORDER BY v.version_number LIMIT 1`, [inForce.version_number]);
  return rows[0].undertaking_version_id;
}
