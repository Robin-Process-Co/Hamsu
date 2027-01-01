/** Shapes the configuration screens read from the Admin API (Decision D-153). */
export type ConfigSetting = {
  key: string;
  category: "publishing" | "competition" | "allocation" | "fees" | "documents" | "retention";
  type: "integer" | "decimal" | "enum" | "string" | "string_list" | "tariff_schedule" | "weekly_hours";
  unit: "hours" | "minutes" | "seconds" | "bytes" | "percent" | "points" | "count" | "days" | "months" | null;
  labelEn: string;
  labelFa: string;
  min?: number;
  allowed?: string[];
  mustInclude?: string[];
  requires?: string[];
  consumers: string[];
  decisions: string[];
  status: "approved" | "open";
  documented?: { value: unknown; source: string };
};

export type ConfigEntry = { settingKey: string; value: unknown };
export type ConfigCurrent = { configVersionId: string | null; versionNo: number; publishedAt: string | null; publishedBy: string | null; entries: ConfigEntry[] };
export type ConfigConsumer = { consumer: string; appliedVersionNo: number | null; reportedAt: string | null };
export type ConfigDraftStatus = "draft" | "pending_approval" | "approved" | "rejected" | "published" | "superseded" | "withdrawn";

export type ConfigDraft = {
  draftId: string;
  settingKey: string;
  value: unknown;
  note: string | null;
  status: ConfigDraftStatus;
  revision: number;
  createdBy: string;
  authorIds: string[];
  createdAt: string;
  updatedAt: string;
  baseVersionNo: number;
  publishedConfigVersionId: string | null;
  decision: { approverId: string; decision: "approved" | "rejected"; justification: string | null; decidedAt: string; draftRevision: number } | null;
  approvalValid: boolean;
};

export type ConfigOverview = {
  settings: ConfigSetting[];
  current: ConfigCurrent;
  consumers: ConfigConsumer[];
  drafts: ConfigDraft[];
  actors: Record<string, string>;
  me: { id: string; permissions: string[]; superAdmin?: boolean };
};

/** The days of the week in the order they are shown; also the keys of a `weekly_hours` value (Decision D-262). */
export const WEEKDAYS = ["saturday", "sunday", "monday", "tuesday", "wednesday", "thursday", "friday"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
/** One day in the editor: undecided, closed, or a window as it was typed. */
export type ConfigEditorDay = { state: "" | "open" | "closed"; open: string; close: string };
export type ConfigEditorWeek = Record<Weekday, ConfigEditorDay>;

export type ConfigTier = { upTo: string | null; percent: string };
export type ConfigDraftEvent = { action: string; actorId: string; at: string; revision: number; value?: unknown; previous?: unknown; note?: string };
/** Who took part in one published change (Decision D-160). Versions published before it carry only the first four fields. */
export type ConfigEvidence = {
  settingKey: string;
  draftId: string;
  authorId: string;
  approverId: string;
  contributorIds?: string[];
  /** `self`: approved by a person who also wrote it, which only the Super Admin may do (D-193). Absent in older versions, where every approval was independent. */
  approval?: "self" | "independent";
  draftRevision?: number | null;
  approvedAt?: string | null;
  publisherId?: string;
  history?: ConfigDraftEvent[];
};
export type ConfigChangedKey = { settingKey: string; previous: unknown; value: unknown };
export type ConfigVersionHead = { configVersionId: string; versionNo: number; publishedAt: string; publishedBy: string; changedKeys: ConfigChangedKey[]; isCurrent: boolean };
export type ConfigVersionDetail = ConfigVersionHead & {
  entries: ConfigEntry[];
  approvalEvidence: ConfigEvidence[];
  /** How the publisher was authenticated (Decision D-161); null for versions published before it. Never a token. */
  publicationAuth?: { clientId: string; operatorId: string; sessionId: string; permission: string; superAdmin?: boolean; requestId: string | null } | null;
};
export type ConfigAuditEntry = { at: string; actorId: string; action: string; status: string; target: string | null; detail: Record<string, unknown> | null };
