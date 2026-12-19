# Admin KYC/KYB permission matrix

- **Status:** Implementation evidence for Admin Panel KYC/KYB operations workstream
- **Governing refs:** `admin-panel.md` §3, `kyc-eligibility.md`, `rbac.md` (D-076, D-124), `admin-menu.md` §3.2
- **Not authority:** Does not settle OPEN D-124 catalog keys or invent SLA timers/escalation recipients

## Matrix

| Surface / action | Route / API | Required authority | Notes |
|---|---|---|---|
| KYC/KYB queues (list) | `GET /identity/kyc/queues` → `GET /api/support/verification/queues` | Active Admin session | Queue visibility ≠ decide. D-124 queue scopes remain OPEN. |
| Case detail (no evidence) | `GET /identity/kyc/cases/:id` → `GET /api/support/verification/cases/:id` | Active Admin session | Decision history included; document metadata withheld without `kyc:decide`. |
| Restricted evidence metadata | `GET …/cases/:id/evidence` | **`kyc:decide`** (Admin BFF + identity) | Metadata only; no document bytes / biometrics in responses or audit payloads. |
| Request missing information | `POST …/cases/:id/request-missing-info` | Active Admin session | Non-final; sets `correction_required`; reason required; audited. |
| Final approve / reject | `POST /api/support/verification/decide` → identity `POST /internal/identity/kyc/final-decision` | **`kyc:decide`** on the Admin backend (D-076 / D-141) | Day-one default: singleton Super Admin. Grantable. Operator token is not the caller credential. |
| Foreign identity queue | `/identity/foreign/identity` | Active Admin session | Separate from foreign mobile. Finalize still `kyc:decide`. |
| Foreign mobile queue | `/identity/foreign/mobile` | Active Admin session | Independent decision from identity. |
| Representative-change queue | `/identity/representatives` | Active Admin session | Finalize via case decide + `kyc:decide`. |
| Finnotech credential and service settings | `/system/external-services/finnotech` | `finnotech:manage` | D-139 / D-140. Write-only client secret. Not a KYC decide grant. Historical `/identity/config/providers` is not a second operational destination. |
| Document checklist settings | `/identity/config/documents` | Singleton Super Admin | Versioned per natural / legal / foreign. |
| SLA settings (view) | `/identity/sla` | Active Admin session | Overdue list only when duration published. |
| SLA settings (publish) | `PUT /api/identity/sla` | Singleton Super Admin | No invented pause rules or escalation recipients. |
| Grant/revoke `kyc:decide` | `/security/permissions` | Singleton Super Admin | Grant itself audited (D-076). |

## Enforcement layers

1. **Admin BFF** (`/api/support/*`): session must be `active`; decide + evidence paths require Admin-DB `kyc:decide`.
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
