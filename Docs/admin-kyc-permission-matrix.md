# Admin KYC/KYB permission matrix

- **Status:** Implementation evidence for Admin Panel KYC/KYB operations workstream
- **Governing refs:** `admin-panel.md` §3, `kyc-eligibility.md`, `rbac.md` (D-076, D-124), `admin-menu.md` §3.2
- **Not authority:** Does not settle OPEN D-124 catalog keys or invent SLA timers/escalation recipients

## Matrix

| Surface / action | Route / API | Required authority | Notes |
|---|---|---|---|
| KYC queues (list) | `GET /identity/kyc/queues` → `GET /api/identity/kyc/queues` | **`kyc:queue:view`** (D-144 amendment) | Shown in navigation to holders only. Iranian individual KYC and corporate cases. Exact case-ID search, status filter (approved cases only when that status is chosen), pagination through the D-142 read-only identity connection. |
| Case detail | `GET /identity/kyc/cases/:id` → `GET /api/identity/kyc/cases/:id` | `kyc:queue:view`, `kyc:preliminary:review`, **or** `kyc:decide` | No sidebar item. Checks, typed Visual KYC scores and KYB facts (no threshold), decision history. No document bytes or biometrics. |
| Request missing information | `POST /api/identity/kyc/cases/:id/request-missing-information` → identity `POST /internal/identity/kyc/request-missing-information` | **`kyc:preliminary:review`** (D-144 amendment) | `under_review` → `correction_required`, reason shown to the applicant. Same D-141 command client; identity records the key as basis. Not a final decision. |
| Final approve / reject | `POST /api/identity/kyc/cases/:id/decision` → identity `POST /internal/identity/kyc/final-decision` | **`kyc:decide`** on the Admin backend (D-076 / D-141) | From `under_review`. Each corporate case (`company_kyb`, `ceo_kyc`, `authority`) is decided on its own; the last of the three approvals activates the representative when the conditions of D-290 hold. An approval of a corporate case needs two different operators: the first is recorded and changes nothing, the second decides. While the approval mode is one, which is the default, the Super Admin approves alone (D-352). One operator is enough to reject. Day-one holder of all three keys: singleton Super Admin. Operator token is not the caller credential. |
| Check activation again | `POST /api/identity/kyc/cases/:id/activate-representative` → identity `POST /internal/identity/kyc/activate-representative` | **`kyc:decide`** on the Admin backend (D-290) | Approved `authority` case without an activation. Same conditions as the last approval, and accepts identity evidence that came after the CEO approval; changes no approval. Needs as many operators as an approval. Reason required, audited. |
| List, verify and end test accounts | `GET` and `POST /api/identity/test-accounts`, `POST …/{id}/verify`, `…/{id}/end` → identity `/internal/identity/test-accounts` | **Super Admin only**, no key (D-362) | `userAccountId`, `days`, `reason`; for the steps `reason`. Test/Stage only. Asks no provider and decides no case. |
| Open and end the time for one real identity check | `GET` and `POST /api/identity/identity-tests`, `POST …/{id}/end` → identity `/internal/identity/identity-tests` | **Super Admin only**, no key (`kyc-eligibility.md` §14.3) | `userAccountId`, `hours`, `costApproval`, `reason`; for the end `reason`. Test/Stage only. Asks no provider by itself and decides no case. |
| Set one or two approvers | `GET` and `POST /api/identity/kyc/approval-mode` → identity `/internal/identity/approval-modes` | **Super Admin only**, no key; checked on the session, stated to identity-service and checked there against the operator token (D-352) | `process` (`company_approval`, `legal_text`, `evidence_policy`), `approvers` (1 or 2), `reason`. Every change stays in the history and in the Admin audit. Decides no case. |
| Deactivate a representative | `POST /api/identity/kyc/cases/:id/deactivate-representative` → identity `POST /internal/identity/kyc/deactivate-representative` | **`kyc:decide`** on the Admin backend (TD-012) | Active representative of an `authority` case who lost the authority. At once, without a successor; changes no approval. Reason required, audited. |
| Ask for another video | `POST /api/identity/kyc/cases/:id/request-new-video` → identity `POST /internal/identity/kyc/request-new-video` | **`kyc:decide`** on the Admin backend (D-290) | Approved `ceo_kyc` case before the representative is decided. The approval stays, the applicant sees the reason. Audited. |
| Repeat the identification inquiry | `POST /api/identity/kyc/cases/:id/repeat-identity-inquiry` → identity `POST /internal/identity/kyc/repeat-identity-inquiry` | **`kyc:decide`** on the Admin backend (D-344) | `iranian_individual_kyc` or `ceo_kyc` case whose inquiry is due, unclear or a mismatch. Decides nothing. Reason required, audited. |
| Read and answer privacy requests | `GET /api/privacy-requests[/:id]`, `POST /api/privacy-requests/:id/take`, `/answer`, `/decline` → identity `/internal/identity/privacy-requests…` | **Super Admin only**; no permission key exists (D-124, D-350) | An answer states how the person's authority was checked. Audited without what was written. Carries out nothing. |
| Decide a correction of the account category | `GET /api/category-corrections[/:id]`, `POST /api/category-corrections/:id/take`, `/approve`, `/decline` → identity `/internal/identity/category-corrections…` | **Super Admin only** (D-348 item 2) | An approval states which evidence was checked, changes the category, closes the earlier cases and starts the verification again. Lifts no restriction and moves no obligation. Audited without what was written. |
| Prepare, approve or end the evidence policy for foreign parties | `GET /api/identity/evidence-policies[/:version]`, `POST /api/identity/evidence-policies/prepare`, `/approve`, `/retire` → identity `/internal/identity/evidence-policies…` | **`kyc:evidence_policy:prepare`**, **`kyc:evidence_policy:approve`** (D-318, D-356) | Granted to nobody. The Super Admin may approve their own version while the approval mode is one. Opens no queue and approves nobody. Page: `/identity/evidence-policies`. |
| Foreign identity queue | `/identity/foreign/identity` | **Proposed** — keys and procedure OPEN (D-124, D-144) | Not exposed. Identity refuses reviewer actions for `non_iranian_identity`. |
| Foreign mobile queue | `/identity/foreign/mobile` | **Proposed** — keys and procedure OPEN (D-124, D-144) | Not exposed. Independent of identity. |
| Representative-change queue | `/identity/representatives` | Deferred to TASK 10 (D-144) | Not exposed. |
| Finnotech credential and service settings | `/system/external-services/finnotech` | `finnotech:manage` | D-139 / D-140. Write-only client secret. Not a KYC decide grant. Historical `/identity/config/providers` is not a second operational destination. |
| Document checklist settings | `/identity/config/documents` | Singleton Super Admin | Versioned per natural / legal / foreign. |
| SLA settings (view) | `/identity/sla` | Active Admin session | Overdue list only when duration published. |
| SLA settings (publish) | `PUT /api/identity/sla` | Singleton Super Admin | No invented pause rules or escalation recipients. |
| Grant/revoke `kyc:queue:view`, `kyc:preliminary:review` | `/security/permissions` | Singleton Super Admin | Grantable catalog keys (D-144 amendment). Grant audited. |
| Grant/revoke `kyc:decide` | `/security/permissions` | Singleton Super Admin | Grant itself audited (D-076). |

## Enforcement layers

1. **Admin BFF** (`/api/identity/kyc/*`): session must be `active`, Main tokens are rejected, mutations need same-origin evidence, and each request re-resolves the D-144 capability. The generic `/api/support/*` proxy forwards only ticket list and ticket creation.
2. **Final KYC decide (D-141):** The Admin backend checks current `kyc:decide` and dispatches with the Admin IdP client `hamsu-admin-kyc-command`. Identity authenticates that client and does not resolve Admin RBAC. The identity-to-Admin permission lookup is superseded and must not be built. Public `/verification/decide` routes do not apply a decision. A mutable permission header is not accepted. Do not elevate a reviewer to Super Admin.
3. **Audit**: `verification_decision_audit` (identity) + `admin_panel_audit` (Admin) record outcomes/reasons only — never document/biometric payloads.

## Unresolved / unavailable (do not invent)

| Item | Status |
|---|---|
| D-124 Permission Catalog keys for foreign identity/mobile queue, email-replace, incomplete deactivation | **OPEN** — queue gated by Admin session until keys exist; deactivation remains unavailable |
| Numeric Visual KYC thresholds (D-119 supersede) | **OPEN** — human review path only |
| Finnotech contractual enablement / live credentials | **OPEN** — mock/dev enablement scopes only; panel does not claim all catalog ops enabled |
| SLA default duration, clock-start, pause, escalation recipients | **OPEN** — config may store duration; overdue/escalation UI stays empty until approved |
| Exact jurisdiction document-type enumerations | **OPEN** — checklist is versioned config, not invented legal lists |
| Incomplete-registration deactivation | **Unavailable** until §10 eligibility integrations + D-124 key |
| Account email replacement support UI | **Not in this workstream** (key OPEN) |
| Shared or production Admin IdP client + Vault secret | **Pending environment provisioning** — design is D-141; do not copy the isolated lab token |

## Superseded — identity-to-Admin `kyc:decide` lookup

Decision **D-141** retires this proposal. Do not build a lookup in which `identity-service` asks Admin whether an operator holds `kyc:decide`, and do not project that grant onto an IdP role or a request header.

The Admin backend is the only `kyc:decide` checker. It calls identity with client `hamsu-admin-kyc-command`. Identity verifies signature, issuer, audience `hamsu-identity-kyc-command`, expiry, and `azp`. An operator token is not that caller.
