/** Shapes the configuration screens read from the Admin API (Decision D-153). */
export type ConfigSetting = {
  key: string;
  category: "publishing" | "competition" | "allocation" | "fees" | "documents";
  type: "integer" | "decimal" | "enum" | "string" | "string_list";
  unit: "hours" | "minutes" | "seconds" | "bytes" | "percent" | "points" | "count" | null;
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
  me: { id: string; permissions: string[] };
};

export type ConfigChangedKey = { settingKey: string; previous: unknown; value: unknown };
export type ConfigVersionHead = { configVersionId: string; versionNo: number; publishedAt: string; publishedBy: string; changedKeys: ConfigChangedKey[]; isCurrent: boolean };
export type ConfigVersionDetail = ConfigVersionHead & {
  entries: ConfigEntry[];
  approvalEvidence: Array<{ settingKey: string; draftId: string; authorId: string; approverId: string }>;
};
export type ConfigAuditEntry = { at: string; actorId: string; action: string; status: string; target: string | null; detail: Record<string, unknown> | null };
