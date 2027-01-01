/**
 * The registry of Admin permission keys (`Docs/rbac.md` §15; D-189, D-191): one row per key and no other
 * place that decides what a key is. Runtime authorization comes only from this table. Text in a document,
 * or a key's presence in the database, never authorizes anything.
 *
 * - `holder: "delegable"`: held by the Super Admin and by others through an explicit grant.
 * - `holder: "super_admin"`: held by the Super Admin only; a grant row never counts.
 * - `state: "active"`: approved, and the function behind it exists.
 * - `state: "awaiting"`: the name is approved, its function is not released. Held by nobody. The release
 *   of the function changes this one word.
 * - `state: "disabled"`: closed for everybody by an owner decision, the Super Admin included.
 * - `grantPage`: the permissions page can grant it today. A delegable key without it is not forbidden to
 *   delegate; its grant workflow is not built yet.
 */
export type PermissionDefinition = {
  readonly key: string;
  readonly holder: "delegable" | "super_admin";
  readonly state: "active" | "awaiting" | "disabled";
  readonly grantPage: boolean;
  readonly decision: string;
};

/** SMTP connection settings and write-only credential replacement. */
export const SMTP_MANAGE = "smtp:manage";
/** Registration verification-email delivery report. */
export const REGISTRATION_EMAIL_DELIVERY_VIEW = "registration_email_delivery:view";
/** Finnotech credential and service settings. */
export const FINNOTECH_MANAGE = "finnotech:manage";
/** Read-only Admin users directory. */
export const IDENTITY_USERS_VIEW = "identity:users:view";
/** Read-only Admin organizations directory. */
export const IDENTITY_ORGANIZATIONS_VIEW = "identity:organizations:view";
/** KYC/KYB review queues and case workspace view. */
export const KYC_QUEUE_VIEW = "kyc:queue:view";
/** Preliminary review: request missing information. */
export const KYC_PRELIMINARY_REVIEW = "kyc:preliminary:review";
/** View the product catalog, templates and catalog audit. */
export const CATALOG_VIEW = "catalog:view";
/** Edit categories, products, reference lists and draft templates. */
export const CATALOG_MANAGE = "catalog:manage";
/** Publish a draft specification template written by someone else. */
export const CATALOG_PUBLISH = "catalog:publish";
/** Review opportunity documents before publication. */
export const OPPORTUNITY_DOCUMENT_REVIEW = "opportunity_document:review";
/** View settings, drafts, published versions, audit and synchronization status. */
export const CONFIG_VIEW = "config:view";
/** Create, edit, submit and withdraw configuration drafts. */
export const CONFIG_MANAGE = "config:manage";
/** Approve or reject a configuration draft written by someone else. */
export const CONFIG_APPROVE = "config:approve";
/** Publish approved configuration drafts as a new version. */
export const CONFIG_PUBLISH = "config:publish";
/** View the terms, the privacy policy, the consent texts, their drafts and the counts of acceptances. */
export const LEGAL_TEXT_VIEW = "legal_text:view";
/** Write and submit drafts of these texts. */
export const LEGAL_TEXT_MANAGE = "legal_text:manage";
/** Publish or return a submitted draft that others wrote. */
export const LEGAL_TEXT_PUBLISH = "legal_text:publish";
/** Prepare versions of the evidence policy for foreign persons and companies, and read them. */
export const EVIDENCE_POLICY_PREPARE = "kyc:evidence_policy:prepare";
/** Approve or end such a version, and read them. */
export const EVIDENCE_POLICY_APPROVE = "kyc:evidence_policy:approve";

/**
 * TASK 15 communications and support keys (D-173). The permissions page grants them only where
 * `COMMUNICATION_GRANTS_ENABLED=true`, which stays unset until acceptance (owner decision of 2026-12-25).
 */
export const COMMUNICATION_PERMISSIONS: readonly string[] = [
  "communications:view",
  "communications:recipients_manage",
  "communications:templates_manage",
  "communications:templates_publish",
  "communications:channels_manage",
  "communications:delivery_view",
  "communications:delivery_retry",
  "support:view",
  "support:handle",
  "support:assign",
  "support:manage",
  "support:reports_view",
];

const granted = (key: string, decision: string): PermissionDefinition =>
  ({ key, decision, holder: "delegable", state: "active", grantPage: true });
const withoutPage = (key: string, decision: string): PermissionDefinition =>
  ({ key, decision, holder: "delegable", state: "active", grantPage: false });
const awaiting = (key: string, holder: PermissionDefinition["holder"], decision: string): PermissionDefinition =>
  ({ key, decision, holder, state: "awaiting", grantPage: false });

export const PERMISSION_REGISTRY: readonly PermissionDefinition[] = [
  granted(SMTP_MANAGE, "D-128, D-129"),
  granted(FINNOTECH_MANAGE, "D-139"),
  granted(REGISTRATION_EMAIL_DELIVERY_VIEW, "D-133"),
  granted(IDENTITY_USERS_VIEW, "D-142"),
  granted(IDENTITY_ORGANIZATIONS_VIEW, "D-142"),
  granted(KYC_QUEUE_VIEW, "D-144"),
  granted(KYC_PRELIMINARY_REVIEW, "D-144"),
  granted("kyc:decide", "D-076"),
  granted(CATALOG_VIEW, "D-149"),
  granted(CATALOG_MANAGE, "D-149"),
  granted(CATALOG_PUBLISH, "D-149, D-150"),
  granted(OPPORTUNITY_DOCUMENT_REVIEW, "D-149"),
  granted(CONFIG_VIEW, "D-154"),
  granted(CONFIG_MANAGE, "D-154"),
  granted(CONFIG_APPROVE, "D-154"),
  granted(CONFIG_PUBLISH, "D-154"),
  granted(LEGAL_TEXT_VIEW, "D-347"),
  granted(LEGAL_TEXT_MANAGE, "D-347"),
  granted(LEGAL_TEXT_PUBLISH, "D-347"),
  granted(EVIDENCE_POLICY_PREPARE, "D-318, D-356"),
  granted(EVIDENCE_POLICY_APPROVE, "D-318, D-356"),

  withoutPage("audit:view", "D-071"),
  withoutPage("audit:export", "D-071"),
  withoutPage("opportunity:cancel", "D-075"),
  withoutPage("opportunity:review", "D-191"),
  withoutPage("competition:monitor", "D-192"),
  withoutPage("result_confirmation:view", "D-323"),
  withoutPage("result_confirmation:review", "D-323"),
  withoutPage("result_confirmation:extend", "D-323"),
  withoutPage("confirmation_disruption:report", "D-325, D-356"),
  withoutPage("confirmation_disruption:validate", "D-325, D-356"),
  withoutPage("organizer:clear_under_review", "D-079"),
  withoutPage("organizer:reset_self_cancel_count", "D-081"),
  withoutPage("invoice:view", "D-185"),
  withoutPage("payment:confirm", "D-005"),
  withoutPage("system_monitoring:view", "D-206"),

  // Manual retry waits for an approved retry policy (`rbac.md` §15); there is none yet.
  ...COMMUNICATION_PERMISSIONS.map((key) => key === "communications:delivery_retry"
    ? awaiting(key, "delegable", "D-173")
    : (process.env.COMMUNICATION_GRANTS_ENABLED === "true" ? granted : withoutPage)(key, "D-173")),

  { key: "fx:resolve_hold", decision: "D-078", holder: "super_admin", state: "active", grantPage: false },

  awaiting("opportunity:approve", "delegable", "D-191"),
  awaiting("opportunity:reject", "delegable", "D-191"),
  // The service refuses to close a case until it is decided what happens to the freed quantity.
  awaiting("result_confirmation:cancel", "delegable", "D-323"),
  awaiting("system_monitoring:configure", "super_admin", "D-206"),
  awaiting("system:maintenance", "super_admin", "D-204"),
  awaiting("financial:invoice_issuance", "super_admin", "D-205"),

  { key: "offer:invalidate", decision: "D-192", holder: "super_admin", state: "disabled", grantPage: false },
];
