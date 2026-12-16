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
| Final approve / reject | `POST /api/support/verification/decide` (and legacy non-Iranian decide) | **`kyc:decide`** | Day-one default: singleton Super Admin. Grantable (D-076). |
| Foreign identity queue | `/identity/foreign/identity` | Active Admin session | Separate from foreign mobile. Finalize still `kyc:decide`. |
| Foreign mobile queue | `/identity/foreign/mobile` | Active Admin session | Independent decision from identity. |
| Representative-change queue | `/identity/representatives` | Active Admin session | Finalize via case decide + `kyc:decide`. |
| Provider enablement settings | `/identity/config/providers` | Singleton Super Admin | Versioned; no KYC bypass switch; Finnotech capabilities explicit. |
| Document checklist settings | `/identity/config/documents` | Singleton Super Admin | Versioned per natural / legal / foreign. |
| SLA settings (view) | `/identity/sla` | Active Admin session | Overdue list only when duration published. |
| SLA settings (publish) | `PUT /api/identity/sla` | Singleton Super Admin | No invented pause rules or escalation recipients. |
| Grant/revoke `kyc:decide` | `/security/permissions` | Singleton Super Admin | Grant itself audited (D-076). |

## Enforcement layers

1. **Admin BFF** (`/api/support/*`): session must be `active`; decide + evidence paths require Admin-DB `kyc:decide`.
2. **Identity support APIs**: Admin IdP JWT verified; `assertCanDecideKyc` uses only permissions derived from that token. Day-one Super Admin receives `kyc:decide` from the Admin IdP `super_admin` role. A mutable permission header is not accepted. Admin-DB `kyc:decide` grants are enforced on the Admin BFF. Identity does not read the Admin DB (D-058). Grant-only decide stays **BLOCKED** until the proposal below is approved. Do not elevate a reviewer to Super Admin.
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
| Delegated `kyc:decide` at identity | **BLOCKED** — proposal below is not an approved decision |

## Proposal — delegated `kyc:decide` (not approved)

No D-058/D-060 mechanism in this repository projects `admin_permission_grant` onto a credential identity can verify. The removed permission header is not that mechanism. Implementation stays blocked until this design is approved.

- **Grant source.** `admin_permission_grant` in the Admin DB remains the catalog record (D-076). The Admin Panel, which already writes that table and already talks to the Admin IdP, projects the grant onto the operator as Admin IdP realm role `kyc_decide`. Identity never reads the Admin DB.
- **How identity verifies.** On each decide, identity calls the Admin IdP token-introspection endpoint with the bearer token it already validates. Introspection must be active and include `kyc_decide` or `super_admin`. A signed JWT claim alone is not enough, because removing a role does not invalidate an already issued access token.
- **Revocation.** The Admin Panel deletes the grant, removes `kyc_decide` from that IdP user, and ends that user's Admin IdP sessions. The next decide fails as soon as introspection reports the role gone or the session inactive. That is the revocation latency: the next request, not the access-token lifetime, and not a header the caller can change.
