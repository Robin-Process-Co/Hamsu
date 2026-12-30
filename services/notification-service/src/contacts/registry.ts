/**
 * Organizational operational contact registry. Contacts are team phones and mailboxes, not
 * Admin operator identities; nobody is enrolled automatically.
 *
 * `operatorId` must come from a verified operator token (Decision D-161) and the caller
 * must have checked its permission. No HTTP route exposes these commands until that
 * contract is available to this service.
 */
import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { query, withTransaction } from "../infra/db";
import { badRequest, conflict, notFound, unavailable } from "../infra/errors";
import { audit } from "../admin/audit";
import { SYNC_EVENTS } from "../alerts/contract";
import { SCANNER_DISRUPTED } from "../alerts/scanner";
import { contactIndex, ContactKeysUnavailable, sealContact } from "./crypto";
import { maskEmail, maskPhone, normalizeEmail, normalizePhone } from "./normalize";

export type MaskedContact = {
  contactId: string;
  label: string;
  phone: string | null;
  email: string | null;
  phoneVerified: boolean;
  emailVerified: boolean;
  phoneVerifiedAt: Date | null;
  emailVerifiedAt: Date | null;
  active: boolean;
  version: number;
};

function label(value: string): string {
  const text = value.trim();
  if (!text || text.length > 120) throw badRequest("VALIDATION_FAILED", "label must be 1 to 120 characters");
  return text;
}

async function command<T>(fn: (db: PoolClient) => Promise<T>): Promise<T> {
  try {
    return await withTransaction(fn);
  } catch (err) {
    if (err instanceof ContactKeysUnavailable) throw unavailable("CONTACT_KEYS_UNAVAILABLE", "Contact data cannot be stored now");
    if ((err as { code?: string }).code === "23505") throw conflict("DUPLICATE", "An entry with this value already exists");
    if ((err as { code?: string }).code === "23503") throw notFound("The group or contact does not exist");
    throw err;
  }
}

export async function createContact(operatorId: string, input: { label: string; phone?: string; email?: string }): Promise<string> {
  const phone = input.phone ? normalizePhone(input.phone) : null;
  const email = input.email ? normalizeEmail(input.email) : null;
  if (!phone && !email) throw badRequest("VALIDATION_FAILED", "A phone number or an email address is required");
  const id = randomUUID();
  return command(async (db) => {
    await db.query(
      `INSERT INTO operational_contact (contact_id, label, phone_cipher, phone_index, phone_masked, email_cipher, email_index, email_masked)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, label(input.label),
        phone && sealContact(phone, `${id}:phone`), phone && contactIndex(phone), phone && maskPhone(phone),
        email && sealContact(email, `${id}:email`), email && contactIndex(email), email && maskEmail(email)],
    );
    await audit(db, operatorId, "contact.create", "operational_contact", id, { phone: !!phone, email: !!email });
    return id;
  });
}

export async function setContactActive(operatorId: string, contactId: string, active: boolean, expectedVersion: number): Promise<void> {
  await command(async (db) => {
    const changed = await query(
      `UPDATE operational_contact SET active = $2, row_version = row_version + 1, updated_at = clock_timestamp()
        WHERE contact_id = $1 AND row_version = $3 RETURNING contact_id`,
      [contactId, active, expectedVersion], db,
    );
    if (!changed.length) throw conflict("VERSION_CONFLICT", "The contact changed or does not exist");
    await audit(db, operatorId, active ? "contact.activate" : "contact.deactivate", "operational_contact", contactId);
  });
}

/** A changed address loses its verification and every code sent to the old one. */
export async function updateContactAddress(
  operatorId: string, contactId: string, input: { phone?: string; email?: string }, expectedVersion: number,
): Promise<void> {
  const changes = [
    ...(input.phone ? [{ name: "phone", channel: "sms", value: normalizePhone(input.phone), mask: maskPhone }] : []),
    ...(input.email ? [{ name: "email", channel: "email", value: normalizeEmail(input.email), mask: maskEmail }] : []),
  ];
  if (!changes.length) throw badRequest("VALIDATION_FAILED", "A phone number or an email address is required");
  await command(async (db) => {
    const current = await query<{ row_version: number }>(
      "SELECT row_version FROM operational_contact WHERE contact_id = $1 FOR UPDATE", [contactId], db,
    );
    if (current[0]?.row_version !== expectedVersion) throw conflict("VERSION_CONFLICT", "The contact changed or does not exist");
    for (const c of changes) {
      await db.query(
        `UPDATE operational_contact SET ${c.name}_cipher = $2, ${c.name}_index = $3, ${c.name}_masked = $4,
                ${c.name}_verified_at = NULL, updated_at = clock_timestamp() WHERE contact_id = $1`,
        [contactId, sealContact(c.value, `${contactId}:${c.name}`), contactIndex(c.value), c.mask(c.value)],
      );
      await db.query(
        `UPDATE contact_verification SET invalidated_at = clock_timestamp()
          WHERE contact_id = $1 AND channel = $2 AND consumed_at IS NULL AND invalidated_at IS NULL`,
        [contactId, c.channel],
      );
    }
    await db.query("UPDATE operational_contact SET row_version = row_version + 1 WHERE contact_id = $1", [contactId]);
    await audit(db, operatorId, "contact.change_address", "operational_contact", contactId, { changed: changes.map((c) => c.name) });
  });
}

export async function listContacts(): Promise<MaskedContact[]> {
  return query<MaskedContact>(
    `SELECT contact_id AS "contactId", label, phone_masked AS phone, email_masked AS email,
            phone_verified_at IS NOT NULL AS "phoneVerified", email_verified_at IS NOT NULL AS "emailVerified",
            phone_verified_at AS "phoneVerifiedAt", email_verified_at AS "emailVerifiedAt",
            active, row_version AS version
       FROM operational_contact ORDER BY label, contact_id`,
  );
}

export async function createGroup(operatorId: string, name: string): Promise<string> {
  const id = randomUUID();
  return command(async (db) => {
    await db.query("INSERT INTO recipient_group (group_id, name) VALUES ($1, $2)", [id, label(name)]);
    await audit(db, operatorId, "group.create", "recipient_group", id);
    return id;
  });
}

/** A disabled group keeps its members and routes and receives nothing. */
export async function setGroupActive(operatorId: string, groupId: string, active: boolean): Promise<void> {
  await command(async (db) => {
    const changed = await query("UPDATE recipient_group SET active = $2 WHERE group_id = $1 RETURNING group_id", [groupId, active], db);
    if (!changed.length) throw notFound("The group does not exist");
    await audit(db, operatorId, active ? "group.activate" : "group.deactivate", "recipient_group", groupId);
  });
}

export async function setMembership(operatorId: string, groupId: string, contactId: string, member: boolean): Promise<void> {
  await command(async (db) => {
    const changed = await db.query(
      member
        ? "INSERT INTO recipient_group_member (group_id, contact_id) VALUES ($1, $2) ON CONFLICT DO NOTHING"
        : "DELETE FROM recipient_group_member WHERE group_id = $1 AND contact_id = $2",
      [groupId, contactId],
    );
    if (changed.rowCount) await audit(db, operatorId, member ? "group.add_member" : "group.remove_member", "recipient_group", groupId, { contactId });
  });
}

export async function setRoute(
  operatorId: string,
  route: { eventType: string; groupId: string; channel: "sms" | "email"; enabled: boolean },
): Promise<void> {
  // A recovery goes to those the earlier alerts addressed: it has no route of its own.
  const routable: readonly string[] = [...SYNC_EVENTS, SCANNER_DISRUPTED];
  if (!routable.includes(route.eventType) || route.eventType === "config.sync_recovered") {
    throw badRequest("VALIDATION_FAILED", "eventType has no approved delivery");
  }
  await command(async (db) => {
    const changed = await db.query(
      route.enabled
        ? "INSERT INTO alert_route (event_type, group_id, channel) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING"
        : "DELETE FROM alert_route WHERE event_type = $1 AND group_id = $2 AND channel = $3",
      [route.eventType, route.groupId, route.channel],
    );
    if (changed.rowCount) {
      await audit(db, operatorId, route.enabled ? "route.add" : "route.remove", "recipient_group", route.groupId,
        { eventType: route.eventType, channel: route.channel });
    }
  });
}

export async function listGroups() {
  return query(
    `SELECT g.group_id AS "groupId", g.name, g.active,
            COALESCE(array_agg(m.contact_id) FILTER (WHERE m.contact_id IS NOT NULL), '{}') AS members
       FROM recipient_group g LEFT JOIN recipient_group_member m ON m.group_id = g.group_id
      GROUP BY g.group_id ORDER BY g.name, g.group_id`,
  );
}

export async function listRoutes() {
  return query(
    // `reachable`: an active group of this route has an active contact verified on its channel.
    `SELECT r.event_type AS "eventType", r.group_id AS "groupId", r.channel,
            EXISTS (SELECT 1 FROM recipient_group g
                      JOIN recipient_group_member m ON m.group_id = g.group_id
                      JOIN operational_contact c ON c.contact_id = m.contact_id AND c.active
                     WHERE g.group_id = r.group_id AND g.active
                       AND CASE r.channel WHEN 'sms' THEN c.phone_verified_at ELSE c.email_verified_at END IS NOT NULL
            ) AS reachable
       FROM alert_route r ORDER BY r.event_type, r.channel, r.group_id`,
  );
}
