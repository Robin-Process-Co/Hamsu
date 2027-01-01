# Data Models (Authoritative, MVP)

Decision D-239 (approved, not yet implemented): Verified corresponds to `approved`; Revoked is a new status distinct from `rejected` (a request that was never valid); the other statuses stay. TD-026: the state of the verification and the state of a new request are kept apart until a renewal is approved.

## Source, scope, and ownership

- **Authority:** This Markdown file under `Docs/`, authorized by Decisions D-102, D-115, and D-116, and listed under Decision D-002 official filenames (as amended by D-102).
- **Style:** Authoritative **logical schema** for Flyway baselines (D-084). Column types below are logical PostgreSQL types. Storage parameters and extra non-invariant indexes may be added in Flyway without a new Decision when they do not change keys, nullability, or business meaning.
- **Non-duplication:** Formulas, permissions, and state-transition **guards** remain with domain owners. This document owns durable shape, keys, and isolation invariants.
- **Conventions:**
  - Primary keys are UUID unless noted.
  - Cross-service references are **opaque UUIDs only**—**no cross-database foreign keys**.
  - Money/quantity/score exact values: `NUMERIC` (no float). API edge remains decimal strings per architecture.
  - Timestamps: `TIMESTAMPTZ` stored UTC; display `Asia/Tehran`.
  - Enumerations listed as constrained `TEXT` (or PostgreSQL `CHECK`) unless a later Decision mandates native ENUM types.
  - Append-only where stated (audit, offer versions, corrections).

Documentation gate cleared (D-127). This artifact remains a satisfied gate dependency (D-102). Physical Flyway migrations implement only ratified logical models.

---

## 0. Cross-cutting invariants and shared tables

### 0.1 Invariants

1. One schema owner per database; cross-service table access prohibited.
2. Admin DB vs main plane: D-054–D-060; config publish → `PG-config` (D-103/D-104).
3. Redis is the idempotency SoR (D-062); not modeled as SQL.
4. Event envelope minimum: `event_id`, `timestamp`, `aggregate_id`, `actor_id` or `anonymous_alias`, `payload`, `schema_version` (D-065).
5. Party id of a person or a legal entity = the generated `trading_party_id` (D-172, replacing the values of D-114/D-115).

### 0.2 Shared pattern: `outbox_message` (per publishing service DB)

Present in each main-plane DB that publishes domain events.

- `outbox_id` UUID PK
- `event_id` UUID NOT NULL UNIQUE (envelope id)
- `aggregate_id` UUID NOT NULL
- `event_type` TEXT NOT NULL
- `schema_version` INT NOT NULL
- `payload` JSONB NOT NULL
- `headers` JSONB NULL (optional trace ids, etc.)
- `status` TEXT NOT NULL CHECK (`pending` | `published` | `failed`)
- `created_at` TIMESTAMPTZ NOT NULL
- `published_at` TIMESTAMPTZ NULL
- `attempt_count` INT NOT NULL DEFAULT 0
- `last_error` TEXT NULL

Indexes: `(status, created_at)` for poller; `(aggregate_id)`.

### 0.3 Shared pattern: `scheduled_job` (per scheduling service DB)

Lease semantics per Decision D-082.

- `job_id` UUID PK
- `job_type` TEXT NOT NULL
- `aggregate_id` UUID NULL
- `payload` JSONB NULL
- `run_at` TIMESTAMPTZ NOT NULL
- `status` TEXT NOT NULL CHECK (`pending` | `leased` | `succeeded` | `failed` | `cancelled`)
- `attempt_count` INT NOT NULL DEFAULT 0
- `lease_owner` TEXT NULL
- `lease_expires_at` TIMESTAMPTZ NULL
- `last_error` TEXT NULL
- `created_at` TIMESTAMPTZ NOT NULL
- `updated_at` TIMESTAMPTZ NOT NULL

Indexes: `(status, run_at)` for claimers; `(job_type, aggregate_id)`.

### 0.4 Shared pattern: `config_local_read_model` (optional per consumer DB)

Non-authoritative copy under D-104/D-116. Must support full API resync.

- `setting_key` TEXT NOT NULL
- `config_version_id` UUID NOT NULL
- `value` JSONB NOT NULL
- `updated_at` TIMESTAMPTZ NOT NULL
- PRIMARY KEY (`setting_key`) or (`setting_key`, `config_version_id`) as implemented consistently with “current only” vs versioned cache—MVP default: PK `setting_key` holding latest applied published values plus `config_version_id` column.

In-process memory cache TTL default **60 seconds**, Admin-overridable (D-116).

**Synchronization (D-153).** The table is written only by the service's synchronization with `config-service`: the whole table is replaced in one transaction by a newer published snapshot. Nothing else populates it; operational SQL into this table is not a supported mechanism. Each consumer also keeps one row of state:

`config_sync_state`: `singleton` BOOLEAN PK; `applied_version_no` BIGINT NOT NULL DEFAULT 0; `applied_config_version_id` UUID NULL; `last_synced_at` TIMESTAMPTZ NULL; `last_attempt_at` TIMESTAMPTZ NULL; `last_error` TEXT NULL. `applied_version_no` never decreases. D-157 adds `stale_alerted_at` and `blocked_alerted_at` TIMESTAMPTZ NULL: when the 300-second and 900-second alerts of the current outage were raised; both are cleared on recovery. The synchronization age is measured from `last_synced_at`.

---

## 1. Admin DB (`Admin DB`)

**Plane:** Administrative only (D-057). Main-app services never connect here.

**Tables and login (D-190).** `infra/postgres/admin-schema.sql` holds the tables. The owner of the database applies it at every release; the panel creates and changes no table. The panel signs in as `hamsu_admin_runtime` (`infra/postgres/admin-runtime-role.sql`), which has no `DELETE` on any table. `admin_panel_audit`, `admin_config_approval` and `admin_config_draft_event` can only be added to and read. In `admin_permission_grant` only `revoked_at` can be changed, in `admin_operator_account` only the columns of its lifecycle, in `admin_operator_identity` nothing. The panel refuses to work with a login that could change those three tables.

### 1.1 `admin_config_draft`

- `draft_id` UUID PK
- `setting_key` TEXT NOT NULL
- `draft_payload` JSONB NOT NULL
- `status` TEXT NOT NULL CHECK (`draft` | `pending_approval` | `approved` | `rejected` | `published` | `superseded`)
- `created_by_admin_actor_id` TEXT NOT NULL
- `created_at` TIMESTAMPTZ NOT NULL
- `updated_at` TIMESTAMPTZ NOT NULL
- `published_config_version_id` UUID NULL (opaque id assigned after successful publish into `PG-config`)
- `revision` INTEGER NOT NULL DEFAULT 1 — raised by every edit (D-153)
- `author_ids` JSONB NOT NULL — every operator who created or edited the draft (D-153)
- `base_version_no` BIGINT NOT NULL — published version the draft was last compared with
- `publication_id` UUID NULL — set while the draft is part of a publication request (D-153)

`status` also allows `withdrawn` (D-153): the author gave the draft up before publication. `draft_payload` holds `{ "value": …, "note": … }` for one setting.

Indexes: unique `(setting_key)` where `status` is `draft`, `pending_approval`, `approved` or `rejected` (one open draft per setting); `(updated_at)`.

**SMTP / gateway secrets (D-128 / D-129):** Admin Panel management of outbound SMTP settings (`admin-panel.md` Communications) must not place SMTP passwords or equivalent secret material in `draft_payload`. Non-secret connection metadata and opaque **secret references** (shape TBD) may appear only after an explicit further Decision; plaintext credentials remain in the approved secret store (`architecture.md` §8.4 / D-122), not in Admin DB configuration drafts. D-129 settles access assignment only; D-128 / D-129 do not mark the capability implemented.

### 1.2 `admin_config_approval`

- `approval_id` UUID PK
- `draft_id` UUID NOT NULL FK → `admin_config_draft.draft_id`
- `approver_admin_actor_id` TEXT NOT NULL
- `decision` TEXT NOT NULL CHECK (`approved` | `rejected`)
- `justification` TEXT NULL
- `decided_at` TIMESTAMPTZ NOT NULL
- `draft_revision` INTEGER NOT NULL — the draft revision the decision was given on; a decision on an older revision is not valid (D-153)

Indexes: `(draft_id, decided_at)`.

### 1.2a `admin_config_draft_event` (D-160)

Append-only history of a draft; a trigger refuses UPDATE and DELETE. One row per action, written in the transaction that performs the action.

- `event_id` UUID PK
- `draft_id` UUID NOT NULL FK → `admin_config_draft`
- `draft_revision` INT NOT NULL
- `action` TEXT NOT NULL (`create` | `edit` | `submit` | `withdraw` | `approve` | `reject` | `publish`)
- `admin_actor_id` TEXT NOT NULL (Admin IdP subject)
- `occurred_at` TIMESTAMPTZ NOT NULL
- `value` JSONB NULL, `previous_value` JSONB NULL
- `note` TEXT NULL

Indexes: `(draft_id, occurred_at)`.

### 1.3 `admin_panel_audit`

- `panel_audit_id` UUID PK
- `timestamp` TIMESTAMPTZ NOT NULL
- `admin_actor_id` TEXT NOT NULL
- `action` TEXT NOT NULL
- `target_resource_id` TEXT NULL
- `ip_address` TEXT NULL
- `status` TEXT NOT NULL
- `detail` JSONB NULL

Indexes: `(timestamp)`; `(admin_actor_id, timestamp)`.

Append-only: the panel's login has only `SELECT` and `INSERT`, and a trigger refuses `UPDATE`, `DELETE` and `TRUNCATE` for the owner of the database as well. A superuser of the database server could still switch the trigger off. The owner `hamsu_admin` is such a superuser, and the identity provider of the administrators (`keycloak-admin`) still signs in to the same server with it; a login of its own for that service belongs to the least-privilege work. Keeping a copy outside this server is not decided.

### 1.4 Admin IdP–related state

Prefer **IdP-native** storage (D-116). This database must not become a second password SoR. If the chosen Admin IdP requires collocated artifacts, store only those product-required rows—do not invent a parallel trading-user directory.

### 1.5 `admin_super_admin_singleton` (D-130 / D-131 product-required)

Tracks the single Super Admin linkage and setup completion flags. Passwords and TOTP secrets remain in the Admin IdP.

- `singleton_key` TEXT PK CHECK (`singleton_key` = `super_admin`)
- `keycloak_user_id` TEXT NOT NULL UNIQUE
- `username` TEXT NOT NULL
- `password_changed_at` TIMESTAMPTZ NULL
- `totp_verified_at` TIMESTAMPTZ NULL
- `recovery_at` TIMESTAMPTZ NULL
- `created_at` TIMESTAMPTZ NOT NULL
- `updated_at` TIMESTAMPTZ NOT NULL

### 1.6 `admin_auth_session` (Admin Panel session / setup gating)

- `session_id` UUID PK
- `keycloak_user_id` TEXT NOT NULL
- `state` TEXT NOT NULL CHECK (`setup_password` | `setup_totp` | `active`)
- `created_at` TIMESTAMPTZ NOT NULL
- `last_activity_at` TIMESTAMPTZ NOT NULL
- `absolute_expires_at` TIMESTAMPTZ NOT NULL
- `revoked_at` TIMESTAMPTZ NULL
- `pending_totp_secret_ciphertext` TEXT NULL
- `refresh_token_ciphertext` TEXT NULL
- `principal_kind` TEXT NULL CHECK (`super_admin` | `operator`). Without a value the session belongs to nobody in particular; it never means the Super Admin, and the panel ends it.

Indexes: `(keycloak_user_id, revoked_at)`; `(absolute_expires_at)`.

### 1.7 `admin_operator_account` (D-164)

The operators of the Admin Panel. Columns and states: `proposals/admin-operator-lifecycle.md` §6.3 and §6.4. The database itself enforces them, for every writer:

- An account starts in `provisioning`. `rejected` and `offboarded` are final. Every other change of state follows §6.4.
- Each change raises `version` by one; a writer with an older state is refused.
- `registry_id`, `username`, `created_by` and `created_at` never change. `keycloak_user_id` is set once and is never the Super Admin's.
- `setup_password` needs an expiry of the first password, `setup_totp` a changed password, `active` both a changed password and a verified code. A suspended account keeps what its previous state needs.
- Suspension and offboarding need a reason.
- No row is deleted (O-7).

Passwords, TOTP secrets and person identifiers are not stored here. The panel reads the table at sign-in and on every request of an operator; nothing in it creates or changes an account yet.

### 1.8 `admin_operator_identity` (D-165)

- `registry_id` UUID FK, `kind` (`national_id` | `passport`), PK (`registry_id`, `kind`)
- `claim_id` UUID UNIQUE: the claim in `identity-service`
- `hint` TEXT, at most the last three characters

Only added to and read.

### 1.9 `admin_login_throttle` (O-6)

Failed sign-ins per name and source address: `username_sha256`, `source_ip` (PK together), `failures`, `last_failure_at`, `blocked_until`. The name is kept as an HMAC-SHA-256 with a key of the panel, because people type passwords into the wrong field. After 5 failures the pair waits 60 seconds, 60 more for every further 5, at most 15 minutes; failures are forgotten after 12 hours and after a complete sign-in. The wait is read before an attempt and counted after it, so attempts sent at the same moment pass together; the lockout of the identity provider stays behind it. The panel cannot delete rows (D-190): it uses a forgotten row again, and beyond 10,000 rows the oldest one.

---

## 2. `PG-identity` (`identity-service`)

Governing functional specification for registration, authentication, recovery, and KYC initiation: [`user-registration-authentication.md`](user-registration-authentication.md). Admin-plane registration/auth remain out of that document’s scope (D-054–D-060).

**Separation invariant:** Account creation, email verification, mobile recording, mobile ownership match, mobile access verification, individual KYC, company KYB, representative/signing authority, and participation eligibility are **independent** durable facts. Success in one must not be collapsed into another.

### 2.1 `user_account`

The party id for other services is `trading_party_id`, not this PK (D-172). Stable internal account identifier independent of passport/national-ID document numbers.

- `user_account_id` UUID PK
- `keycloak_subject` TEXT NULL UNIQUE (main-app Keycloak subject; assigned when the main-plane IdP user is provisioned/linked under Decision D-126 session/OIDC mapping—Admin IdP subjects must not be stored here)
- `account_category` TEXT NOT NULL CHECK (`iranian_individual` | `non_iranian_individual` | `legal_entity_operator`)
- `email` TEXT NOT NULL
- `email_verified_at` TIMESTAMPTZ NULL
- `password_set_at` TIMESTAMPTZ NULL (null until password created after email verification)
- `first_name` TEXT NULL
- `last_name` TEXT NULL
- `nationality_country_code` TEXT NULL (required path for non-Iranian individuals)
- `registration_lifecycle` TEXT NOT NULL CHECK (`pending_email` | `pending_password` | `active_restricted` | `active` | `deactivated_incomplete`)
- `status` TEXT NOT NULL CHECK (`active` | `disabled` | `pending`)
- `is_foreign` BOOLEAN NOT NULL DEFAULT FALSE
- `created_at` TIMESTAMPTZ NOT NULL
- `updated_at` TIMESTAMPTZ NOT NULL
- `deactivated_at` TIMESTAMPTZ NULL
- `deactivation_reason` TEXT NULL
- `trading_party_id` UUID NULL FK → `trading_party` (§2.2E, D-172): the person, of any nationality; permanent once set; NULL for an account that operates a company

UNIQUE (`email`) among rows where `registration_lifecycle` ≠ `deactivated_incomplete` (exact partial-unique form is physical; business rule: active/pending registrations cannot reuse email of another active account).
Indexes: `(registration_lifecycle, status)`; `(email)`.

**Notes:** Password hashes live in IdP/credential store—not in audit logs. Initial dashboard session requires `email_verified_at` and `password_set_at` in the same valid registration flow. KYC approval does not set participation eligibility by itself.

### 2.1A `iranian_national_identity`

- `user_account_id` UUID PK FK → `user_account.user_account_id`
- `national_id_number` TEXT NOT NULL
- `created_at` TIMESTAMPTZ NOT NULL

UNIQUE (`national_id_number`) for non-deactivated accounts (duplicate national ID blocks new registration). The database constraint covers every account, closed ones included. The number cannot change once the account has a trading party (D-172).

### 2.1B `passport_document`

Non-Iranian (and renewal) passport evidence; stable person remains `user_account_id`.

- `passport_document_id` UUID PK
- `user_account_id` UUID NOT NULL FK → `user_account.user_account_id`
- `country_of_issuance` TEXT NOT NULL (ISO 3166-1 alpha-2; not inferred from nationality alone)
- `passport_number` TEXT NOT NULL
- `legal_name` TEXT NULL, as printed; `nationality_country_codes` TEXT[] NULL, one to five ISO 3166-1 alpha-2 codes; `birth_date` DATE NULL; `expires_on` DATE NULL, the last day of validity (D-209 item 3, D-221 item 1, `V17`). All four or none: rows from before `V17` have none. They are the applicant's statement until a reviewer decides
- `is_current` BOOLEAN NOT NULL DEFAULT TRUE
- `object_key` TEXT NULL, not used: the image is a `verification_document` (§2.6) that names this row
- `created_at` TIMESTAMPTZ NOT NULL
- `superseded_at` TIMESTAMPTZ NULL

UNIQUE (`country_of_issuance`, `passport_number`) among current/active associations (duplicate composite → recover existing account). Renewal updates same `user_account_id` after continuity review.

### 2.1C `mobile_contact`

Distinguishes **recorded** vs **verified** vs **SMS-usable** (spec §§2, 6.5, 9).

- `mobile_contact_id` UUID PK
- `user_account_id` UUID NOT NULL FK → `user_account.user_account_id`
- `e164_number` TEXT NOT NULL
- `country_code` TEXT NOT NULL
- `is_primary` BOOLEAN NOT NULL DEFAULT TRUE
- `recorded_at` TIMESTAMPTZ NOT NULL
- `ownership_match_status` TEXT NOT NULL DEFAULT `not_checked` CHECK (`not_checked` | `matched` | `mismatched` | `indeterminate` | `technical_failure`)
- `access_verified_at` TIMESTAMPTZ NULL (SMS proof-of-access succeeded)
- `manually_verified_at` TIMESTAMPTZ NULL (authorized support mobile verification—non-Iranian)
- `sms_delivery_supported` BOOLEAN NULL (null = unknown; false blocks SMS auth activation)
- `usable_for_recovery` BOOLEAN NOT NULL DEFAULT FALSE (true only when verified for account **and** usable for required SMS challenges)

UNIQUE (`e164_number`) among accounts that still hold the number for active/pending registration (duplicate mobile blocks new Iranian registration). A company account holds the number of its representative (D-282), which may already be on that person's own account; `organization_operator.ceo_identity_evidence_at` says that this person's evidence stands and is cleared with the number or the national code.
Indexes: `(user_account_id, is_primary)`.

**Rules:** Recording a number does not set `access_verified_at` or `usable_for_recovery`. Manual verification ≠ SMS usability. Recovery/method-reset SMS only to `usable_for_recovery` = TRUE.

### 2.1D `terms_acceptance`

- `terms_acceptance_id` UUID PK
- `user_account_id` UUID NOT NULL FK → `user_account.user_account_id`
- `terms_version` TEXT NOT NULL
- `privacy_version` TEXT NOT NULL
- `accepted_at` TIMESTAMPTZ NOT NULL

Once terms and privacy policy are published (§2.2J) the versions are those in force at the start of the registration, taken by the server. Until then fixed names are recorded; they refer to no published text.

### 2.1E `auth_method_setting`

- `user_account_id` UUID PK FK → `user_account.user_account_id`
- `active_method` TEXT NOT NULL CHECK (`email` | `sms` | `totp`) DEFAULT `email`
- `totp_enabled_at` TIMESTAMPTZ NULL
- `updated_at` TIMESTAMPTZ NOT NULL

TOTP secret ciphertext in credential vault / IdP—never in logs or audit payloads. Users cannot disable the code requirement.

### 2.1F `auth_challenge`

Purpose-bound OTP/link challenges (registration email, sign-in, SMS access, recovery, method reset, password reset, replacement-email verification).

- `challenge_id` UUID PK
- `user_account_id` UUID NULL FK (null for pre-account registration request)
- `registration_request_id` UUID NULL
- `purpose` TEXT NOT NULL (e.g. `registration_email_otp` | `sign_in` | `sms_access` | `password_reset` | `method_reset_email_link` | `method_reset_sms` | `username_recovery_sms` | `replacement_email_verify` | `undertaking_acceptance` | `result_confirmation`)
- `subject_id` UUID NULL (identity migration V18): what the code belongs to when its limits count for that and not for the account; a new code then replaces the open one and keeps its wrong attempts
- `destination_hint` TEXT NULL (masked; never store raw OTP)
- `status` TEXT NOT NULL CHECK (`open` | `consumed` | `expired` | `closed_max_attempts` | `superseded`)
- `attempt_count` INT NOT NULL DEFAULT 0
- `send_count` INT NOT NULL DEFAULT 0
- `expires_at` TIMESTAMPTZ NOT NULL
- `restricted_until` TIMESTAMPTZ NULL
- `created_at` TIMESTAMPTZ NOT NULL
- `consumed_at` TIMESTAMPTZ NULL

Indexes: `(user_account_id, purpose, status)`; `(registration_request_id, purpose)`; `(subject_id, purpose)` where set.

Code/link secrets stored hashed or in secure token store—not in audit. Numeric throttle parameters follow the specification (six-digit OTP rules, 15-minute links, etc.) as product requirements already stated in `user-registration-authentication.md` §5–7—not re-invented here.

### 2.1F2 `registration_email_delivery_attempt` (Decision D-133)

Operational Admin report rows for **registration verification-email** SMTP send attempts. Distinct from unimplemented `PG-notification.delivery_attempt` (§7.2). One row per send attempt (including resends); concurrent attempts must not overwrite each other.

- `attempt_id` UUID PK
- `challenge_id` UUID NULL (FK soft-link to `auth_challenge.challenge_id` when known)
- `registration_request_id` UUID NULL
- `recipient_email` TEXT NOT NULL (full address; authorized report viewers may see it unmasked)
- `status` TEXT NOT NULL (e.g. `smtp_accepted` | `smtp_unconfigured` | `smtp_send_failed` — sending-mechanism outcome only; not inbox-confirmed / not email verified)
- `error_code` TEXT NULL (controlled code; never raw provider secrets)
- `error_detail` TEXT NULL (safe short description; sanitized; no OTP/token/body/credential material)
- `attempted_at` TIMESTAMPTZ NOT NULL (retention clock starts here; **180-day** automatic deletion)

Indexes: `(attempted_at DESC)` for listing; `(attempted_at)` for retention cleanup. **Never** store OTP, tokens, message bodies, or SMTP passwords in this table.

### 2.1G `auth_session`

- `session_id` UUID PK
- `user_account_id` UUID NOT NULL FK → `user_account.user_account_id`
- `created_at` TIMESTAMPTZ NOT NULL
- `last_activity_at` TIMESTAMPTZ NOT NULL
- `absolute_expires_at` TIMESTAMPTZ NOT NULL
- `revoked_at` TIMESTAMPTZ NULL
- `revoke_reason` TEXT NULL
- `access_token_ciphertext` TEXT NULL (Decision D-136; AES-256-GCM ciphertext, never the raw token)
- `refresh_token_ciphertext` TEXT NULL (Decision D-136)
- `token_key_version` TEXT NULL
- `access_token_expires_at` TIMESTAMPTZ NULL

Idle 30 minutes / absolute 12 hours per specification §14.1. Background traffic must not extend idle timeout. PostgreSQL remains the only application-session authority.

### 2.1H `security_reauth`

- `reauth_id` UUID PK
- `session_id` UUID NOT NULL FK → `auth_session.session_id`
- `operation_scope` TEXT NOT NULL
- `expires_at` TIMESTAMPTZ NOT NULL
- `consumed_at` TIMESTAMPTZ NULL

Max five-minute validity; restricted to the named operation.

### 2.2 `organization`

Legal-entity party id for other services = `trading_party_id` (NULL until verified, then permanent), not `organization_id` (D-172).

- `organization_id` UUID PK
- `legal_name` TEXT NOT NULL
- `registration_number` TEXT NULL
- `country_of_incorporation` TEXT NULL
- `status` TEXT NOT NULL CHECK (`active` | `disabled` | `pending`)
- `is_foreign` BOOLEAN NOT NULL DEFAULT FALSE
- `kyb_status` TEXT NOT NULL DEFAULT `not_started` (product-facing labels may map later; do not invent DB enums beyond durable need—store as TEXT aligned to verification results)
- `created_at` TIMESTAMPTZ NOT NULL
- `updated_at` TIMESTAMPTZ NOT NULL

Indexes: `(registration_number)` where not null; `(status)`.

Jurisdiction-specific corporate field checklists remain **OPEN** (Decision D-123). Structured registration (D-123 amendment 2026-12-22, identity migration V10): `organization` adds `registration_data_format` (`legacy_text` | `structured`), `company_type`, `company_type_other`, `registration_date` and nullable progressive contact columns (`official_phone`, `postal_code`, `province`, `city`, `registered_address`), and reuses `registration_number` (V7) and `company_national_id` (V9). `organization_operator` adds `ceo_first_name`, `ceo_last_name`, `ceo_nationality_country_code` and nullable `ceo_foreign_identifier`, `ceo_birth_date`, `ceo_mobile_e164`, and reuses `ceo_national_code` (V9). The legacy `company_registration_info` and `ceo_identity_info` columns are kept for existing rows and are nullable for structured rows; check constraints require one complete shape. MVP initial legal-entity attributes follow only the §2.4 minimum named in `user-registration-authentication.md` (legal name, country of incorporation, company registration information, CEO identity information, email)—do not invent extra columns from an unapproved checklist.

### 2.2E `trading_party` (D-172)

One row per verified person or legal entity of any nationality. Identity migration V12.

- `trading_party_id` UUID PK (generated; equals no other id)
- `party_type` TEXT NOT NULL (`legal_entity` | `natural_person`)
- `established_at` TIMESTAMPTZ NOT NULL

### 2.2F `trading_party_identifier` (D-172)

The verified evidence of a party, with its history. Kinds and their rules: `proposals/trading-party-identity.md` §2.1.

- `trading_party_identifier_id` UUID PK
- `trading_party_id` UUID NOT NULL, `party_type` TEXT NOT NULL — FK → `trading_party`
- `identifier_scheme` TEXT NOT NULL (the two Iranian national identifiers, or a kind named by an approved rule)
- `identity_evidence_rule_id` UUID NULL FK → §2.2G (NULL only for the two Iranian identifiers)
- `issuing_country` TEXT NOT NULL (alpha-2; empty for a LEI)
- `jurisdiction`, `issuing_authority` TEXT NOT NULL (empty when not applicable)
- `identifier_value` TEXT NOT NULL (normalized)
- `valid_from`, `expires_on` DATE NULL
- `replaces_identifier_id` UUID NULL FK (an identifier of the same party)
- `verification_case_id` UUID NOT NULL FK → `verification_case`
- `verification_document_id` UUID NULL FK → `verification_document` of the same case
- `verified_at` TIMESTAMPTZ NOT NULL

UNIQUE (`identifier_scheme`, `issuing_country`, `jurisdiction`, `issuing_authority`, `identifier_value`). Rows of both tables cannot be updated or deleted. A linked record keeps its party, and a linked Iranian record its national identifier.

### 2.2G Evidence policy (D-172, D-318, D-356)

`identity_policy_version`: `policy_version` INT PK; `status` (`draft` | `approved` | `retired`, forward only, one approved at a time); `prepared_by`; `change_note`; `approved_by`, `approval_reference` and `approved_at`, NULL while draft; `sole_approval` (V36), true only when the person who prepared the version approved it, which the Super Admin may while the approval mode of `evidence_policy` is one (D-356); `retired_by`, `retired_at`, `retire_reason` (V36). A version is in force from `approved_at` until `retired_at`. Rows are never removed, and only the move to the next status changes them.

`identity_evidence_rule`: PK; `policy_version` FK; `party_type`; `identifier_scheme`; `issuing_country`; `jurisdiction`; `issuing_authority`; `value_pattern`; `can_establish_party`. UNIQUE per version and target. Rules are added to a draft only and never changed. The migration creates no version.

### 2.2H Identity resolution (D-172)

Identity migration V13; append-only; no route writes it.

- `identity_resolution_case`: PK; `idempotency_key` UNIQUE; `signal`; one or two subject ids; opener and time.
- `identity_resolution_proposal`: PK; case FK; `outcome` (`party_join` | `separate`); `recorded_id`, `canonical_party_id` (NULL for `separate`); `evidence_case_id` FK → `verification_case`; reason; proposer and time.
- `identity_resolution_decision`: proposal id PK and FK; `approved`; reason; `decided_by` ≠ `proposed_by`; time.
- `trading_party_mapping`: `recorded_id` PK; `kind`; `canonical_party_id`; `mapping_id` UNIQUE (the approved proposal); `effective_at`. The target is canonical when the row is written; no cycle can form.

### 2.2I Standing platform-fee undertaking (D-198, D-282)

Identity migrations V14 and V24; append-only: no row is changed or removed. The migration creates no version, `terms_acceptance` (§2.1D) is not converted, and no acceptance opens participation.

- `undertaking_version`: PK; `kind` (`platform_fee`); `version_number`, UNIQUE per kind; `text_fa`, `text_en` and the SHA-256 of each, computed by the database; `effective_at`; `published_by`, `approval_reference`, `published_at`; `is_material` and `change_reason` (V24): the publisher declares whether the terms change materially, and why. A row without both is refused; an earlier one without them counts as material. In force is the highest number whose `effective_at` has come. No route publishes a version yet.
- `undertaking_acceptance_request`: PK; version FK; `trading_party_id` FK, the bound party (for a company the company itself); `user_account_id` FK; `representative_authority_id` FK, NULL for a person; `language`; `text_sha256`; `mobile_e164`, the number the code went to; `challenge_id` UNIQUE FK → `auth_challenge`; `requested_at`.
- `undertaking_acceptance`: request PK and FK; version and party as in the request; `accepted_at`. UNIQUE (party, version). Written in the transaction that uses up the code.

The evidence names the challenge and never repeats its code or the hash of it. `mobile_e164` is personal data and is shown in no public answer. Only a material change of the terms asks for a new acceptance, once and for new activity; existing obligations keep the terms they began with. A replaced representative or a repeated verification alone asks for nothing (Decision D-301). So an acceptance counts from the last material change up to the version in force.

- `undertaking_due_notice` (V24): (`user_account_id`, `undertaking_version_id`) PK, the oldest version that counts; `trading_party_id`; `due_since`. The account was told once that an acceptance is due (`proposals/trading-party-identity.md` §4.7).

- `passport_notice` (V27): (`user_account_id`, `subject`, `expires_on`, `step`) PK; `recorded_at`. The notices of an expiring passport that were recorded, once each (D-329, `proposals/trading-party-identity.md` §4.9). Append-only; no passport number.

- `provider_call_attempt` (V31): `provider_call_attempt_id` PK; `user_account_id`; `step` (`mobile_match`, `company_form`, `identity_video`, and from V32 `identity_inquiry`); `started_at`; `asked_at`, set right before the provider is asked; `finished_at`. One open row per account and step; rows with `asked_at` count for the limit of a day (D-344, `kyc-eligibility.md` §14.3). No identity data.

### 2.2J Legal texts and consent before identity material (D-347, D-340)

Identity migrations V26 and V30; published texts, acceptances, saved revisions and events are append-only: no row is changed or removed. The migrations publish no text.

- `legal_text_version`: PK; `kind` (`privacy`, `terms`); `version_number`, UNIQUE per kind; `sections`, the text in Persian and English as titled paragraphs; `valid_from`, the first day in Tehran; `requires_acceptance`, whether earlier acceptances stop counting; `published_by`, `approval_reference`, `published_at`. In force is the highest number whose first day has come. The two kinds are asked for only together: while one is missing, no account is asked for the other and no consent counts.
- `legal_text_acceptance`: PK; account FK; version FK; `language`; `accepted_at`, for a registration the time the form was sent. UNIQUE (account, version). `terms_acceptance` is written no more: its rows name versions without a text and count for nothing here.
- `identity_consent_version`: PK; `kind` (`identity_video`, `passport`, `company_documents`); `version_number`, UNIQUE per kind; text and words beside the box in both languages, and the SHA-256 of both together per language, computed by the database; `privacy_version_id` FK, the privacy policy that the text sends the person to; `effective_at`; publisher as above. In force is the highest number that has taken effect, and only while the privacy policy it names is the one in force. A new privacy policy therefore needs new consent versions with it.
- `test_legal_text_version` and `test_legal_text_acceptance` (V38, D-362): the same columns, for the test texts of Test/Stage. The first title of each text begins with its test mark in both languages (a database check). They share no row with the real texts: nothing public reads them, they count only for an account that was registered with them, and an acceptance of one never counts for a real text. A consent text cannot name a test privacy text.
- `test_registration_end` (V39, D-362): one permanent row for each time registration on Test/Stage was ended, with operator, reason and time. Test texts published before the newest row count no more.
- `legal_document_draft` (V30): PK; `kind`, the five kinds above and from V38 `test_privacy` and `test_terms`; `status` (`draft`, `submitted`, `returned`, `published`); `revision`. One open draft for each kind. This row alone changes.
- `legal_document_revision`: PK (draft, revision); `content`; `valid_from`, NULL while undecided; `requires_acceptance`; `change_note`; `written_by`, `written_at`.
- `legal_document_event`: PK; draft and revision FK; `action` (`submitted`, `returned`, `published`); `operator_id`; `reason` of a return; for a publication the references to the owner's approval and to the legal review, and the version number. The database refuses the publication of a revision that was not submitted, and by anybody who wrote or submitted the draft, unless `sole_approval` is set and the approval mode of `legal_text` is one (D-352).
- `identity_consent_acceptance`: PK; account FK; version FK with its privacy policy; `language`; `shown_sha256`; `accepted_at`. UNIQUE (account, version).

**Confirmation of a competition result (D-291, identity migration V18).** Append-only. `competition-service` owns the window, the set and the result; contract: `proposals/trading-party-identity.md` §4.4.

- `result_confirmation`: `confirmation_id` PK, given by `competition-service`; `role` (`organizer`, `winner`); `trading_party_id` FK; `created_at`. The first request fixes role and party.
- `result_confirmation_request`: PK; confirmation FK; `user_account_id` FK; `representative_authority_id` FK, NULL for a person; `mobile_e164`; `challenge_id` UNIQUE FK → `auth_challenge`; `requested_at`.
- `result_confirmation_evidence`: PK; confirmation UNIQUE; request UNIQUE, of the same confirmation; `verified_at`. Written in the transaction that uses up the code. It names no code.

**Fee debts (D-289, identity migration V16).** A read model; `competition-service` owns the debts. Contract: `proposals/trading-party-identity.md` §4.3.

- `fee_debt`: `debt_id` PK; `party_id` FK to `trading_party`; `side` (`organizer`, `participant`; NULL only when nothing but the closing is known); `revision`; `due_at`; `restriction_paused`; `closed_as` (`settled`, `cancelled`) and `closed_at`, both or neither; `occurred_at`; `recorded_at`. Holds the highest revision only. No amount, and no stored "overdue".
- `fee_debt_sync`: one row; `compared_at`, the time at which the model was last known to be complete: the beginning of the last complete comparison, or the `snapshot_at` of its snapshot if that is earlier; it never moves back; `last_attempt_at`; `last_error`, a code.

**Identity restrictions (D-221, D-222, D-229, D-239, identity migration V22).** Append-only. Contract: `proposals/trading-party-identity.md` §4.6.

- `party_restriction_revision`: PK (`trading_party_id` FK, `revision`); `passport_expired_since` and `verification_revoked_since`, NULL while the cause does not hold; `occurred_at`. Every row is the whole state; the highest revision counts. No document date and no reason. Its events leave through `outbox_message`.
- `party_disclosure_access` (V25): `access_id` PK; `trading_party_id` FK, `asking_party_id`, `opportunity_id`, `allocation_id`, `caller`; `contact_account_id` NULL FK, `mobile_given`; `read_at`. One row for each answer of the disclosure read (`proposals/trading-party-identity.md` §4.8). It holds no name and no number, and is never changed or removed (trigger).

### 2.2A `organization_ceo_link`

CEO identity subject vs account operator are distinct (spec §11.3).

- `organization_ceo_link_id` UUID PK
- `organization_id` UUID NOT NULL FK → `organization.organization_id`
- `ceo_user_account_id` UUID NOT NULL FK → `user_account.user_account_id`
- `relationship_status` TEXT NOT NULL CHECK (`pending` | `established` | `rejected` | `superseded`)
- `evidence_refs` JSONB NULL
- `decided_at` TIMESTAMPTZ NULL
- `created_at` TIMESTAMPTZ NOT NULL

Company lookup success must not alone set `established`.

### 2.3 `organization_membership`

- `membership_id` UUID PK
- `organization_id` UUID NOT NULL FK → `organization.organization_id`
- `user_account_id` UUID NOT NULL FK → `user_account.user_account_id`
- `status` TEXT NOT NULL CHECK (`active` | `inactive`)
- `created_at` TIMESTAMPTZ NOT NULL
- `updated_at` TIMESTAMPTZ NOT NULL

UNIQUE (`organization_id`, `user_account_id`).
Indexes: `(user_account_id)`.

### 2.4 `representative_authority`

- `representative_authority_id` UUID PK
- `organization_id` UUID NOT NULL FK → `organization.organization_id`
- `user_account_id` UUID NOT NULL FK → `user_account.user_account_id`
- `status` TEXT NOT NULL CHECK (`pending` | `active` | `rejected` | `superseded`)
- `is_active_v1` BOOLEAN NOT NULL DEFAULT FALSE
- `signing_authority_status` TEXT NOT NULL DEFAULT `not_established` CHECK (`not_established` | `pending` | `established` | `rejected`)
- `evidence_object_key` TEXT NULL (MinIO)
- `decided_by_actor_id` TEXT NULL
- `decided_at` TIMESTAMPTZ NULL
- `created_at` TIMESTAMPTZ NOT NULL
- `updated_at` TIMESTAMPTZ NOT NULL

Partial UNIQUE: at most one row with (`organization_id`) where `is_active_v1` = TRUE (v1 single active representative).
The last approval sets `active` here and in `organization_membership`; a replaced representative becomes `superseded`, with an inactive membership (D-290).
Board membership ≠ CEO ≠ signing authority.

### 2.5 `verification_case`

Case container for review/decision; **not** a substitute for granular `verification_check` rows.

- `verification_case_id` UUID PK
- `party_type` TEXT NOT NULL CHECK (`natural_person` | `legal_entity` | `representative_authority`)
- `party_id` UUID NOT NULL
- `user_account_id` UUID NULL FK → `user_account.user_account_id`
- `case_kind` TEXT NOT NULL (e.g. `iranian_individual_kyc` | `non_iranian_identity` | `non_iranian_mobile` | `ceo_kyc` | `company_kyb` | `authority`)
- `provider` TEXT NULL (`finnotech` when applicable—selection confirmed; activation **OPEN**)
- `status` TEXT NOT NULL CHECK (`not_started` | `in_progress` | `under_review` | `correction_required` | `approved` | `rejected` | `technical_failure` | `closed`); `closed`: the account changed its category, the case is kept and counts no more (V34, D-348)
- `checklist_codes` JSONB NULL
- `support_ticket_id` UUID NULL
- `decided_by_actor_id` TEXT NULL
- `decision_reason` TEXT NULL
- `created_at` TIMESTAMPTZ NOT NULL
- `updated_at` TIMESTAMPTZ NOT NULL

Indexes: `(party_type, party_id)`; `(user_account_id, case_kind)`; `(status, updated_at)`.

Whether an approval takes one or two people is the newest row of `approval_mode_change` for its process (V28, D-352): `process` (`company_approval`, `legal_text`, `evidence_policy` since V36), `approvers` (1 or 2), `reason`, `changed_by`, `changed_at`. Without a row it is one. Rows are never changed or removed.

`synthetic_test_account` (V37, D-299, D-362): accounts of invented people for acceptance sessions on Test/Stage. `user_account_id`, `reason`, `added_by`, `added_at`, `ends_at` (at most 30 days later), the test verification of the Super Admin (`test_verified_at`, `test_verified_by`, `test_verify_reason`) and the early end (`ended_at`, `ended_by`, `end_reason`). Each of the two is written once; nothing else changes and no row is removed. The test verification writes no verification case, no provider result and no identifier; it creates a trading party when the account has none.

`identity_test_window` (V40): the time in which one person's own identity may be checked at the provider on Test/Stage (`kyc-eligibility.md` §14.3). `user_account_id`, `reason`, `cost_approval` (where price and limit are approved), `opened_by`, `opened_at`, `ends_at` (at most 24 hours later) and the early end (`ended_at`, `ended_by`, `end_reason`), written once; nothing else changes and no row is removed. What was asked in it is in `provider_call_attempt`. No identity data.

Every decision, return and status change is one row of `verification_decision_audit`. Its rows are never changed or removed (V23, trigger). `sole_approval` (V29) says whether one person completed the approval alone; if another person's first approval still stands, it is false. It is empty for entries that the setting of D-352 does not cover and for earlier rows.

Display labels in the specification §13 are proposed UX labels; mapping to authoritative state machines remains a reconciliation dependency—do not invent new executable states solely from those labels.

### 2.5A `verification_check`

Separate purposes: ownership match, SMS access, visual KYC, KYB company info, authority evidence, support mobile review, etc.

- `verification_check_id` UUID PK
- `verification_case_id` UUID NOT NULL FK → `verification_case.verification_case_id`
- `check_purpose` TEXT NOT NULL (e.g. `national_id_mobile_ownership` | `sms_access` | `visual_kyc` | `company_info` | `ceo_relationship` | `signing_authority` | `support_identity_review` | `support_mobile_review`)
- `provider_operation` TEXT NULL
- `result` TEXT NOT NULL CHECK (`pending` | `matched` | `mismatched` | `passed` | `failed` | `indeterminate` | `technical_failure` | `approved` | `rejected`)
- `provider_payload_ref` TEXT NULL (no OTP/secrets)
- `recorded_at` TIMESTAMPTZ NOT NULL

Indexes: `(verification_case_id, check_purpose)`.

One check must not substitute for another (e.g. SMS access ≠ ownership; companyInfo ≠ CEO/authority).

`provider_payload_ref` holds a reference only: a provider track ID or the Hamsu challenge ID. It is not repurposed as an evidence store. Typed provider evidence lives in §2.5B and §2.5C (D-144 amendment 2026-12-21). The field never holds the video, card images, the national ID, an OTP, or a secret.

KYB check purposes (D-140 amendment): `company_registration` (`kyb_company_info`, case `company_kyb`), `ceo_board_listing` (`kyb_board_members`, case `ceo_kyc`), `ceo_member_match` (`kyb_match_legal_id_with_members`, case `ceo_kyc`; not recorded while member match is a pending contract, D-140 amendment 2026-12-21 finalize), `authorized_signatory_listing` (`kyb_authorized_signatories`, case `authority`). A found company is `passed`; a listing is `matched` or `mismatched` for the CEO national code; a well-formed provider refusal is `indeterminate`; a malformed body, a rejected access token or a provider outage is `technical_failure`.

### 2.5B `visual_kyc_result`

Typed Visual KYC provider evidence for human review (D-119). No threshold is applied.

- `verification_check_id` UUID PK FK → `verification_check.verification_check_id`
- `face_verification` NUMERIC NOT NULL
- `liveness` NUMERIC NOT NULL
- `speech_similarity` NUMERIC NULL
- `print_liveness` TEXT NULL, `replay_liveness` TEXT NULL (stored as returned)
- `registry_tracking_code` TEXT NULL
- `recorded_at` TIMESTAMPTZ NOT NULL

### 2.5B-1 `identity_inquiry_result` (V32, D-344)

One row for each `verification_check` of purpose `national_identity`: `verification_check_id` PK, `national_code` and `birth_date` (what was asked), `registry_first_name`, `registry_last_name`, `life_status` (`alive`, `deceased`, `unrecognized`). Result `pending` means due and not asked. The newest row for the present national code decides whether a person's case can be approved (`kyc-eligibility.md` §14.3).

### 2.5C `kyb_check_result`

Facts from one KYB lookup. No national IDs of other people and no raw provider body are stored.

- `verification_check_id` UUID PK FK → `verification_check.verification_check_id`
- `operation` TEXT NOT NULL CHECK (`company_info` | `board_members` | `authorized_signatories` | `membership_match`)
- `company_title`, `registration_no`, `registration_status`, `registration_date` TEXT NULL
- `subject_listed` BOOLEAN NULL (the CEO national code appears in the listing, or `isMatched`)
- `subject_roles` TEXT[] NULL, `signature_categories` TEXT[] NULL (`obligatory` | `normal` | `obligatory_and_normal`)
- `newspaper_date` TEXT NULL
- `recorded_at` TIMESTAMPTZ NOT NULL

KYB identifiers entered by the operator: `organization.company_national_id` TEXT NULL (11 digits) and `organization_operator.ceo_national_code` TEXT NULL (10 digits). They cannot change after a corporate case leaves the applicant-actionable states. Identity stores them; Admin reads them only through D-058 controlled reads.

`verification_case.status` and `verification_check.result` are distinct. `under_review` is a documented case status in §2.5. It is not listed as a check result above. The applied identity migration `V7__verification_checks_kyc_kyb.sql` and the schema regression tests also accept `verification_check.result = under_review`. The unused leftover `V8__verification_check.sql` did not include that value and is not restored. No decision defines `under_review` as a check result. D-119 human review stores provider evidence and routes the case; it does not add a check-result value. Unresolved owner question: may a granular check record `result = under_review`, or does `under_review` remain only a case, ticket, or document review status while each check keeps an outcome from the list above? This note does not change the logical CHECK, the migration, or existing data.

### 2.6 `verification_document`

- `verification_document_id` UUID PK
- `verification_case_id` UUID NOT NULL FK → `verification_case.verification_case_id`
- `document_code` TEXT NOT NULL
- `object_key` TEXT NOT NULL (MinIO)
- `content_type` TEXT NULL
- `uploaded_at` TIMESTAMPTZ NOT NULL
- `passport_document_id` UUID NULL FK → `passport_document`; set for `document_code` `passport_image` (`V19`)
- `superseded_at` TIMESTAMPTZ NULL (`V21`): the case was returned and submitted again; the file is kept and no longer counts
- `size_bytes` BIGINT NULL, `sha256` TEXT NULL: both or none
- `scan_status` (`receiving`, `pending`, `failed`, `clean`, `infected`, `lost`): `receiving` until the store has confirmed the file; `pending` and `failed` are quarantine; `clean`, `infected` and `lost` are final. `lost` (`V20`): the store did not confirm it in time, or the case was decided meanwhile, and the store may hold something under the key; `scan_attempts` INT; `scan_after`, not scanned again before; `scanned_at` TIMESTAMPTZ NULL

`object_key` is unique and random and carries no name. The original file name is not kept. A row and its file are never deleted by the application (D-221 item 5, D-278).

Accepted files: PDF, JPG and PNG, at most 10,485,760 bytes each. This is a technical determination of MasterAgent (2026-12-29, D-182), equal to the marketplace limits; the product owner can change it. No file is accepted while no virus scanner is configured, and no route returns a file.

Indexes: `(verification_case_id)`, `(passport_document_id)`, `(scan_after)` for files in quarantine. Unique `(verification_case_id, document_code)` for `company_registration`, `ceo_passport` and `signing_authority` while the file counts and is neither `infected` nor `lost` (`V21`).

### 2.6B `foreign_company_submission` (`V21`, Decisions D-209, D-210, D-290)

What a company registered outside Iran states about itself and its CEO. Rows are immutable; the newest one of an account counts.

- `foreign_company_submission_id` UUID PK
- `organization_id` UUID NOT NULL FK → `organization`, `user_account_id` UUID NOT NULL FK → `user_account`
- `registered_name`, `registration_number`, `registration_authority` TEXT NOT NULL, as printed in the registration document; the authority is free text
- `country_of_incorporation` TEXT NOT NULL: ISO 3166-1 alpha-2, not `IR`; copied from the registration
- `ceo_legal_name`, `ceo_passport_country`, `ceo_passport_number` TEXT NOT NULL, `ceo_nationality_country_codes` TEXT[] (1 to 5), `ceo_birth_date`, `ceo_passport_expires_on` DATE NOT NULL. The passport is not unique and is not compared with `passport_document`
- `submitted_at` TIMESTAMPTZ NOT NULL

No case of a company with a submission can be decided, returned or activated yet.

### 2.6A `support_ticket`

- `support_ticket_id` UUID PK
- `user_account_id` UUID NULL FK → `user_account.user_account_id`
- `ticket_type` TEXT NOT NULL (e.g. `email_replace` | `method_reset_assist` | `incomplete_registration_deactivation` | `duplicate_identifier_conflict` | `passport_association` | `foreign_verification`)
- `status` TEXT NOT NULL CHECK (`open` | `under_review` | `resolved` | `rejected`)
- `requester_evidence_refs` JSONB NULL
- `created_at` TIMESTAMPTZ NOT NULL
- `updated_at` TIMESTAMPTZ NOT NULL

A ticket alone does not authorize deactivation, email replace, or method bypass.

### 2.6A-1 `privacy_request` and `privacy_request_event` (V33, D-350)

A request of a signed-in person about their own data: `reference`, `user_account_id`, `request_type` (`access`, `copy`, `correction`, `account_closure`, `deletion`), `description`, `status` (`received`, `in_review`, `answered`, `declined`). One open request of each type for an account. An event holds each step of an operator: `status`, `operator_id`, `answer` (the person reads it) and, for `answered`, `authority_check` (operators only). A request approves and carries out nothing: no route discloses, closes or deletes. The retention period is open with the rest of D-350.

### 2.6A-3 `malware_scan_incident` (V35, D-343)

One incident of the malware scanner: `cause` (`unreachable`, `outdated`; the latest one), `started_at` (the first failed check), `ready_since` (the scanner answers with current signatures again; empty while it does not) and `recovered_at`. At most one is open. It names no file, case or account.

### 2.6A-2 `category_correction_request`, `category_correction_event` and `account_category_change` (V34, D-348)

A formal request to correct whether a person's account is Iranian or not: `reference`, `user_account_id`, `from_category`, `to_category`, `reason`, `evidence` (in words; no file), `details` (what the new category needs), `status` (`received`, `in_review`, `approved`, `declined`). One open request for an account. An event holds each step of the Super Admin: `operator_id`, `answer` (the person reads it) and, for `approved`, `evidence_check` (operators only).

`account_category_change` keeps every change with the values before it (`previous_national_id`, `previous_nationality`, names) and the closed cases. It names either the request or the e-mail code (`challenge_id`) of a correction that the person made alone. Events and changes are append-only. The account id, the e-mail address and `trading_party_id` never change.

### 2.6B `support_decision`

- `support_decision_id` UUID PK
- `support_ticket_id` UUID NOT NULL FK → `support_ticket.support_ticket_id`
- `decision_type` TEXT NOT NULL
- `outcome` TEXT NOT NULL
- `decided_by_actor_id` TEXT NOT NULL
- `permission_key_used` TEXT NOT NULL
- `reason` TEXT NOT NULL
- `decided_at` TIMESTAMPTZ NOT NULL
- `audit_correlation_id` UUID NULL

### 2.6C `account_email_change`

Authorized support email replacement on the **same** account (spec §7.3).

- `email_change_id` UUID PK
- `user_account_id` UUID NOT NULL FK → `user_account.user_account_id`
- `support_ticket_id` UUID NOT NULL FK → `support_ticket.support_ticket_id`
- `previous_email` TEXT NOT NULL
- `proposed_email` TEXT NOT NULL
- `proposed_email_verified_at` TIMESTAMPTZ NULL
- `status` TEXT NOT NULL CHECK (`pending` | `completed` | `rejected`)
- `completed_at` TIMESTAMPTZ NULL

### 2.6D `incomplete_registration_deactivation`

Section 10 path only when identity incomplete **and** no obligations/contracts/financial history.

- `deactivation_id` UUID PK
- `user_account_id` UUID NOT NULL FK → `user_account.user_account_id`
- `support_ticket_id` UUID NOT NULL FK → `support_ticket.support_ticket_id`
- `eligibility_snapshot` JSONB NOT NULL (verification incomplete; no obligation/contract/financial history flags)
- `identifier_conflict_check` JSONB NOT NULL
- `decided_by_actor_id` TEXT NOT NULL
- `decided_at` TIMESTAMPTZ NOT NULL

After success: set `registration_lifecycle` = `deactivated_incomplete`; revoke sessions/challenges; retain audit; do not release identifiers belonging to other active accounts.

### 2.7 `role_assignment`

Main-app RBAC assignments. Permission keys owned by `rbac.md` §15.

- `role_assignment_id` UUID PK
- `principal_type` TEXT NOT NULL CHECK (`user_account` | `organization`)
- `principal_id` UUID NOT NULL
- `role_key` TEXT NOT NULL
- `created_at` TIMESTAMPTZ NOT NULL
- `created_by_actor_id` TEXT NULL

UNIQUE (`principal_type`, `principal_id`, `role_key`).

### 2.8 `permission_grant` (custom grants beyond role templates)

- `permission_grant_id` UUID PK
- `principal_type` TEXT NOT NULL CHECK (`user_account` | `organization`)
- `principal_id` UUID NOT NULL
- `permission_key` TEXT NOT NULL
- `created_at` TIMESTAMPTZ NOT NULL
- `created_by_actor_id` TEXT NULL

UNIQUE (`principal_type`, `principal_id`, `permission_key`).

### 2.9 `participation_restriction`

- `restriction_id` UUID PK
- `party_id` UUID NOT NULL
- `restriction_type` TEXT NOT NULL
- `active` BOOLEAN NOT NULL DEFAULT TRUE
- `reason` TEXT NULL
- `created_at` TIMESTAMPTZ NOT NULL
- `cleared_at` TIMESTAMPTZ NULL

Indexes: `(party_id, active)`.

An expired passport and a revoked verification are in `party_restriction_revision` (V22), not here. Includes registration-stage restrictions (e.g. verification-incomplete blocks offers/commitments) distinct from fee-debt bars.

### 2.10 `organizer_self_cancel_counter`

- `party_id` UUID PK (organizer party)
- `cancel_count` INT NOT NULL DEFAULT 0
- `under_review` BOOLEAN NOT NULL DEFAULT FALSE
- `updated_at` TIMESTAMPTZ NOT NULL

Reset path: D-081; Under Review clearance: D-079—distinct permissions.

Also: `outbox_message` as needed; optional `config_local_read_model`.

### 2.11 Registration/auth model notes and OPEN dependencies

**Must remain distinguishable in storage and journeys:** recorded mobile vs ownership match vs access verification vs manual mobile verification vs SMS delivery support vs usable recovery mobile; individual KYC vs company KYB vs CEO relationship vs signing authority vs participation eligibility; email verified vs password set vs limited dashboard vs participation unlocked.

**Implementation-deferred / non-gate dependencies** (do not invent; see `user-registration-authentication.md` §17; **non-blocking** for documentation gate, infrastructure preparation, and coding setup per Decision **D-127**):

- Finnotech service enablement and project scopes for Shahkar, D-118 Visual KYC direct API, companyInfo, authorizedSignatories (public docs ≠ activation; resolve during implementation).
- Outbound SMS provider mapping was historically **OPEN** per Decision D-121. Decision D-139 selected Finnotech Finnotext OTP as the outbound SMS delivery provider. Incoming webhook ≠ outbound OTP. Provider selection is not credential provisioning, service enablement, or operational verification. Resolve remaining enablement during implementation when SMS capability is built (D-127).
- Jurisdiction-specific corporate/CEO checklists (**OPEN** per D-123) and authority evidence interpretation beyond provider catalog evidence; MVP registration limited to §2.4 minimum fields.
- Visual KYC numeric score thresholds (still OPEN; D-118/D-119 do not invent them). Until thresholds are verified and recorded, D-119 requires authorized human review rather than score-only auto-approve/auto-reject.
- Exact Permission Catalog keys for email replace and incomplete-registration deactivation (**OPEN** per Decision D-124; `rbac.md` §15 capability boundaries only—do not invent key names). Non-Iranian identity/mobile review keys likewise remain catalog-pending unless separately decided.
- Mapping of proposed KYC display labels to `state-machines.md` without inventing new executable states.
- Product identity/auth OpenAPI request/response and error contracts (`identity-auth-openapi-draft.md` remains DRAFT/TBD per Decision D-125—ratify during implementation; not a gate blocker under D-127).
- SMTP credential *values* for D-122 (ops secret supply only; transport selection is decided—not a logical-model gap).
- Main-app Keycloak session/OIDC lifetimes are decided by **D-126**; realm/client secret *values* and exact client ids remain ops configuration (not invented in the logical model).

---

## 3. `PG-opportunity` (`opportunity-service`)

### 3.1 `opportunity`

Approved rule (D-235; implemented on main with PR #91, not deployed): quantity total, minimum, and minimum total allocation are exact multiples of the quantity step (D-244); the participant minimum acceptable quantity is obsolete for new terms (D-245).

- `opportunity_id` UUID PK
- `organizer_party_id` UUID NOT NULL (opaque)
- `state` TEXT NOT NULL
  - Allowed labels per `state-machines.md`: `Draft`, `Pending approval`, `Published`, `Active`, `Ended`, `Allocating`, `Closed, allocated`, `Closed, no winner`, `Cancelled` (`state-machines.md` §4.12; listed here under Decision D-145)
  - Do not persist bidding-extension `Extended` as utilized (D-025)
  - Only the transitions in `state-machines.md` §4 are accepted by the database; rows are never deleted (`opportunity-publishing.md` "Record retention")
- `title` TEXT NULL
- `transaction_currency` TEXT NOT NULL
- `qcap` NUMERIC NOT NULL
- `qmin` NUMERIC NULL
- `base_price` NUMERIC NULL
- `price_step` NUMERIC NULL
- `quantity_step` NUMERIC NULL
- `competition_mode` TEXT NULL (auction/tender as owned by competition-rules)
- `divisible` BOOLEAN NOT NULL DEFAULT FALSE
- `automatic_extension_enabled` BOOLEAN NOT NULL DEFAULT FALSE
- `start_time` TIMESTAMPTZ NULL
- `end_time` TIMESTAMPTZ NULL
- `rule_version` TEXT NULL
- `bound_config_version_id` UUID NULL (opaque `PG-config` version bound at `Active` under D-069; null until Active)
- `fee_conditions` JSONB NULL, `fee_config_version_id` UUID NULL (D-155: the fee conditions bound at `Published` and the `PG-config` version they came from; set together, once; a trigger refuses any later change)
- `parameters_locked_at` TIMESTAMPTZ NULL (set at `Active` for D-069-scoped parameters)
- `created_at` TIMESTAMPTZ NOT NULL
- `updated_at` TIMESTAMPTZ NOT NULL
- `published_parameters` JSONB NULL (snapshot of locked published parameters at Active; later global config publish must not rewrite this for an Active opportunity)

Indexes: `(organizer_party_id, state)`; `(state, start_time)`; `(state, end_time)`.

### 3.2 `opportunity_approval`

- `opportunity_approval_id` UUID PK
- `opportunity_id` UUID NOT NULL FK → `opportunity.opportunity_id`
- `approver_actor_id` TEXT NOT NULL
- `decision` TEXT NOT NULL CHECK (`approved` | `rejected`)
- `justification` TEXT NULL
- `decided_at` TIMESTAMPTZ NOT NULL

Indexes: `(opportunity_id, decided_at)`.

### 3.3 `opportunity_cancellation`

TD-019, TD-023, D-241 (`V9`): every cancellation records its `cause` (`organizer`, `platform_failure`, `platform_maintenance`, `verification_error`, `identity_revocation`, `passport_expiry`, `other`; `unrecorded` only for rows from before `V9`) and its `quota_restoration` (`restored`, `not_eligible`, `day_ended`, `not_consumed`; `unrecorded` as before). Built sources today: `organizer` for the organizer's own cancellation; for an administrator's cancellation `platform_failure` when the platform itself recorded `activation_refused:fee_conditions_not_bound` on the opportunity, else `other`. The operator states no cause (OD-074 is open). `platform_failure_recorded` BOOLEAN (NULL only before `V9`) stores, for every cancellation, whether the platform had recorded on the opportunity a start it refused for a reason of its own; the organizer's own cancellation of such an opportunity stays `organizer` with its penalty (D-024), and what the record changes for it is open (OD-075). `platform_maintenance` waits for the Maintenance state (D-227, D-232); `verification_error`, `identity_revocation` and `passport_expiry` (D-238) have no source yet.

`publication_quota_use` (`opportunity_id` PK, `organizer_party_id`, `platform_day`, `used_at`; append-only) records the platform day an approval counted on. `publication_quota_restoration` (`opportunity_id` PK, `cancellation_id` UNIQUE, `cause`, `platform_day`, `restored_at`; append-only) gives the unit back at most once per opportunity: only for `platform_failure`, `platform_maintenance` or `verification_error`, only by the cancellation that says `restored`, and only while the platform day of the publication has not ended (D-253). Its insert lowers `organizer_publication_day.published_count` of that day by one. An opportunity approved before `V9` has no use row and nothing to give back; no backfill.

- `cancellation_id` UUID PK
- `opportunity_id` UUID NOT NULL FK → `opportunity.opportunity_id`
- `cancelled_by_party_id` UUID NULL
- `reason` TEXT NULL
- `cancelled_at` TIMESTAMPTZ NOT NULL
- `counts_toward_self_cancel` BOOLEAN NOT NULL DEFAULT FALSE

Indexes: `(opportunity_id)`.

Also: `outbox_message`, `scheduled_job` (e.g. activation), optional `config_local_read_model`.

### 3.4 Decision D-145 amendment — persistence for already approved opportunity rules

Decision D-145 adds storage only. Each field below persists a rule that its cited owner already approves; none creates a rule, a default or a permission. `published_parameters` keeps its purpose: the immutable snapshot written at `Active`.

**Added to `opportunity`:**

| Field | Type | Persists |
|---|---|---|
| `created_by_account_id` | UUID NOT NULL | Acting account, kept apart from the organizer party (`competition-rules.md` §2.5; D-114/D-115) |
| `price_unit`, `quantity_unit` | TEXT NULL | Published price unit and quantity unit (`competition-rules.md` §3.1; D-016) |
| `price_weight`, `quantity_weight` | NUMERIC NULL | `Wp`, `Wq`; both positive and summing to 100 (`competition-rules.md` §10.1) |
| `max_price_step` | NUMERIC NULL | Auction maximum upward step; never set for a tender (`competition-rules.md` §5.5) |
| `min_allocation_quantity` | NUMERIC NULL | Organizer minimum for one allocation, kept apart from `qmin`, the minimum offer quantity (`competition-rules.md` §12.1). D-245 item 4 makes them one value for new terms. |
| `min_total_allocation` | NUMERIC NULL | Minimum acceptable total allocation (§3.3, §13.4) |
| `max_winner_count` | INT NULL | Maximum winner count (§3.3) |
| `full_completion_required` | BOOLEAN NOT NULL DEFAULT FALSE | Full-quantity completion condition (§3.3) |
| `withdrawal_deadline` | TIMESTAMPTZ NULL | End of the announced penalty-free withdrawal window (§15.1). No default exists |
| `submitted_at` | TIMESTAMPTZ NULL | Draft-submission moment that anchors the minimum start lead time (D-022) |
| `published_at` | TIMESTAMPTZ NULL | Publication moment; the platform calendar day counted for the daily limit (D-020) |
| `parent_opportunity_id` | UUID NULL, UNIQUE, FK → `opportunity` | Parent of an Automatic Extension remainder; unique so one parent has at most one remainder (D-009) |
| `is_remainder` | BOOLEAN NOT NULL DEFAULT FALSE | True exactly when `parent_opportunity_id` is set. A remainder can never have `automatic_extension_enabled` (D-009 once-per-chain) |
| `closure_reason` | TEXT NULL | Recorded reason for `Closed, no winner` (`opportunity-publishing.md` §2) |
| `row_version` | BIGINT NOT NULL DEFAULT 1 | Optimistic concurrency for draft edits (`architecture.md` §4) |

Database rules: positive amounts; `end_time > start_time`; currency, price unit and quantity unit cannot change once the row has left `Draft` / `Pending approval` (D-016); competition parameters, `published_parameters` and `bound_config_version_id` cannot change once `parameters_locked_at` is set (D-069).

**Added to `opportunity_approval`:** `submitted_at` TIMESTAMPTZ NOT NULL — the submission round the decision belongs to, so a resubmission after rejection starts a new round (D-020). UNIQUE (`opportunity_id`, `submitted_at`, `approver_actor_id`).

**Added to `opportunity_cancellation`:** `cancelled_by_actor_id` TEXT NULL (administrative actor, D-075); `penalty_points` NUMERIC NULL (the penalty applied to an organizer self-cancel, D-050, with the value in force at that moment); `config_version_id` UUID NULL. UNIQUE (`opportunity_id`).

### 3.5 `opportunity_state_history` (D-145)

Every status change (`opportunity-publishing.md` "Audit logging"). Append-only.

- `history_id` UUID PK
- `opportunity_id` UUID NOT NULL FK → `opportunity.opportunity_id`
- `from_state` TEXT NULL, `to_state` TEXT NOT NULL
- `actor_type` TEXT NOT NULL CHECK (`organizer` | `admin` | `system`)
- `actor_id` TEXT NULL
- `reason` TEXT NULL
- `correlation_id` TEXT NULL
- `occurred_at` TIMESTAMPTZ NOT NULL

Indexes: `(opportunity_id, occurred_at)`.

### 3.6 `organizer_publication_day` (D-145)

Counter row for the organizer daily publication limit (D-020 / D-051). The approving transaction locks this row, so concurrent approvals cannot exceed the limit. Remainder opportunities do not touch it (D-010). Restoration (approved, not yet implemented): D-215, D-232 and D-241 give a consumed publication quota back in the cases they name. Restoration is limited to the original publication day, Asia/Tehran (D-253).

- `organizer_party_id` UUID NOT NULL
- `platform_day` DATE NOT NULL (platform calendar day, `Asia/Tehran`)
- `published_count` INT NOT NULL CHECK (≥ 0)

PRIMARY KEY (`organizer_party_id`, `platform_day`).

### 3.7 Decisions D-146, D-147, D-148 — product, specification, delivery terms and documents

Delivered by forward-only migrations `V3` (structure) and `V4` (initial, editable catalog data) of `opportunity-service`. `opportunity-service` is the only writer of every table in §3.7–§3.12.

**Added to `opportunity`:**

| Field | Type | Persists |
|---|---|---|
| `category_id` | UUID NULL → `catalog_category` | Product category; required to submit (D-146) |
| `product_id` | UUID NULL → `catalog_product` | Product or commercial grade of that category (D-146) |
| `template_version_id` | UUID NULL → `catalog_template_version` | Template version bound at submission; NULL on a draft (D-146) |
| `specification_values` | JSONB NOT NULL DEFAULT `{}` | Organizer's attribute values while drafting, keyed by attribute key |
| `specification_snapshot` | JSONB NULL | Written at submission: category and its path, product, packaging, delivery basis, units, attribute definitions with values, participant requirements and document requirements, with the labels in force at that moment (D-146) |
| `document_requirements` | JSONB NOT NULL DEFAULT `[]` | Documents this opportunity asks for besides the template's (D-148) |
| `packaging_code` | TEXT NULL → `catalog_packaging` | Packaging type (D-146, D-147) |
| `standard_reference` | TEXT NULL | Standard or specification reference stated by the organizer |
| `producer` | TEXT NULL | Organizer- and Admin-only (D-147, D-113) |
| `delivery_scope` | TEXT NULL (`domestic`, `international`) | D-147 |
| `delivery_basis_code` | TEXT NULL → `catalog_delivery_basis` | Delivery basis of that scope (D-147) |
| `delivery_country`, `delivery_province`, `delivery_city` | TEXT NULL | Shown to participants (D-147) |
| `delivery_location` | TEXT NULL | Precise location; organizer- and Admin-only (D-147, D-113) |
| `delivery_start`, `delivery_end` | DATE NULL, CHECK end ≥ start | Delivery window (D-147) |
| `partial_delivery_allowed` | BOOLEAN NULL | D-147 |
| `inspection_requirements`, `quality_certificates`, `goods_payment_terms` | TEXT NULL | Informational text (D-147) |

**Constraint:** a trigger refuses any change to these columns once the state is past `Pending approval` (D-146 item 6, D-147 item 4). None of them is read by offer validation, scoring, ranking or allocation.

### 3.8 Catalog reference lists (D-146, D-147)

`catalog_unit` (`unit_code` PK, `kind` `quantity`|`price`), `catalog_packaging` (`packaging_code` PK) and `catalog_delivery_basis` (`basis_code` PK, `scope` `domestic`|`international`). Each row also has `label_fa`, `label_en`, `active`, `row_version`, `created_at`, `updated_at`. A code and its kind or scope never change; labels and the active flag do.

### 3.9 `catalog_category`, `catalog_product`, `catalog_template_version`, `catalog_attribute`, `catalog_document_requirement`, `catalog_audit` (D-146)

- `catalog_category`: `category_id` UUID PK; `parent_category_id` UUID NULL (self reference, no cycles); `code` TEXT UNIQUE; `label_fa`, `label_en`; `description_fa`, `description_en` NULL; `display_order`; `active`; `row_version`; timestamps.
- `catalog_product`: `product_id` UUID PK; `category_id` FK; `name_fa`, `name_en`; `grade` NULL; descriptions NULL; `standard_reference` NULL; `active`; `row_version`; timestamps. One product per category, grade, standard reference and name in either language (D-234, TD-024), enforced by the service under the category row lock; no unique index yet, so the table itself does not refuse a duplicate.
- `catalog_template_version`: `template_version_id` UUID PK; `category_id` FK; `version_no` INT (UNIQUE with the category); `status` (`draft`, `published`, `retired`); `quantity_units`, `price_units`, `packaging_codes` TEXT[] (an empty list means every active entry); `row_version`; `created_by`, `created_at`; `published_by`, `published_at`. At most one `draft` and one `published` version per category. A trigger makes a non-draft version immutable except for `published` → `retired`.
- `catalog_attribute`: `attribute_id` UUID PK; `template_version_id` FK; `attribute_key` (UNIQUE in the version); `data_type` (`short_text`, `long_text`, `integer`, `decimal`, `numeric_range`, `single_select`, `multi_select`, `boolean`, `date`, `document_reference`); labels; `help_fa`, `help_en`; `unit_label`; `required`; `min_value`, `max_value` NUMERIC NULL; `max_length`; `options` JSONB (selection types only); `display_order`; `applicability` (`organizer_specification`, `participant_requirement`); `visibility` (`public`, `organizer_and_admin`). Rows of a non-draft version cannot be inserted, changed or deleted.
- `catalog_document_requirement`: `requirement_id` UUID PK; `template_version_id` FK; `requirement_key`; labels and help; `party` (`organizer`, `participant`); `required`; `display_order`. Same immutability as attributes.
- `catalog_audit`: append-only; `audit_id` UUID PK; `entity_type`; `entity_id`; `action`; `operator_id`; `correlation_id`; `before_value`, `after_value` JSONB; `occurred_at`.

### 3.10 `document` (D-148, D-086)

One stored file version. Never updated except for its scan result, never deleted by the application.

- `document_id` UUID PK
- `storage_key` TEXT UNIQUE — random object key; carries no file name
- `original_filename` TEXT — data only; never logged and never part of a path
- `content_type` TEXT (`application/pdf`, `image/jpeg`, `image/png`)
- `size_bytes` BIGINT; `sha256` TEXT
- `scan_status` (`pending`, `clean`, `infected`, `failed`) — `pending` and `failed` are quarantine; `clean` and `infected` are final
- `scan_attempts` INT; `scanned_at` TIMESTAMPTZ NULL
- `uploaded_by_account_id`, `uploaded_by_party_id` UUID; `uploaded_at`

### 3.11 `opportunity_document` and `document_access_log` (D-148)

- `opportunity_document`: `opportunity_document_id` UUID PK; `opportunity_id` FK; `document_id` FK; `kind` (`opportunity` = organizer document, `offer` = one participant's evidence); `requirement_key` NULL; `title` NULL; `owner_party_id`; `review_status` (`pending`, `approved`, `rejected`), `review_reason`, `reviewed_by`, `reviewed_at` — human content review, separate from the scan; `inherited_from` NULL (remainder link to the parent's row); `removed_at` NULL; `created_at`.
- `document_access_log`: append-only; `access_id` UUID PK; `opportunity_document_id` FK; `actor_type` (`party`, `admin`); `actor_id`; `correlation_id`; `expires_at` NULL (signed URL expiry); `occurred_at`. One row per authorized download request (D-117 audit fields apply).

### 3.12 `participant_compliance` (D-146, D-148)

`opportunity_id`, `party_id` (PRIMARY KEY together); `declared` JSONB — the participant's answers to the bound participant requirements; `complete` BOOLEAN — every required declaration given and every required document attached and clean; `updated_at`. A change of `complete` emits `opportunity.participant_compliance_changed` through the outbox.

### 3.13 `opportunity_counterparty` (D-151)

Append-only record of who holds a finalized allocation, built from `allocation.finalized` (migration `V5`). `opportunity-service` never reads `PG-competition` (D-061). The holder alone is shown the producer and the exact delivery location.

- `opportunity_id` UUID FK → `opportunity`; `party_id` UUID; `allocation_id` UUID — PRIMARY KEY together
- `finalized_at` TIMESTAMPTZ NOT NULL; `source_event_id` UUID NOT NULL; `recorded_at` TIMESTAMPTZ NOT NULL

### 3.14 `dead_letter_command` and `dead_letter_command_step` (D-208, migration `V10`)

The same two tables stand in `PG-competition` for the dead letters of `competition-service` (migration `V26`).

Append-only record of the replay of one dead letter (`operations-runbooks.md` §3.4). It names the message and never holds its content.

- `dead_letter_command`: `command_id` UUID PK; `queue`; `event_id`, `event_type`, `aggregate_id`, `event_time`; `message_sha256`; `reason` (10 to 2000 characters, no personal data); `requested_by`; `requested_at`
- `dead_letter_command_step`: `command_id` FK and `step` (`started`, `applied`, `no_effect`, `already_applied`, `refused`, `unknown`, `removed`) — PRIMARY KEY together; one end (`applied`, `no_effect`, `already_applied`, `refused`, `unknown`) per command; `recorded_by`; `recorded_at`

---

## 4. `PG-competition` (`competition-service`, including billing)

**Decision D-155:** `competition_opportunity` also holds `fee_conditions` JSONB NULL and `fee_config_version_id` UUID NULL, copied from `opportunity.published` and immutable. Allocation terms and reserve replacement are taken from them (the signature deadline is removed, D-288 and D-314); `allocation.deadline_config_version_id` and `invoice.tariff_config_version_id` record that version.

### 4.1 `competition_lock`

- `opportunity_id` UUID PK (opaque; lock aggregate D-061)
- `lock_version` BIGINT NOT NULL DEFAULT 0
- `updated_at` TIMESTAMPTZ NOT NULL

### 4.2 `opportunity_participant_alias`

Required (D-113/D-116).

- `opportunity_id` UUID NOT NULL
- `participant_party_id` UUID NOT NULL
- `anonymous_alias` TEXT NOT NULL
- `created_at` TIMESTAMPTZ NOT NULL

PRIMARY KEY (`opportunity_id`, `participant_party_id`).
UNIQUE (`opportunity_id`, `anonymous_alias`).

### 4.3 `offer`

- `offer_id` UUID PK
- `opportunity_id` UUID NOT NULL
- `participant_party_id` UUID NOT NULL
- `status` TEXT NOT NULL CHECK (`active` | `withdrawn` | `invalidated`)
- `current_offer_version_id` UUID NULL (FK → `offer_version` deferred or set after insert)
- `created_at` TIMESTAMPTZ NOT NULL
- `updated_at` TIMESTAMPTZ NOT NULL

UNIQUE (`opportunity_id`, `participant_party_id`).
Indexes: `(opportunity_id, status)`.

### 4.4 `offer_version`

Immutable history (D-105).

- `offer_version_id` UUID PK
- `offer_id` UUID NOT NULL FK → `offer.offer_id`
- `version_no` INT NOT NULL
- `unit_price` NUMERIC NOT NULL
- `quantity` NUMERIC NOT NULL
- `submission_time` TIMESTAMPTZ NOT NULL (ms precision retained)
- `registration_number` BIGINT NOT NULL UNIQUE (system-wide sequential per competition-rules §5.6)
- `submitted_by_account_id` UUID NULL
- `is_automatic` BOOLEAN NOT NULL DEFAULT FALSE
- `accepted` BOOLEAN NOT NULL DEFAULT TRUE
- `created_at` TIMESTAMPTZ NOT NULL

UNIQUE (`offer_id`, `version_no`).
Indexes: `(offer_id, version_no DESC)`.

### 4.5 `ranking_entry`

Materialized current ranking (D-106/D-116).

- `opportunity_id` UUID NOT NULL
- `offer_id` UUID NOT NULL FK → `offer.offer_id`
- `offer_version_id` UUID NOT NULL FK → `offer_version.offer_version_id`
- `participant_party_id` UUID NOT NULL
- `anonymous_alias` TEXT NOT NULL
- `rank_position` INT NOT NULL
- `score_total` NUMERIC NOT NULL
- `score_price` NUMERIC NOT NULL
- `score_quantity` NUMERIC NOT NULL
- `score_components_json` JSONB NULL
- `updated_at` TIMESTAMPTZ NOT NULL

PRIMARY KEY (`opportunity_id`, `offer_id`).
UNIQUE (`opportunity_id`, `rank_position`).
Indexes: `(opportunity_id, rank_position)`.

### 4.6 `allocation`

- `allocation_id` UUID PK
- `opportunity_id` UUID NOT NULL
- `offer_id` UUID NOT NULL FK → `offer.offer_id`
- `allocation_seq` INT NOT NULL DEFAULT 1
- `participant_party_id` UUID NOT NULL
- `accepted_quantity` NUMERIC NOT NULL
- `unit_price` NUMERIC NOT NULL
- `rank_at_selection` INT NULL
- `status` TEXT NOT NULL CHECK (`provisional` | `finalized` | `released` | `superseded`)
- `created_at` TIMESTAMPTZ NOT NULL
- `updated_at` TIMESTAMPTZ NOT NULL

UNIQUE (`opportunity_id`, `offer_id`, `allocation_seq`).
Indexes: `(opportunity_id, status)`; `(participant_party_id)`.

### 4.7 `invoice`

**Cardinality (D-109):** Each liable party on an allocation has its own platform-fee invoice (organizer and winning participant separately). This is **not** one invoice total per allocation. Uniqueness **`(allocation_id, liable_party_id)`** prevents duplicate invoices for the same allocation and liable party. Before D-282: created in the **same** `PG-competition` transaction as the `allocation` row. Since D-282 and D-288 (TD-040): a waiting obligation is written in that transaction and the invoice is created, with its debt, when the transaction is established. Fee FX stamps on the row (D-116).

- `invoice_id` UUID PK
- `allocation_id` UUID NOT NULL FK → `allocation.allocation_id`
- `liable_party_id` UUID NOT NULL
- `liable_side` TEXT NOT NULL CHECK (`organizer` | `winning_participant`)
- `opportunity_id` UUID NOT NULL
- `currency` TEXT NOT NULL DEFAULT `IRR`
- `fee_basis_amount` NUMERIC NOT NULL
- `fee_amount_irr` NUMERIC NOT NULL
- `status` TEXT NOT NULL CHECK (`issued` | `debt_posted` | `partially_paid` | `settled` | `voided`)
- `fx_rate` NUMERIC NULL
- `fx_fixation_at` TIMESTAMPTZ NULL
- `fx_source` TEXT NULL (`aggregate` | `fallback` | `manual_hold_resolution` | …)
- `issued_at` TIMESTAMPTZ NOT NULL
- `debt_posted_at` TIMESTAMPTZ NULL
- `settled_at` TIMESTAMPTZ NULL
- `updated_at` TIMESTAMPTZ NOT NULL

UNIQUE (`allocation_id`, `liable_party_id`).
Indexes: `(liable_party_id, status)`; `(opportunity_id)`.

Payment-confirmation SoR is **not** here (D-063 / D-110); `settled` reflects eventual consumption of `payment.confirmed` for that `invoice_id` only.

### 4.8 `automatic_bid_instruction`

- `instruction_id` UUID PK
- `opportunity_id` UUID NOT NULL
- `participant_party_id` UUID NOT NULL
- `enabled` BOOLEAN NOT NULL
- `limit_price` NUMERIC NULL
- `interval_seconds` INT NULL
- `status` TEXT NOT NULL CHECK (`active` | `stopped` | `exhausted`)
- `updated_at` TIMESTAMPTZ NOT NULL

UNIQUE (`opportunity_id`, `participant_party_id`).

Also: `outbox_message`, `scheduled_job` (competition-end, auto-bid checks), optional `config_local_read_model`.

### 4.9 Decision D-145 amendment — persistence for already approved competition rules

Storage only, as in §3.4.

**`offer_version` holds accepted versions only.** `accepted` stays and is always `TRUE`. A rejected submission is never an offer version: it takes no `version_no` and no `registration_number`, and cannot become the current version (`competition-rules.md` §5.6). Rejections are kept in `offer_submission_rejection` below.

**Added to `offer_version`:** `min_acceptable_quantity` NUMERIC NULL and `all_or_nothing` BOOLEAN NOT NULL DEFAULT FALSE — the participant's acceptance condition for a divisible opportunity (`competition-rules.md` §12.2). At most one of the two is set. Obsolete for new terms under D-245 (approved; implemented on main as `competition-v2` with PR #91, switched off and not deployed; `competition-v1` stays in force): every offer is all-or-nothing and no minimum acceptable quantity is collected; existing rows are preserved.

**Added to `offer`:** `exit_reason` TEXT NULL, `exited_at` TIMESTAMPTZ NULL, `exited_by_actor_id` TEXT NULL — withdrawal or exceptional invalidation evidence (§15, §17).

**Added to `automatic_bid_instruction`:** `next_check_at` TIMESTAMPTZ NULL (one interval after the triggering event, D-004); `stop_reason` TEXT NULL; `configured_by_account_id` UUID NULL; `created_at` TIMESTAMPTZ NOT NULL. The queue-entry number of a pending check (§6.7) is taken from sequence `autobid_queue_entry_seq` and carried in the `scheduled_job.payload` of that check.

**Added to `allocation`:** `reservation_expires_at` TIMESTAMPTZ NULL (D-038 response deadline in force); `is_reserve_invitation` BOOLEAN NOT NULL DEFAULT FALSE (D-039); `confirmed_at`, `finalized_at`, `released_at` TIMESTAMPTZ NULL; `release_reason` TEXT NULL; `deadline_config_version_id` UUID NULL.

**Added to `invoice` (`V23`, D-362 item 4):** `synthetic_test` BOOLEAN NOT NULL DEFAULT FALSE — true for a test invoice of a listed test account, set at issuance and never changed (trigger).

**Added to `invoice`:** `fee_rate_percent` NUMERIC NOT NULL, `tariff_model` TEXT NOT NULL CHECK (`fixed` | `tiered`), `tariff_config_version_id` UUID NOT NULL — the configured tariff applied, frozen on the row (D-042, D-027, D-070).

**Added by D-152 (migration `V5`):** `hold_reason` TEXT NULL — `compliance_incomplete`, `participation_not_allowed` or `eligibility_unverified`; set only while `status = 'active'`. An active instruction with a hold reason keeps its schedule and submits nothing.

### 4.10 `competition_opportunity` (D-145)

Competition-local copy of the published competition parameters. `competition-service` may not read `PG-opportunity` (D-061; `architecture.md` §2.8); it builds this row from the `opportunity.published` event. It is not a second system of record for the opportunity lifecycle.

- `opportunity_id` UUID PK
- `organizer_party_id` UUID NOT NULL
- `competition_mode` TEXT NOT NULL CHECK (`auction` | `tender`)
- `divisible` BOOLEAN NOT NULL
- `transaction_currency` TEXT NOT NULL
- `title`, `price_unit`, `quantity_unit` TEXT NULL — display labels copied from the same event (owner instruction, TASK 14J, 2026-12-23) (recorded as the D-145 amendment of 2026-12-23) so offer, workspace and monitoring views can name the opportunity and its units without a cross-service read. Read-only copies: the opportunity stays the only writer, the values are fixed at publication, and they are never an input to validation, scoring or allocation. NULL only for rows created before the columns existed
- `participant_compliance_required` BOOLEAN NOT NULL DEFAULT FALSE — copied from `opportunity.published` (D-148 item 9): the opportunity asks participants for a required declaration or document. FALSE for rows published before the column existed
- `base_price`, `price_step`, `qcap`, `qmin`, `quantity_step`, `price_weight`, `quantity_weight` NUMERIC NOT NULL
- `max_price_step`, `min_allocation_quantity`, `min_total_allocation` NUMERIC NULL
- `max_winner_count` INT NULL
- `full_completion_required`, `automatic_extension_enabled`, `is_remainder` BOOLEAN NOT NULL
- `start_time`, `end_time` TIMESTAMPTZ NOT NULL; `withdrawal_deadline` TIMESTAMPTZ NULL
- `rule_version` TEXT NOT NULL
- `phase` TEXT NOT NULL CHECK (`open` | `closed` | `cancelled`) — `open` means not yet closed; offers are still accepted only inside `[start_time, end_time)`
- `closed_at` TIMESTAMPTZ NULL
- `outcome` TEXT NULL CHECK (`allocating` | `closed_allocated` | `closed_no_winner`)
- `outcome_reason` TEXT NULL
- `finalization_hold_reason` TEXT NULL (fee inputs unavailable; results are kept and allocation waits — `fx-rate-policy.md`, `competition-rules.md` §16)
- `remainder_requested_quantity` NUMERIC NULL (set at most once, D-009)
- `source_event_id` UUID NOT NULL
- `created_at`, `updated_at` TIMESTAMPTZ NOT NULL

### 4.11 `offer_submission_rejection` (D-145)

Rejected submissions and their reasons (`competition-rules.md` §4.2, §17). Append-only. Never read by scoring.

- `rejection_id` UUID PK
- `opportunity_id` UUID NOT NULL
- `participant_party_id` UUID NOT NULL
- `offer_id` UUID NULL FK → `offer.offer_id`
- `attempted_unit_price` TEXT NULL, `attempted_quantity` TEXT NULL (as received)
- `reason_code` TEXT NOT NULL
- `is_automatic` BOOLEAN NOT NULL DEFAULT FALSE
- `submitted_by_account_id` UUID NULL
- `submission_time` TIMESTAMPTZ NOT NULL

Indexes: `(opportunity_id, participant_party_id, submission_time)`.

### 4.12 `competition_closure_record` (D-145)

The end-of-competition record of `competition-rules.md` §9.3 and §17. Written once when the competition closes; never updated or deleted.

- `opportunity_id` UUID PK
- `closed_at` TIMESTAMPTZ NOT NULL
- `rule_version` TEXT NOT NULL
- `record` JSONB NOT NULL — effective offers and versions, prices, quantities, `Pmin`, `Pmax`, `Qcap`, `Wp`, `Wq`, exact component and final scores, submission times, registration numbers, rank order, rejected submissions with reasons, allocation constraints
- `created_at` TIMESTAMPTZ NOT NULL

### 4.13 `participant_compliance` (D-148)

Latest compliance answer of one participant for one opportunity, built from `opportunity.participant_compliance_changed` (migration `V4`). `competition-service` never reads `PG-opportunity` (D-061).

- `opportunity_id`, `party_id` UUID — PRIMARY KEY together
- `complete` BOOLEAN NOT NULL
- `event_time` TIMESTAMPTZ NOT NULL — time of the event that set the row; an older event never overwrites a newer one
- `source_event_id` UUID NOT NULL; `updated_at` TIMESTAMPTZ NOT NULL

An offer on an opportunity with `participant_compliance_required` is accepted only when this row says `complete`; a missing row refuses the offer with reason `COMPLIANCE_INCOMPLETE`. A refused offer is recorded in `offer_submission_rejection` and changes nothing else (§4.11).

### 4.14 Settled-volume ledger for the Tiered tariff (D-166 to D-169)

Migration `V9` of `competition-service` (`V8` is reserved for the operator-token contract). Rules: `Docs/proposals/FEE-tiered-settled-volume.md`. Every ledger table in this section is append-only: an `UPDATE` or `DELETE` of a row is refused by trigger, and a correction is a new row. `invoice_number_counter` is the exception: it is not append-only, its one row per year is increased in place under its own rules below. `TRUNCATE` is refused by trigger from `V11`, which also refuses the deletion of an invoice and any change of its party, amounts, rate, tariff and issuance time; the status and settlement times of an invoice are changed by the service and are not guarded in the database. Triggers bind every role that is not a superuser: a superuser can disable them, so these rules hold in operation only once the service connects with a restricted role.

Added columns:

- `opportunity_cancellation_ahead` (`V25`, TD-006) — a cancellation that arrived before its publication: `opportunity_id` (PK), `source_event_id`, `event_time`, `recorded_at`, `applied_at` (set when the publication arrived and the competition was created as cancelled).
- `fee_account_text_version` (`V24`) — versions of the text that tells a payer where the platform fee is paid: `version_no` (identity), `body` TEXT NULL (1 to 2000 characters; null takes the text away), `test_content` BOOLEAN, `entered_by`, `entered_at`. The highest version is in force. Rows are never changed or removed (trigger). Starts empty; the content is the Owner's.
- `invoice_issuance_control`, `invoice_issuance_change`, `invoice_obligation` (`V13`, D-205, TD-015) — one state row, created disabled; the append-only history of its changes; and one obligation per allocation and liable side, recorded at selection for every allocation (D-326; before `V20` only while issuance was disabled), with basis, fee, rate, tariff model and version, tier determination and time. An obligation has no invoice number; its terms never change and it is never removed; `invoice_id` is set once: at the establishment of the allocation while issuance is enabled, or later by the reconciliation.
- `allocation_release_cause`, `invoice_obligation_closure` (`V14`, D-281) — the append-only record of the cause of an allocation's release (`cause`, `source` = `administrator`, `reason`, `evidence_reference`, operator, session, client and token id, time; the newest row is the cause in force), and the final closure of the participant's obligation without an invoice when that cause lies outside the participant. Guards: a cause only for a released allocation and not after the participant's obligation is invoiced or closed; a closure only by the cause in force; no change, removal or truncation; since `V20` (D-326, D-337) an obligation takes an invoice only when its allocation is established (`status = finalized` with `established_at`), and an obligation of a released allocation takes none, whatever the cause.
- `fee_rule_start` (`V20`, D-337) — one row, `rule = no_fee_before_disclosure` with `in_force_from`, written by the migration at its own time and never by the service. An open obligation of an allocation released before that instant was held under the earlier rule; the list of released allocations marks it for review. `V20` changes no stored row.
- `result_confirmation`, `result_confirmation_set`, `result_confirmation_set_member` and four columns of `allocation` (`V16`, D-291, `Docs/proposals/result-confirmation.md`) — `result_confirmation`: one row per allocation and side (`organizer`, `participant`) with `confirmation_id` (the set id, or the allocation id for the participant), `party_id`, `account_id`, `request_id` (NULL when the lapse job recorded it from identity's answer), `verified_at`, `evidence_id`, `authority_id`, `recorded_at`. `result_confirmation_set`: `set_id`, `opportunity_id`, `set_version` (unique per opportunity), `digest` of the member list, `created_at`. `result_confirmation_set_member`: per set the `allocation_id`, `participant_party_id`, `accepted_quantity` and `unit_price` the organizer's code was sent for. All three are append-only (a trigger refuses UPDATE and DELETE). No code, no mobile number and no counterparty data is stored. `allocation` gains `organizer_confirmed_at`, `established_at` (set with `status = finalized`), `confirmation_suspended_at` and `confirmation_suspension_reason` (`organizer_not_confirmed`, `both_not_confirmed`), `confirmation_window_held_at` (the window is not running because the code cannot be asked for) and `establishment_referred_at` with `establishment_referral_reason` (a waiting establishment referred to the administrator, and identity's reason name for the account), all NULL for rows that existed before `V16`; no existing row is changed and no time is estimated. Confirmations are read from `result_confirmation` only: a `confirmed_at` written before `V16` has no record and does not count.
- `confirmation_review`, `confirmation_review_step` (`V21`, D-323, `Docs/proposals/result-confirmation.md` §10) — `confirmation_review`: one row per allocation that was suspended at the end of its confirmation window (`allocation_id` PK, `opportunity_id`, `opening_reason`, `opened_at`, `limit_hours` 1–48, `limit_at`, `config_version_id`; the one extension as `extended_at`, `extended_by`, `extension_hours` 1–24, `extension_ends_at` ≤ `limit_at`; `limit_passed_at`). The opening and the limit never change, the extension and the passing of the limit are written once, and no row is removed (trigger). `confirmation_review_step`: the ordered, append-only record of a case (`step_no`, `step` = `opened`, `noted`, `extended`, `window_restarted` (`V22`), `returned`, `limit_passed`, `actor_id` = operator or `system`, `note`, `detail`, `recorded_at`). Neither table can be truncated (`V22`). No row is created for an allocation suspended before `V21`.
- `fee_debt`, `fee_debt_revision` (`V15`, D-289, TD-039, TD-048) — the platform-fee debt of one liable party of one allocation (`debt_id`, `allocation_id`, `liable_party_id`, `liable_side`, `established_at`, `revision`, `due_at`, `restriction_paused`, `closed_as` (`settled`, `cancelled`) with `closed_at`, `occurred_at`; unique per allocation and side), and the append-only history of its revisions with their `cause` (`transaction_established`, `payment_confirmed`, `confirmation_withdrawn`). No amount is stored: it stays with the invoice, or with the invoice obligation while issuance is disabled (TD-043). Never removed; party, allocation and establishment never change; every change is the next revision. "Overdue" is not stored. Nothing in the service records a debt yet: the establishment of a transaction (D-288) is not built.
- `competition_opportunity.activated_at` TIMESTAMPTZ NULL (`V12`, TD-014) — the time stated by `opportunity.activated`. NULL means not activated: no offer and no automatic bid is admitted, and the end job closes nothing. Rows that existed before `V12` keep NULL; no time is estimated.
- `competition_opportunity.closed_allocated_at` TIMESTAMPTZ NULL — written once by the transaction that decides `Closed, allocated`. NULL for competitions closed before `V9`; never estimated.
- `invoice.tier_determination_id` UUID NULL FK → `party_tier_determination`. CHECK: an invoice with `tariff_model = tiered` has one.
- `invoice.number_year` INT NOT NULL, `invoice.number_seq` BIGINT NOT NULL, `invoice.invoice_number` TEXT generated from the two (`INV-<year>-<number, six digits minimum>`); UNIQUE (`number_year`, `number_seq`), UNIQUE (`invoice_number`); immutable after insert (Decision D-180, `V10`). The UUID `invoice_id` stays the technical identifier.

`invoice_number_counter` (Decision D-180) — `solar_year` INT PK, `last_value` BIGINT NOT NULL (≥ 1). One row per Solar Hijri year, increased in the transaction that issues an invoice. It moves by exactly one, a year starts at 1, and each step must be carried by an invoice when its transaction commits; decrease, jump, reset, delete and truncate are refused by triggers. A PostgreSQL superuser can disable triggers; by the repository's development Compose file the service still connects as one, so the rule is enforced in operation only after the restricted runtime role exists (activation condition).

`invoice_settlement` — one authorized payment confirmation of one invoice, as stated by `contract-service` (D-110). The system of record stays `PG-contract` (D-063); this is the consumer's copy of the fact.

- `payment_confirmation_id` TEXT PK (opaque id of the confirmation)
- `invoice_id` UUID NOT NULL FK → `invoice`
- `confirmed_at` TIMESTAMPTZ NOT NULL — confirmation time of the owner of the fact
- `source_event_id` UUID NULL; `source` TEXT (`event` | `import`); `recorded_at` TIMESTAMPTZ NOT NULL

`party_volume_entry` — the ledger.

- `entry_id` UUID PK; `entry_seq` BIGINT identity, UNIQUE
- `trading_party_id` UUID NOT NULL — the party id supplied by `identity-service`; the same for every representative and for both roles (D-167)
- `side` TEXT (`organizer` | `winning_participant`); `entry_type` TEXT (`credit` | `import` | `reversal`)
- `allocation_id`, `invoice_id` (FKs), `opportunity_id`, `payment_confirmation_id` (FK → `invoice_settlement`)
- `reverses_entry_id` UUID NULL FK → self; `correction_id` UUID NULL FK → `volume_correction`
- `amount_irr`, `transaction_amount` NUMERIC NOT NULL — allocation amount (D-028); negative for a reversal
- `transaction_currency` TEXT NOT NULL CHECK (`IRR`) — non-IRR volume is disabled
- `closed_allocated_at`, `settled_at`, `qualified_at` TIMESTAMPTZ NOT NULL; CHECK `qualified_at` = the later of the two
- `recorded_at` TIMESTAMPTZ NOT NULL — decides the first Tehran day on which the row counts (D-166)
- `source` JSONB NOT NULL

Partial UNIQUE (`payment_confirmation_id`) for rows that are not reversals: one credit per confirmation. Partial UNIQUE (`reverses_entry_id`): a credit is reversed at most once.

`volume_correction` — what this service did with one `payment.confirmation_withdrawn` of `contract-service` (D-168, D-175, D-177). The authoritative withdrawal, with its reason and evidence reference, is `payment_confirmation_withdrawal` in `PG-contract` (§5.4.1). Append-only.

- `correction_id` UUID PK; `withdrawal_id` TEXT UNIQUE (the producer's identifier; one withdrawal is applied once)
- `payment_confirmation_id` TEXT UNIQUE, deliberately **without** a foreign key: a withdrawal may arrive before its confirmation and must still stop it from counting; `invoice_id` UUID FK
- `actor_id` TEXT NOT NULL (the operator named by the event envelope); `withdrawn_at` TIMESTAMPTZ (the producer's clock); `created_at` TIMESTAMPTZ (this service's clock)
- `confirmation_known` BOOLEAN (false when the confirmation had not arrived); `before_state` JSONB
- `source_event_id` UUID NULL; `correlation_id`, `causation_id` TEXT NULL

`invoice_status_transition` — history of the settlement status of an invoice (D-177). `invoice.status` and `invoice.settled_at` are a projection of the confirmations that still stand; every change is appended here. Append-only.

- `transition_id` UUID PK; `transition_seq` BIGINT identity; `invoice_id` UUID FK
- `previous_status`, `resulting_status` TEXT; `previous_settled_at`, `resulting_settled_at` TIMESTAMPTZ NULL
- `cause` TEXT (`payment_confirmed` | `confirmation_withdrawn`); `payment_confirmation_id` TEXT; `correction_id` UUID NULL FK → `volume_correction`
- `valid_confirmation_ids` JSONB (the confirmations that stood); `source_event_id` UUID NULL; `recorded_at` TIMESTAMPTZ

`party_tier_determination` — the volume and tier of one party on one Tehran day under one bound configuration version; the calculation evidence of the invoices that name it (D-029).

- `determination_id` UUID PK; UNIQUE (`trading_party_id`, `tehran_date`, `config_version_id`)
- `window_days` INT; `window_start`, `window_end` TIMESTAMPTZ (start inclusive, end exclusive)
- `volume_irr` NUMERIC ≥ 0; `tier_index` INT; `fee_rate_percent` NUMERIC; `schedule` JSONB (the bound schedule)
- `counted_entry_ids` JSONB; `counted_entries_sha256` TEXT; `determined_at` TIMESTAMPTZ

`volume_ledger_milestone` — the two prerequisites of a Tiered determination. `history_complete` is written only by the approved historical import (D-169), with the SHA-256 of the approved dry-run report and the approval reference. `trading_party_identity_confirmed` records that the identity owner's party id is confirmed as the stable trading-party identity (D-167); no code in the service writes it, and how it is recorded belongs to the identity contract (`Docs/proposals/FEE-settlement-integration.md` §A, PROPOSED). Without both, no Tiered fee is calculated and Fixed is not substituted.

`invoice_settlement.paid_at` (nullable) is the payment time when the event states it: evidence only, never later than `confirmed_at` (CHECK), and never used for a window.

---

### 4.15 `party_restriction` and `party_restriction_sync` (copy of identity's party restrictions)

A copy, not an authority: `identity-service` decides whether a trading party is identity-restricted and announces it with `identity.party_restriction_changed` and a snapshot (`Docs/proposals/trading-party-identity.md`). `competition-service` keeps the latest state of each party to apply the pauses, freezes and holds of Decisions D-229, D-237, D-238, D-242, D-251 and D-260. The copy itself changes no deadline and stops nothing, and the decision at establishment does not read it: that one asks identity for the standing of the party (D-291 amendment). Migration `V17`.

| Table | Column | Meaning |
|---|---|---|
| `party_restriction` | `party_id` (PK) | The canonical trading party, as identity names it. |
| | `revision` | Rises by one at every change of the causes. The highest revision wins; an equal or lower one changes nothing, so an event may be repeated or arrive late and no marker of processed events is kept. |
| | `causes` | The full state of that revision as `[{ cause, since }]`, sorted by cause; empty when the party is clear. `since` is when that cause began and does not move while other causes come and go. A cause name without a rule here is kept and read as a restriction, never as clear. |
| | `occurred_at`, `recorded_at` | When identity recorded the revision; when this service wrote it. |
| `party_restriction_sync` | `compared_at`, `last_attempt_at`, `last_error` | One row. When the copy last agreed with a complete, current snapshot of identity. |
| | `unreadable_event_at` | When an event about a party restriction last could not be read (`V18`). |

- A party without a row was never restricted. No name, no document and no date of a document is stored.
- The state of every party is **unknown** until the first complete comparison and again when the last one is older than 900 s (comparison every 60 s). While it is unknown no step is taken against a party that cannot be undone and no stored deadline is changed; a step deferred for this reason is recorded with its reason, visible to administrators, and runs under the state known once the comparison is back (MasterAgent, REQ-20261230-76).
- A message on the queue that is not JSON, or an envelope of another event type, never reaches the handler; it marks the copy unknown in the same way.
- An event that cannot be read says that something changed and not what. From that moment the state of every party is unknown until a comparison that began afterwards has succeeded, so an earlier "clear" does not go on standing; the event itself is refused and ends in the dead-letter queue.
- A revision that identity timed before `snapshot_at` but committed after the page was read is in neither that snapshot nor, if its event was lost as well, the copy. The copy is then behind by that revision for at most one comparison interval.
- A snapshot is applied whole or not at all. One that is older than the read, from the future, leaves out a party known here or gives it a lower revision is refused.
- A cause that was added and removed entirely between two revisions this service received leaves no trace here; no pause is derived for it. The record of every revision is identity's.
- Closed unless `PARTY_RESTRICTION_SYNC_ENABLED` is exactly `true`. Queue `competition.party-restrictions`, declared and bound by the consumer; scope `hamsu-party-restriction-read`.

### 4.16 Freeze of a competition (`V19`; D-238, D-242, D-243, D-254, D-256)

Technical determination of MasterAgent (REQ-20261230-76, 2026-12-30), within those decisions. Four points below are such determinations and not owner decisions: the refusal of a withdrawal and of a change of automatic bidding during a freeze; the wait instead of a freeze for a cause without a rule; the cancellation at the end for a revocation that began before the end and was learned too late; the interval of the wait at the end.

`competition_opportunity` gains `frozen_at` with `freeze_cause`, and `end_deferred_at` with `end_deferral_reason`. `competition_freeze_record` is the append-only history: `kind` (`frozen`, `cancelled_at_end`, `end_deferred`, `end_deferral_lifted`), `reason`, the `organizer_revision` of the copy the step rests on, `cause_since`, `occurred_at`. No name and no identity detail.

- **Freeze.** An active competition (open, activated, end not reached) whose organizer has the cause `verification_revoked` in the copy (§4.15) is frozen in the transaction that records that state, under the competition lock. An expired passport alone does not freeze (D-229). A competition that becomes active while its organizer is known to be revoked is frozen from its first moment. Event `competition.frozen` `{ opportunity_id, frozen_at, end_time }`: it names neither the organizer nor the reason (D-017). The freeze, and the cancellation at the original end, raise the competition's `lock_version`.
- **Activation and revocation at the same moment.** While the copy is kept, the activation of a competition and the recording of a revocation both take one transaction lock per organizer before any competition lock (organizers in ascending id, then competitions). They run one after the other, so an active competition of a revoked organizer is not left unfrozen between them. Besides this, every comparison of the copy (§4.15) freezes the active competitions of every revoked organizer in the snapshot, changed or not, and the end selects no winner when the revocation began before it.
- **While frozen.** A new offer or a revision is refused and recorded as `COMPETITION_FROZEN`; a withdrawal and a change of automatic bidding answer 409 `COMPETITION_FROZEN`; an automatic check submits nothing and keeps its place. Offers, rankings, prices, quantities and the end time stay as they were. The public state carries `paused: true`; the rows of a participant's own offers and the monitoring reads of `competition:monitor` carry `paused` too, and `acceptsOffers` is false while it is true. Stopping one's own automatic bidding stays possible: it changes no offer.
- **No automatic end of a freeze.** A clearance of the organizer changes nothing here. Only the authorized resumption of D-255 ends a freeze; it is built separately.
- **At the original end.** A frozen competition is cancelled without winners, whatever is known of the organizer then: `phase = cancelled`, `outcome_reason = frozen_at_original_end`, no allocation, no closure ranking; event `competition.cancelled_while_frozen`. The same holds when the copy shows at the end that the revocation began before the end although no freeze was applied in time.
- **Unknown at the end.** While the copy is kept (`PARTY_RESTRICTION_SYNC_ENABLED`) and the organizer's state is unknown, or it carries a cause this service has no rule for, winners are not selected: the end job waits (`PARTY_RESTRICTION_DEFER_SECONDS`, 60 when unset) and asks again. The end time and every stored deadline stay unchanged, no offer is admitted meanwhile, and the wait is on record with its reason (`end_deferred`, then `end_deferral_lifted`). The end then runs under the state that is known. With the switch closed nothing reads the copy and the end runs as before; a wait still on record from the time the copy was kept is closed then (`end_deferral_lifted`).
- **Not in this step:** the resumption (D-255), the pauses of confirmation and fee deadlines (D-260, D-251), the closure of paused deadlines at a cancellation (D-254: there is no paused deadline before the pauses exist), the bidder's side of D-229, the notices to participants and the audit record. `opportunity-service` does not consume `competition.cancelled_while_frozen` yet; quota and organizer consequences (D-241) land there.

## 5. `PG-contract` (`contract-service`)

### 5.1 `commitment`

> **Superseded by Decision D-288 (2026-12-28).** No transaction-specific signature, certificate, signature provider or commitment signing exists, and no other acceptance step replaces it. A transaction is established when the platform discloses the counterparties of an allocation to each other after confirmed results and final allocation. Text here about commitment signing, signature deadlines and signature providers is kept as history and is not an active rule. Sections 5.1 and 5.2 describe the signed commitment and its signatures and are not to be built. The record of the disclosure event that establishes a transaction (allocation, the two parties, time, idempotency key, audit reference) is to be specified before implementation (D-288).

- `commitment_id` UUID PK
- `allocation_id` UUID NOT NULL UNIQUE (opaque; D-111)
- `opportunity_id` UUID NOT NULL
- `organizer_party_id` UUID NOT NULL
- `participant_party_id` UUID NOT NULL
- `status` TEXT NOT NULL CHECK (`pending` | `partially_signed` | `fully_signed` | `expired` | `released` | `superseded`)
- `response_deadline_at` TIMESTAMPTZ NULL
- `signature_deadline_at` TIMESTAMPTZ NULL
- `created_at` TIMESTAMPTZ NOT NULL
- `updated_at` TIMESTAMPTZ NOT NULL

Indexes: `(opportunity_id)`; `(status, response_deadline_at)`.

### 5.2 `commitment_signature`

- `commitment_signature_id` UUID PK
- `commitment_id` UUID NOT NULL FK → `commitment.commitment_id`
- `signing_party_id` UUID NOT NULL
- `signing_side` TEXT NOT NULL CHECK (`organizer` | `winning_participant`)
- `status` TEXT NOT NULL CHECK (`pending` | `signed` | `failed` | `expired`)
- `provider_evidence_id` TEXT NULL
- `provider_payload_ref` TEXT NULL
- `signed_at` TIMESTAMPTZ NULL
- `updated_at` TIMESTAMPTZ NOT NULL

UNIQUE (`commitment_id`, `signing_party_id`).

### 5.3 `disclosure_grant`

Immutable after insert (D-112).

- `disclosure_grant_id` UUID PK
- `allocation_id` UUID NOT NULL UNIQUE
- `commitment_id` UUID NOT NULL FK → `commitment.commitment_id`
- `granted_at` TIMESTAMPTZ NOT NULL
- `predicate_snapshot` JSONB NOT NULL (frozen D-017 evaluation facts)

### 5.3A `allocation_transaction` (D-288, D-291; `V6`)

The record of the disclosure event that establishes a transaction. One row per allocation, written once from `allocation.established` of `competition-service`. `competition-service` stays the authority for the establishment, for the disclosure authorization and for the fee debts; this row is the copy of `contract-service` for the transaction record and contract tracking and creates no obligation. It replaces `disclosure_grant` (§5.3), which named a commitment that no longer exists (D-288) and is not built.

- `allocation_id` UUID PK
- `opportunity_id` UUID NOT NULL
- `organizer_party_id` UUID NOT NULL
- `participant_party_id` UUID NOT NULL (CHECK: differs from `organizer_party_id`)
- `established_at` TIMESTAMPTZ NOT NULL (the moment of mutual disclosure, as the event states it)
- `source_event_id` UUID NOT NULL UNIQUE (idempotency key and audit reference)
- `recorded_at` TIMESTAMPTZ NOT NULL

Append-only: the migration refuses UPDATE, DELETE and TRUNCATE. A repeated event changes nothing; an event that states other facts for a recorded allocation is refused and never written over. No name, no amount, no confirmation detail and no counterparty field is stored. No existing row of any table is changed.

### 5.4 `payment_confirmation`

Authoritative SoR in `PG-contract` (D-063 / D-110). Links by opaque **`invoice_id`** (no FK into `PG-competition`). At most **one successful** confirmation per invoice. Confirming one party’s invoice does **not** settle the counterparty’s invoice.

- `payment_confirmation_id` UUID PK
- `invoice_id` UUID NOT NULL
- `allocation_id` UUID NULL
- `liable_party_id` UUID NULL
- `status` TEXT NOT NULL CHECK (`succeeded` | `rejected`)
- `confirmed_by_actor_id` TEXT NOT NULL
- `justification` TEXT NULL
- `confirmed_at` TIMESTAMPTZ NOT NULL

Partial UNIQUE: at most one row with (`invoice_id`) where `status` = `succeeded`.
Indexes: `(invoice_id)`.

On success, emit `payment.confirmed` carrying at least `invoice_id` for eventual invoice status sync in `PG-competition`.

**Decisions D-174 to D-176 (2026-12-24; implemented on PR #44, not merged):**

- Further columns, so that `payment.confirmed` repeats persisted state (D-176): `paid_at` TIMESTAMPTZ (actual payment time; never later than `confirmed_at`, D-174), `amount` NUMERIC and `currency` TEXT (`IRR` only) as read from the invoice owner, `request_id` UUID UNIQUE (idempotency of the confirming command), `correlation_id` TEXT NULL, `created_at` TIMESTAMPTZ. A `succeeded` row has allocation, liable party, payment time, amount and currency.
- `confirmed_at` is the service clock at the confirmation.
- Rows are append-only (update and delete are refused).
- "At most one successful confirmation per invoice" means one that is not withdrawn; it is enforced by a trigger that serializes the confirmations and withdrawals of one invoice.
- `outbox_message` as in §0.

#### 5.4.1 `payment_confirmation_withdrawal` (D-175)

Append-only. One row per withdrawn confirmation.

- `withdrawal_id` UUID PK
- `payment_confirmation_id` UUID NOT NULL UNIQUE FK → `payment_confirmation`
- `invoice_id` UUID NOT NULL
- `reason` TEXT NOT NULL (not blank)
- `evidence_reference` TEXT NULL (a reference, never the evidence)
- `withdrawn_by_actor_id` TEXT NOT NULL
- `withdrawn_at` TIMESTAMPTZ NOT NULL (service clock)
- `request_id` UUID NOT NULL UNIQUE; `correlation_id` TEXT NULL; `created_at` TIMESTAMPTZ NOT NULL

On insert, emit `payment.confirmation_withdrawn` with the identifiers, amount and time; never the reason or evidence. No route writes either table yet.

### 5.5 `payment_receipt`

- `receipt_id` UUID PK
- `invoice_id` UUID NOT NULL
- `uploader_party_id` UUID NULL
- `object_key` TEXT NOT NULL (MinIO)
- `transaction_reference` TEXT NULL
- `review_status` TEXT NOT NULL CHECK (`uploaded` | `under_review` | `accepted_for_confirmation` | `rejected`)
- `uploaded_at` TIMESTAMPTZ NOT NULL

Indexes: `(invoice_id, uploaded_at)`.

**As built (`V5__payment_receipt.sql`, not applied on any host):** `uploader_party_id` is NOT NULL; further columns `request_id` UUID UNIQUE (idempotency of the submission), `reviewed_by_actor_id`, `reviewed_at`, `review_note` (the last review step; internal; a rejection requires the note) and `created_at`. Every review step is also one append-only row of `payment_receipt_review` (`review_id`, `receipt_id` FK, `from_status`, `to_status`, `actor_id`, `note`, `reviewed_at`; one row per receipt and status reached), so the reviewer who took a receipt into review stays known after its outcome. The evidence columns never change; `review_status` moves forward only (`uploaded` → `under_review` → `accepted_for_confirmation` | `rejected`, or from `uploaded` straight to an outcome) and an outcome is final; rows are never deleted or truncated. Several receipts per invoice and a repeated `transaction_reference` are stored and reported to the reviewer, neither refused nor accepted automatically, because `fees-invoices-payment.md` §6 defines no rule for them. A receipt and its review write no event and change no invoice or confirmation. No route, file upload or permission uses the table yet.

**Added by `V8__receipt_rejection_reason_text.sql` (not applied on any host):** `receipt_rejection_reason_text_version` — `version_no` (identity), `reason_code` (one of the six standard reasons), `text_fa`, `text_en` TEXT NULL (1 to 500 characters; null: the page's own text), `entered_by`, `entered_at`. The highest version of a reason is in force; rows are never changed or removed (trigger). Starts empty.

**Added by `V7__payment_receipt_file_and_reason.sql` (not applied on any host):** on `payment_receipt` the columns `content_type` (`application/pdf` | `image/jpeg` | `image/png`, NULL for a receipt recorded before) and `size_bytes`, both evidence that never changes, and `rejection_reason_code` (one of the proposed standard reasons, only on a rejected receipt); index `(review_status, uploaded_at, receipt_id)`. On `payment_receipt_review`: `rejection_reason_code` and `client_id` (the Admin client of the step). On `payment_confirmation`: `confirmed_by_client_id` and `evidence_reference` (up to 500 characters; where the bank evidence is kept). New table `operator_token_use` (`token_id` TEXT PK, `expires_at`, `used_at`): single use of an operator token by the sensitive Admin commands of contract-service (D-161).

### 5.6 `reserve_progression`

- `reserve_progression_id` UUID PK
- `opportunity_id` UUID NOT NULL
- `released_allocation_id` UUID NULL
- `invited_party_id` UUID NULL
- `invited_offer_id` UUID NULL
- `status` TEXT NOT NULL CHECK (`invited` | `accepted` | `expired` | `exhausted`)
- `invited_at` TIMESTAMPTZ NOT NULL
- `expires_at` TIMESTAMPTZ NULL

Indexes: `(opportunity_id, status)`.

### 5.7 `external_contract_tracking`

- `external_contract_tracking_id` UUID PK
- `allocation_id` UUID NOT NULL
- `status_label` TEXT NULL
- `notes` TEXT NULL
- `updated_at` TIMESTAMPTZ NOT NULL

UNIQUE (`allocation_id`) for MVP single tracking row per allocation.

Also: `outbox_message`, `scheduled_job` (deadlines, reserve expiry), optional `config_local_read_model`.

---

## 6. `PG-config` (`config-service`)

### 6.1 `published_config_version`

- `config_version_id` UUID PK
- `version_no` BIGINT NOT NULL UNIQUE
- `published_at` TIMESTAMPTZ NOT NULL
- `published_by_admin_actor_id` TEXT NOT NULL — the subject of the publisher's verified operator token
- `source_draft_ids` JSONB NULL
- `is_current` BOOLEAN NOT NULL DEFAULT FALSE
- `publication_id` UUID NOT NULL UNIQUE — the Admin backend's publication request; a repeated request returns this version (D-153)
- `approval_evidence` JSONB NOT NULL — per change, as stated by the Admin backend (D-153, D-160): setting, draft, original author, every contributor, approver, publisher, approved draft revision and time, previous and new value, and the draft's action history
- `changed_keys` JSONB NOT NULL — per change: setting, previous value, new value
- `publication_auth` JSONB NULL — how the publisher was authenticated: command client, operator subject, identity-provider session, permission, whether the publisher was proven to be the Super Admin (D-193), correlation id. Never a token. NULL only for a version published before the operator-token contract

Partial UNIQUE: at most one row with `is_current` = TRUE.
Indexes: `(published_at DESC)`.

`operator_token_use` (`token_id` TEXT PK, `expires_at` TIMESTAMPTZ NOT NULL, `used_at` TIMESTAMPTZ NOT NULL) records the operator token of each publication in the publication's transaction, so a token is accepted once; rows are removed after expiry. It holds token ids only.

A version is a complete snapshot: it has one entry for every published setting, not only the changed ones. Rows are immutable (D-153): a trigger refuses every DELETE and every UPDATE except moving `is_current` from TRUE to FALSE.

### 6.2 `published_config_entry`

Published entries are for non-secret runtime configuration. They must not become a plaintext store for SMTP passwords or other §8.4 secrets; secret material stays in the approved secret store, with references only if/when a Decision defines the reference model.

- `config_entry_id` UUID PK
- `config_version_id` UUID NOT NULL FK → `published_config_version.config_version_id`
- `setting_key` TEXT NOT NULL
- `value` JSONB NOT NULL (D-116)
- `created_at` TIMESTAMPTZ NOT NULL

UNIQUE (`config_version_id`, `setting_key`).
Indexes: `(setting_key)`.

Entries are immutable (D-153): a trigger refuses every UPDATE and DELETE.

Setting-key catalog and business meaning: `admin-panel.md` and domain Docs—not duplicated as columns here.

### 6.3 Outbox

`outbox_message` required; emit `config.published` with `config_version_id`, `version_no` and `published_at` for D-104 consumers. The event carries no configuration value (D-153).

### 6.4 `consumer_sync_status` (D-153)

- `consumer_service` TEXT PK
- `applied_config_version_id` UUID NOT NULL FK → `published_config_version.config_version_id`
- `applied_version_no` BIGINT NOT NULL
- `reported_at` TIMESTAMPTZ NOT NULL

What each consumer last reported as applied. Operational status for the Admin Panel; it is not configuration. A report never moves a consumer backwards.

### 6.5 Setting registry (D-153)

The typed registry of settings (type, unit, structural limits, dependencies, consumers, decision references, approved or open) is code in `config-service` (`src/config/registry.ts`), served to the Admin Panel through the internal API. It holds no live value. Since D-158 and D-159 no setting is open. The retention periods (D-278, `retention.<category>_months`) have no consumer: they record a policy and nothing acts on them. Values the owner approved are repeated in the registry as documented values with their decision; the Tiered settings (D-159) carry none. The registry also holds rules between settings that a publication must satisfy: minimum ≤ maximum duration, automatic-bid default ≥ minimum, and a complete tariff model. Document sizes are byte counts with 1 MB = 1,048,576 bytes (D-156).

---

## 7. `PG-notification` (`notification-service`)

### 7.1 `notification_record`

- `notification_id` UUID PK
- `class` TEXT NOT NULL CHECK (`critical` | `non_critical`)
- `event_type` TEXT NOT NULL
- `recipient_account_id` UUID NOT NULL
- `recipient_party_id` UUID NULL
- `channel` TEXT NOT NULL CHECK (`in_app` | `email` | `sms` | `web_push`)
- `template_key` TEXT NULL
- `body_persian` TEXT NOT NULL
- `payload` JSONB NULL
- `status` TEXT NOT NULL CHECK (`pending` | `sending` | `delivered` | `failed` | `expired`)
- `correlation_event_id` UUID NULL
- `created_at` TIMESTAMPTZ NOT NULL
- `expires_at` TIMESTAMPTZ NULL
- `updated_at` TIMESTAMPTZ NOT NULL

Indexes: `(recipient_account_id, created_at DESC)`; `(status, created_at)`; `(correlation_event_id)`.

### 7.2 `delivery_attempt`

- `delivery_attempt_id` UUID PK
- `notification_id` UUID NOT NULL FK → `notification_record.notification_id`
- `attempt_no` INT NOT NULL
- `provider` TEXT NULL
- `provider_message_id` TEXT NULL
- `status` TEXT NOT NULL CHECK (`succeeded` | `failed`)
- `error` TEXT NULL
- `attempted_at` TIMESTAMPTZ NOT NULL

UNIQUE (`notification_id`, `attempt_no`).

### 7.3 `in_app_inbox_item`

- `inbox_item_id` UUID PK
- `notification_id` UUID NOT NULL UNIQUE FK → `notification_record.notification_id`
- `recipient_account_id` UUID NOT NULL
- `read_at` TIMESTAMPTZ NULL
- `created_at` TIMESTAMPTZ NOT NULL

Indexes: `(recipient_account_id, created_at DESC)`.

### 7.4 `notification_preference`

Non-critical only (D-096/D-116). Critical ignores this table.

- `preference_id` UUID PK
- `recipient_account_id` UUID NOT NULL
- `channel` TEXT NOT NULL CHECK (`email` | `sms` | `web_push`)
- `enabled` BOOLEAN NOT NULL
- `updated_at` TIMESTAMPTZ NOT NULL

UNIQUE (`recipient_account_id`, `channel`).

### 7.5 Operational alerts and contacts (Decision D-173)

Physical schema: `services/notification-service/flyway/sql`. Implemented first for configuration synchronization alerts.

- `event_inbox`: processed event ids (idempotent consumption).
- `incident`: one outage of one service, keyed by the publisher's `incident_id`; stale, blocked and recovered times.
- `notification_record` (§7.1) additionally: `dedupe_key`, `incident_id`, `recipient_kind` (`account` | `operational_contact` | `admin_feed` | `none`), `contact_id`, `locale`, `template_version`, retry fields. `recipient_account_id` is set only for accounts.
- `notification_record.status`: `pending` | `sending` | `accepted` | `delivered` | `failed` | `expired` | `unknown`. `accepted` means a provider took the message; `delivered` needs delivery evidence; `unknown` is never resent automatically.
- `delivery_attempt.outcome` (replaces `status` of §7.2): `accepted` | `refused` | `unknown` | `unavailable`.
- `operational_contact`, `recipient_group`, `recipient_group_member`, `alert_route`: encrypted phone and email, masked form, verification time per channel. An unverified channel is not sent to.
- `notification_template`: versioned by key, channel and locale; one active version.
- `communication_audit`: append-only operational audit of this service, without contact values.
- The Main notification center reads `in_app_inbox_item` (§7.3) scoped to the session's account. Its routes under `/api/v1/notifications` are a DRAFT and answer only where `NOTIFICATION_CENTER_ENABLED=true` (M08 stays deferred).

Template/class authoritative published values live in `PG-config`; optional local read-model allowed.

Also: `outbox_message` if emitting; Redis idempotency for inbound consumers (D-062).

---

### 7.6 Verification, retention and support policies (Decision D-178; `notification` V8)

| Table or column | Holds |
|---|---|
| `contact_verification` | one code attempt: keyed code hash, address index, expiry, failures, single use |
| `incident.reminder_sent_at`, `notification_record.cancelled_at`, `route_event_type` | the single reminder and cancellation |
| `notification_template.editors` | everyone who wrote a revision; published versions are immutable |
| `retention_hold`, `retention_run` | holds and the record of each cleanup |
| `customer_ticket.organization_ref`, `resolved_at`, `closed_at` | organization scope; reopening and retention anchors |
| `customer_ticket_history`, `support_ticket_read`, `support_ticket_access` | assignment and status history, unread position per reader, explicit access |
| `support_attachment`, `support_attachment_scan`, `support_upload_slot` | file state, scan history, two-upload limit |
| `worker_heartbeat` | liveness for the outside monitor |

Support retention: two years after `closed_at`. A resolved ticket that was never closed is not deleted. Organization representation is asked from `identity-service`; no representative registry exists here.

### 7.7 Support service levels (`notification` V14, D-178 amendment of 2026-12-25)

| Table or column | Holds |
|---|---|
| `support_policy_version` | versioned calendar, targets, categories and escalation; one draft, one active; content immutable; publisher differs from author |
| `customer_ticket.priority`, `category` | set by `support:manage`; a new ticket is `normal` |
| `customer_ticket.sla_policy_version`, `*_due_at`, `*_at_risk_at`, `first_responded_at` | the version and instants a ticket was given; a later version changes none of them |
| `support_escalation` (V15) | one record per ticket, target, level (`approaching`, `breached`) and due instant; policy version, group, message state (`not_enabled` until delivery is built) |

## 8. `PG-audit` (`audit-service`)

### 8.1 `audit_record`

Append-only; corrections are new rows (D-070/D-107/D-116).

- `audit_id` UUID PK
- `timestamp` TIMESTAMPTZ NOT NULL (action time; retention clock D-100)
- `actor_id` TEXT NOT NULL (system sentinel UUID for automated actors—D-116)
- `role` TEXT NULL
- `action` TEXT NOT NULL
- `target_resource_id` TEXT NULL
- `ip_address` TEXT NULL (NULL when unavailable)
- `status` TEXT NOT NULL
- `justification` TEXT NULL
- `correction_of_audit_id` UUID NULL FK → `audit_record.audit_id`
- `config_version_id` UUID NULL
- `correlation_event_id` UUID NULL
- `frozen_snapshot` JSONB NOT NULL
- `archived` BOOLEAN NOT NULL DEFAULT FALSE
- `archived_at` TIMESTAMPTZ NULL

Indexes: `(timestamp)`; `(actor_id, timestamp)`; `(action, timestamp)`; `(target_resource_id)`; `(archived, timestamp)` for cold-archive jobs.

Built in `V2` of `audit-service`. `audit_id` is the id of the event that stated the record (`audit-log.md` §12.5), so a repeated delivery adds nothing. The migration refuses UPDATE, DELETE and TRUNCATE for everyone; `archived` and `archived_at` therefore stay as written until the archive (D-101) is built with a migration of its own. A correction names an existing row and never itself.

### 8.2 `audit_archive_pointer`

- `audit_id` UUID PK FK → `audit_record.audit_id`
- `archive_uri` TEXT NOT NULL (encrypted cold tier / MinIO or off-host—product choice operational)
- `archived_at` TIMESTAMPTZ NOT NULL

No hard-delete (D-101).

---

## 9. Non-PostgreSQL durable stores

- **Redis:** Idempotency SoR (D-062); optional SSE fan-out buffers (not ranking SoR—D-106).
- **MinIO:** Objects for KYC docs and receipts; PG stores keys only (D-086).
- **RabbitMQ:** Transport for outbox-published events.
- **Main Keycloak / Admin IdP:** Identity provider state; prefer IdP-native persistence (D-116).

---

## 10. Party id quick reference

- Natural person and legal entity → `trading_party_id` (D-172)
- Rows written before D-172 may hold a `user_account_id` or `organization_id` (D-115, D-114); they are not rewritten
- Downstream columns named `participant_party_id`, `organizer_party_id`, `liable_party_id`, `signing_party_id`, `party_id` store these opaque UUIDs with **no FK** outside `PG-identity`

---

## 11. Completion criteria (D-102 gate)

This artifact is gate-complete when:

1. Sections 1–8 define MVP entities, PKs/uniques, intra-DB FKs, and isolation rules for Admin DB and all main-plane DBs including `PG-config`.
2. Shared outbox/job/config-read-model patterns are specified (§0).
3. Remaining inventable durable-shape gaps are closed by D-115/D-116 (or explicitly deferred non-blocking below).
4. Flyway migrations in Phase 3 implement only this ratified content.

### Explicitly deferred (non-blocking for model shape; escalate if coding would invent business rules)

- Full Admin `setting_key` catalog values and JSON schemas per key (`admin-panel.md` / domain owners).
- Full `action` code catalog for audit (evolves with instrumentation; D-072 coverage).
- Exact notification template body text and per-event recipient matrices (`notifications.md` IR-12).
- Cold-archive product SKU beyond encrypted tier + pointer URI (D-101).
- OpenAPI/event payload field catalogs beyond ids required by D-065/D-110.
- Registration/auth provider enablement and RBAC technical permission keys listed in §2.11 (functional rules are in `user-registration-authentication.md`).

Coverage of registration/authentication durable shape for currently specified flows does **not** claim the entire product data model is complete; later user stories may extend this document.

---

## 12. Decision index (data-model relevant)

- Isolation / Admin: D-054–D-060
- Outbox / jobs / idempotency / events: architecture; D-062; D-065; D-082
- Config store / consume: D-103; D-104; D-116
- Offers / ranking / alias: D-105; D-106; D-113; D-116
- Audit fields: D-070; D-100; D-101; D-107; D-116
- Allocation / invoice / payment: D-108; D-109; D-110; D-116
- Commitment / disclosure: D-111; D-112
- Identity parties: D-114; D-115; D-116
- Gate artifact: D-102
- Opportunity and competition persistence for approved rules: D-145 (§3.4–§3.6, §4.9–§4.12)
- Product catalog, attribute engine and specification binding: D-146 (§3.7–§3.9)
- Delivery and commercial terms: D-147 (§3.7, §3.8)
- Attachments and participant compliance: D-148 (§3.7, §3.10–§3.12, §4.10, §4.13)
- Template publication by a second operator: D-150 (§3.8, read from `catalog_audit`; no new column)
- Delivery details after final allocation: D-151 (§3.13)
- Automatic-bidding hold: D-152 (§4.8)

## Approved requirements pending implementation (reconciled 2026-12-26)

Copied from the Decision Log, which stays canonical. Not implemented unless a release says so. Where text above in this document conflicts with a requirement here, the requirement here (the later decision) governs.

#### D-201 — One representative with signing authority per company in the MVP

- **Decision:**
  1. For each company the MVP recognizes one verified representative with verified legal signing authority. Company, person, signing authority and their link to the canonical company identity are verified; association, membership or a CEO relationship alone establishes no signing authority. Without verified authority there is no binding acceptance and no applicable commercial activity.
  2. That representative accepts undertakings for the company with a dedicated SMS code to their own verified mobile number. The acceptance is bound to company, representative, authority, undertaking version, activity, transaction, code verification and time, and is distinct from personal acceptance (D-198).
  3. Deferred until after the MVP: organization charts, internal hierarchies, departments, several internal operator levels, employee role management, delegated signing authority, internal maker-checker or multi-level approval, internal permission matrices. No service or infrastructure is built for them.
  4. Admin Panel governance (Super Admin, dynamic roles, permission registry, approval workflows, administrative RBAC and audit) is unaffected.
  5. A representative whose authority expired or was revoked accepts nothing further; history and past evidence are preserved. This activates no trading.
- **Technical determination TD-012 (MasterAgent, as delegated):** replacement follows `kyc-eligibility.md` §6: request with documents, decision by a `kyc:decide` holder, the current representative stays active until approval, then one atomic switch (previous superseded). A representative known to have lost authority is deactivated at once, and the company has no accepting person until the approval. Unfinished acceptance transactions of the previous representative are void. Accepted undertakings remain the company's; the legal review of final wording confirms this.

#### D-209 — Foreign individuals and companies are in the MVP

- **Decision:**
  1. Foreign individuals and companies are MVP users; Afghan customers are a primary target group. Nationality alone excludes no one.
  2. They use the same account, identity, verification, eligibility, participation, undertaking, restriction and audit architecture; no separate platform or parallel workflow.
  3. A passport is the individual's primary identity document (nationality, issuing country, number, legal name, birth date, validity, image). A company supplies registered name, country, registration number and authority, registration documents, verified representative and signing-authority evidence (D-201 applies); no Iranian identifiers are required.
  4. Verification is manual and explicit in the Admin Panel, with approval, rejection, reasons, correction requests and history; no generic bypass; no new permission outside the registry.
  5. Automated international verification providers are deferred; none is bought or activated without approval.
  6. Canonical identity (D-172) is kept: identifiers are read with their jurisdiction; a renewed passport creates no new person; names alone merge nothing.
  7. Documents follow D-207. Mobile verification and undertaking OTP stay mandatory. No new currency, international payment or cross-border settlement, and no new country restriction.
- **Technical determination TD-018 (MasterAgent)** on `proposals/international-identity.md` §10, under the delegation in the same instruction ("Delegate routine technical decisions to MasterAgent"): documents of any country are reviewed manually with no country list, following the instruction not to add country restrictions (1, 3); passport only, following item 3 (2); registration certificate or extract plus signing-authority evidence (4); tax number and LEI optional (5); existing KYC view and decide keys cover foreign cases (6); the reviewer confirms a renewed document against the earlier one (7); joins, corrections of joins, branches, mergers and succession stay unsupported and nothing is merged automatically (9, 10, 11); beneficial owners stay uncollected pending legal advice (13); retention follows D-207 (15); existing records are counted read-only before any mapping (17).
- **Open:** foreign mobile numbers and international SMS (separate owner decision); effect of passport expiry after approval (8); sanctions and country eligibility screening before participation (14); legal review of 13 and 14 before production.
- **Amendment (2026-12-25, owner final approval of OD-019):** see D-210: foreign parties are in the MVP with Iranian mobile numbers and mandatory SMS verification; international numbers and SMS are deferred.
- **Amendment (2026-12-26, owner partial approval of OD-019):** a foreign-national identification code is an optional field with an automatic Finnotech inquiry; see D-220.
- **Amendment (2026-12-26, owner approvals of OD-019):** passport expiry (8) is decided by D-221; items 12 and 16, proposed in TD-018, are decided by D-222 and D-223. Sanctions and country screening requirements remain open.

#### D-220 — Optional foreign-national identification code and inquiry

- **Decision:**
  1. Foreign nationality alone prevents neither registration nor participation under the approved eligibility rules.
  2. Foreign users have an optional foreign-national identification code field. When it is provided, automatic verification through the Finnotech foreign-national inquiry is supported.
  3. Without the code, the approved manual passport and document verification path applies. Unavailability of the service does not block that path.
  4. Verification results and reviewer decisions are recorded in the Admin Panel. Identity verification and final approval requirements are unchanged; an inquiry result alone approves nothing.
  5. Automated international sanctions and restriction-screening services are deferred until after the MVP. Legal screening requirements are a separate, open matter.
- **Clarifications:** an inquiry result neither approves nor rejects by itself (D-140 amendment); the code is supporting evidence under D-172 and neither creates nor joins a trading party.

#### D-221 — Passport expiration policy

- **Decision:**
  1. Passport expiry dates are recorded in foreign users' identity records.
  2. Advance expiry notifications are sent through the existing notification system; schedules are configurable in the Admin Panel.
  3. No new commercial activity after expiry. Existing contracts, obligations, account access and history are preserved.
  4. A user submits renewed passport details and images; restrictions lift only after successful verification and authorized approval.
  5. Previous and renewed passport records are kept; the canonical identity ID does not change.
- **Open:** the notification schedule, channels and languages (no default is approved); the day boundary of expiry and whether it applies to the representative of a foreign company; what applies to activity already running (valid offers, automatic bidding, published opportunities, reserve places, allocations awaiting confirmation or signature), which must not be inferred (state-machines.md §12.3).
- **Amendment (2026-12-26, OD-038):** effects on activity already running, the day boundary of expiry and foreign company representatives are decided by D-229; reminders by D-230.

#### D-223 — Canonical identity and account reactivation

- **Decision:**
  1. One immutable canonical identity per natural or legal person; repeated registration creates no duplicate.
  2. A change of mobile number or passport, or a document renewal, does not change the canonical identity ID.
  3. An existing account is recovered through secure identity matching and re-verification, after review of why it was closed or deactivated.
  4. Restrictions, debts, obligations and suspensions remain; registering again does not bypass them. Reactivation needs successful verification and clearance of applicable restrictions.
  5. Commercial, financial, contractual and identity history is preserved; recovery and reactivation are audited.
  6. Iranian and foreign users are treated alike through the shared identity architecture.
- **Clarification (not part of the owner's text; existing account-existence rule, `design-system.md`):** a repeated registration does not reveal to the applicant that an account exists.

#### D-230 — Identity and opportunity notification policy

- **Decision:**
  1. Default passport expiry reminders: 180, 90, 30 and 7 days before expiry and on the expiry date.
  2. In-app, email and SMS, subject to approved channel activation; no live external delivery before authorized service activation.
  3. Persian or English by the user's selected language, not nationality.
  4. The Super Admin configures schedules, channels and bilingual templates in the Admin Panel without code changes or deployment.
  5. Duplicates are prevented; reminders for a previous passport stop after verified renewal; sending, delivery status and failures are recorded.
  6. The central notification infrastructure also serves identity status changes, remainder non-publication and maintenance cancellations.

#### D-231 — Optional delivery start date with conditional validation

- **Decision:**
  1. The delivery start date remains optional; its absence alone does not block publication.
  2. When given, all applicable delivery schedule validations apply, including that the competition finishes before delivery starts; a conflicting schedule is rejected at submission and at publication.
  3. The same conditional validation applies to automatic remainder opportunities; the other OD-033 rules (D-224 to D-226) are preserved.
- **Technical determination:** the boundary of TD-022 applies; already published opportunities are not altered.

#### D-234 — Unique catalog products

- **Decision:**
  1. Duplicate catalog products with identical defining specifications are prevented; the same name with a different grade or technical specification is allowed.
  2. A clear duplicate validation error is shown; uniqueness and idempotency are enforced in the backend against repeated clicks, retries and concurrent requests.
  3. The exact technical uniqueness criteria are delegated to MasterAgent.
  4. Existing duplicate records are not deleted without investigation and authorization.
  5. Different organizers may create independent opportunities with the same catalog product.
- **Technical determination TD-024 (MasterAgent, as delegated):** a product is identified by category, grade, standard reference and name (a match in either language), compared after normalizing Unicode form, Arabic and Persian letter variants, digits, spaces and case. Inactive products count. The rule applies to creation and change.
