import { randomUUID } from "crypto";
import { query } from "./admin-db";
import { writeAdminAudit } from "./admin-audit";

/** Catalog of Finnotech-capable operations that may be explicitly enabled. Not all are on by default. */
export const FINNOTECH_CAPABILITY_CATALOG = [
  "national_id_inquiry",
  "mobile_ownership",
  "compare_live_video_with_national_card",
  "company_info",
  "authorized_signatories",
] as const;

export type FinnotechCapability = (typeof FINNOTECH_CAPABILITY_CATALOG)[number];

export type ProviderSettingsPublic = {
  version: number;
  providerKey: string;
  displayName: string;
  enabledCapabilities: string[];
  publishedAt: string | null;
  updatedAt: string;
  updatedBy: string;
  /** Explicit: there is no general KYC bypass switch. */
  kycBypassAvailable: false;
};

export type ChecklistSettingsPublic = {
  version: number;
  naturalPerson: string[];
  legalEntity: string[];
  foreign: string[];
  publishedAt: string | null;
  updatedAt: string;
  updatedBy: string;
};

export type SlaSettingsPublic = {
  version: number;
  /** Null means SLA duration is not configured — do not invent defaults. */
  durationHours: number | null;
  clockStartEvent: string | null;
  escalationConfigured: false;
  publishedAt: string | null;
  updatedAt: string;
  updatedBy: string;
  note: string;
};

async function ensureSeedRows(): Promise<void> {
  const now = new Date().toISOString();
  await query(
    `INSERT INTO admin_verification_provider_settings (
       settings_key, version, provider_key, display_name, enabled_capabilities,
       published_at, updated_at, updated_by
     ) VALUES ('default', 1, 'finnotech', 'Finnotech', '[]'::jsonb, NULL, $1, 'system')
     ON CONFLICT (settings_key) DO NOTHING`,
    [now],
  );
  await query(
    `INSERT INTO admin_document_checklist_settings (
       settings_key, version, natural_person, legal_entity, foreign_docs,
       published_at, updated_at, updated_by
     ) VALUES (
       'default', 1,
       '["national_card"]'::jsonb,
       '["company_registration"]'::jsonb,
       '["passport"]'::jsonb,
       NULL, $1, 'system'
     )
     ON CONFLICT (settings_key) DO NOTHING`,
    [now],
  );
  await query(
    `INSERT INTO admin_verification_sla_settings (
       settings_key, version, duration_hours, clock_start_event,
       published_at, updated_at, updated_by
     ) VALUES ('default', 1, NULL, NULL, NULL, $1, 'system')
     ON CONFLICT (settings_key) DO NOTHING`,
    [now],
  );
}

export async function getProviderSettings(): Promise<ProviderSettingsPublic> {
  await ensureSeedRows();
  const { rows } = await query<{
    version: number;
    provider_key: string;
    display_name: string;
    enabled_capabilities: unknown;
    published_at: Date | null;
    updated_at: Date;
    updated_by: string;
  }>(
    `SELECT version, provider_key, display_name, enabled_capabilities, published_at, updated_at, updated_by
     FROM admin_verification_provider_settings WHERE settings_key = 'default'`,
  );
  const r = rows[0]!;
  const caps = Array.isArray(r.enabled_capabilities)
    ? (r.enabled_capabilities as string[])
    : [];
  return {
    version: r.version,
    providerKey: r.provider_key,
    displayName: r.display_name,
    enabledCapabilities: caps,
    publishedAt: r.published_at ? new Date(r.published_at).toISOString() : null,
    updatedAt: new Date(r.updated_at).toISOString(),
    updatedBy: r.updated_by,
    kycBypassAvailable: false,
  };
}

export async function updateProviderSettings(input: {
  actorId: string;
  ipAddress?: string | null;
  enabledCapabilities: string[];
  publish: boolean;
}): Promise<ProviderSettingsPublic> {
  const allowed = new Set<string>(FINNOTECH_CAPABILITY_CATALOG);
  const caps = input.enabledCapabilities.filter((c) => allowed.has(c));
  const current = await getProviderSettings();
  const version = current.version + 1;
  await query(
    `UPDATE admin_verification_provider_settings
     SET version = $1,
         enabled_capabilities = $2::jsonb,
         published_at = CASE WHEN $3 THEN NOW() ELSE published_at END,
         updated_at = NOW(),
         updated_by = $4
     WHERE settings_key = 'default'`,
    [version, JSON.stringify(caps), input.publish, input.actorId],
  );
  await query(
    `INSERT INTO admin_verification_settings_version (
       version_id, settings_type, version, payload, published, created_at, created_by
     ) VALUES ($1,'provider',$2,$3::jsonb,$4,NOW(),$5)`,
    [
      randomUUID(),
      version,
      JSON.stringify({
        providerKey: "finnotech",
        enabledCapabilities: caps,
      }),
      input.publish,
      input.actorId,
    ],
  );
  await writeAdminAudit({
    adminActorId: input.actorId,
    action: input.publish
      ? "admin.kyc.provider.publish"
      : "admin.kyc.provider.update",
    status: "success",
    targetResourceId: "verification_provider:default",
    ipAddress: input.ipAddress,
    detail: { version, enabledCapabilities: caps, publish: input.publish },
  });
  return getProviderSettings();
}

export async function getChecklistSettings(): Promise<ChecklistSettingsPublic> {
  await ensureSeedRows();
  const { rows } = await query<{
    version: number;
    natural_person: unknown;
    legal_entity: unknown;
    foreign_docs: unknown;
    published_at: Date | null;
    updated_at: Date;
    updated_by: string;
  }>(
    `SELECT version, natural_person, legal_entity, foreign_docs, published_at, updated_at, updated_by
     FROM admin_document_checklist_settings WHERE settings_key = 'default'`,
  );
  const r = rows[0]!;
  const asList = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);
  return {
    version: r.version,
    naturalPerson: asList(r.natural_person),
    legalEntity: asList(r.legal_entity),
    foreign: asList(r.foreign_docs),
    publishedAt: r.published_at ? new Date(r.published_at).toISOString() : null,
    updatedAt: new Date(r.updated_at).toISOString(),
    updatedBy: r.updated_by,
  };
}

export async function updateChecklistSettings(input: {
  actorId: string;
  ipAddress?: string | null;
  naturalPerson: string[];
  legalEntity: string[];
  foreign: string[];
  publish: boolean;
}): Promise<ChecklistSettingsPublic> {
  const current = await getChecklistSettings();
  const version = current.version + 1;
  const clean = (arr: string[]) =>
    arr.map((s) => String(s).trim()).filter(Boolean).slice(0, 50);
  const naturalPerson = clean(input.naturalPerson);
  const legalEntity = clean(input.legalEntity);
  const foreign = clean(input.foreign);
  await query(
    `UPDATE admin_document_checklist_settings
     SET version = $1,
         natural_person = $2::jsonb,
         legal_entity = $3::jsonb,
         foreign_docs = $4::jsonb,
         published_at = CASE WHEN $5 THEN NOW() ELSE published_at END,
         updated_at = NOW(),
         updated_by = $6
     WHERE settings_key = 'default'`,
    [
      version,
      JSON.stringify(naturalPerson),
      JSON.stringify(legalEntity),
      JSON.stringify(foreign),
      input.publish,
      input.actorId,
    ],
  );
  await query(
    `INSERT INTO admin_verification_settings_version (
       version_id, settings_type, version, payload, published, created_at, created_by
     ) VALUES ($1,'checklist',$2,$3::jsonb,$4,NOW(),$5)`,
    [
      randomUUID(),
      version,
      JSON.stringify({ naturalPerson, legalEntity, foreign }),
      input.publish,
      input.actorId,
    ],
  );
  await writeAdminAudit({
    adminActorId: input.actorId,
    action: input.publish
      ? "admin.kyc.checklist.publish"
      : "admin.kyc.checklist.update",
    status: "success",
    targetResourceId: "document_checklist:default",
    ipAddress: input.ipAddress,
    detail: { version, publish: input.publish },
  });
  return getChecklistSettings();
}

export async function getSlaSettings(): Promise<SlaSettingsPublic> {
  await ensureSeedRows();
  const { rows } = await query<{
    version: number;
    duration_hours: number | null;
    clock_start_event: string | null;
    published_at: Date | null;
    updated_at: Date;
    updated_by: string;
  }>(
    `SELECT version, duration_hours, clock_start_event, published_at, updated_at, updated_by
     FROM admin_verification_sla_settings WHERE settings_key = 'default'`,
  );
  const r = rows[0]!;
  return {
    version: r.version,
    durationHours: r.duration_hours,
    clockStartEvent: r.clock_start_event,
    escalationConfigured: false,
    publishedAt: r.published_at ? new Date(r.published_at).toISOString() : null,
    updatedAt: new Date(r.updated_at).toISOString(),
    updatedBy: r.updated_by,
    note:
      r.duration_hours == null
        ? "SLA duration is not configured. Numeric defaults, pause rules, and escalation recipients are OPEN and are not invented."
        : "SLA duration is configured; escalation recipients remain OPEN and are not invented.",
  };
}

export async function updateSlaSettings(input: {
  actorId: string;
  ipAddress?: string | null;
  durationHours: number | null;
  clockStartEvent: string | null;
  publish: boolean;
}): Promise<SlaSettingsPublic> {
  if (input.durationHours != null) {
    if (!Number.isFinite(input.durationHours) || input.durationHours <= 0) {
      throw new Error("SLA_DURATION_INVALID");
    }
  }
  const current = await getSlaSettings();
  const version = current.version + 1;
  await query(
    `UPDATE admin_verification_sla_settings
     SET version = $1,
         duration_hours = $2,
         clock_start_event = $3,
         published_at = CASE WHEN $4 THEN NOW() ELSE published_at END,
         updated_at = NOW(),
         updated_by = $5
     WHERE settings_key = 'default'`,
    [
      version,
      input.durationHours,
      input.clockStartEvent,
      input.publish,
      input.actorId,
    ],
  );
  await query(
    `INSERT INTO admin_verification_settings_version (
       version_id, settings_type, version, payload, published, created_at, created_by
     ) VALUES ($1,'sla',$2,$3::jsonb,$4,NOW(),$5)`,
    [
      randomUUID(),
      version,
      JSON.stringify({
        durationHours: input.durationHours,
        clockStartEvent: input.clockStartEvent,
      }),
      input.publish,
      input.actorId,
    ],
  );
  await writeAdminAudit({
    adminActorId: input.actorId,
    action: input.publish ? "admin.kyc.sla.publish" : "admin.kyc.sla.update",
    status: "success",
    targetResourceId: "verification_sla:default",
    ipAddress: input.ipAddress,
    detail: {
      version,
      durationHours: input.durationHours,
      publish: input.publish,
    },
  });
  return getSlaSettings();
}
