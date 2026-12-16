# Hamsu Main-Plane Identity / Authentication OpenAPI — DRAFT

- **Status:** **DRAFT / TBD** (Decision **D-125**; filename authorized under D-118)
- **Authority:** **Not** an approved API contract. The draft and any operation list below must **not** be treated as ratified paths, schemas, or error definitions. Incomplete field ratification is **non-blocking** for infrastructure preparation and coding setup (Decision **D-127**); ratify schemas during implementation without inventing unapproved contracts.
- **Boundary:** This document is scaffolding for the **Hamsu product** identity/authentication HTTP surface expected under `architecture.md` (`/api/v1`, OpenAPI 3). It is **not** Finnotech provider documentation and must not copy Finnotech paths as Hamsu public routes.
- **Admin Panel:** Out of scope (separate IdP / domain / DB — D-054 / D-055).
- **D-118–D-126:** Unchanged in substance. Documentation gate cleared by **D-127**.

## 1. Conventions (from architecture; not invented here)

- API namespace: `/api/v1`
- Money fields elsewhere use decimal strings; auth payloads should avoid inventing monetary fields.
- JWT verification at Kong; services still enforce RBAC/data rules.
- Passwords, OTPs, TOTP secrets, and reset tokens must not appear in logs, audit payloads, URLs, or general caches (`user-registration-authentication.md`).

## 2. Operation outline (journey-derived; **not approved**; schemas TBD)

Each row is a **non-normative** planning aid traced from `user-registration-authentication.md` and `user-journeys.md` RA1–RA12. It is **not** an approved operation catalog. Request/response field catalogs and HTTP error contracts are **TBD**—do not invent schemas or error definitions.

| Draft operation id (non-normative) | Intended purpose | Governing product rules | Request/response |
|---|---|---|---|
| `registration.start` | Start registration after category + initial fields + terms | §2–§4; uniqueness §3; D-123 MVP legal-entity minimum | **TBD** |
| `registration.verifyEmailOtp` | Verify registration email OTP | §4.1, §5.2 purpose binding | **TBD** |
| `registration.setPassword` | Create password; establish initial session in same continuous flow | §4.1–§4.2 | **TBD** |
| `auth.loginStart` | Validate email/password; start method challenge | §5.1 | **TBD** |
| `auth.loginComplete` | Complete active-method code; create session | §5.1–§5.2 | **TBD** |
| `auth.resendChallenge` | Resend code for same challenge (throttle rules) | §5.2 | **TBD** |
| `auth.logout` / `auth.revokeSession` | Server-side session invalidation | §14 | **TBD** |
| `auth.methodChange` | Settings method change after reauth | §6.2 | **TBD** |
| `auth.totpEnroll` | TOTP enroll/confirm | §6.3 | **TBD** |
| `auth.methodReset` | Method reset via email link + verified-mobile SMS | §6.4; SMS provider OPEN (D-121) | **TBD** |
| `recovery.usernameSms` | Recover sign-in email to verified mobile only | §7.1; D-121 | **TBD** |
| `recovery.passwordResetRequest` | Issue single-use email reset link (15 min) | §7.2; SMTP D-122 | **TBD** |
| `recovery.passwordResetComplete` | Set new password; revoke sessions; no auto sign-in | §7.2 | **TBD** |
| `support.emailReplace` | Authorized email replacement on same account | §7.3; RBAC keys OPEN (D-124) | **TBD** |
| `support.deactivateIncompleteRegistration` | §10 deactivation when all gates hold | §10; D-124 | **TBD** |
| `kyc.iranian.start` / check steps | Ownership match, SMS access, Visual KYC orchestration | §8; D-118; D-119; D-120 | **TBD** |
| `kyc.visual.submit` | Accept client-captured video for backend Finnotech submit | §8.3; ≤5 MB | **TBD** (Hamsu); Finnotech call is provider-side |

Illustrative error *classes* from product rules (exact codes/HTTP mapping **TBD**—not an approved error contract): validation failure; duplicate identifier; challenge expired/closed/wrong purpose; rate limited; provider outage/indeterminate; authorization denied; service unavailable.

## 3. Outstanding items before this file may leave DRAFT (Decision D-125)

Record clearly; do not invent closures:

1. Field-level **request/response** schemas aligned to `data-models.md` §2 without inventing columns.
2. **Error** code/catalog and HTTP mapping; idempotency keys where required (D-062).
3. Exact support Permission Catalog keys (`rbac.md` §15 / D-124) where referenced by support operations.
4. Outbound SMS provider mapping if SMS operations are in scope (D-121 still OPEN; resolve dynamically during implementation per D-127—non-blocking for setup).
5. Keycloak OIDC/session **lifetimes** are decided by D-126; OpenAPI still must not invent token payload schemas beyond ratified fields.
6. Owner approval that a **ratified** OpenAPI artifact supersedes this DRAFT (documentation gate already cleared by D-127; ratification remains a contract-quality step, not a gate re-block).

## 4. Explicit non-goals

- Do not publish Finnotech `/kyc/v2/...`, `/facility/v2/...`, or `/kyb/v2/...` paths as Hamsu public API.
- Do not invent SMTP host values, SMS provider schemas, numeric Visual KYC thresholds, or RBAC key strings here.
- Do not treat this draft, its operation ids, or illustrative error classes as approved product API surface.

## 5. Implementation mapping note (non-ratifying)

**Status:** Informative only. Does **not** change DRAFT/TBD status (D-125). Does **not** approve schemas or error catalogs.

NestJS `identity-service` exposes Swagger UI / OpenAPI 3 at `/docs` per `architecture.md` §10 / §10.1. The following maps draft operation ids to **currently implemented** HTTP paths for navigation only:

| Draft operation id | Implemented path (MVP) | Notes |
|---|---|---|
| `registration.start` | `POST /api/v1/auth/register/start` | Canonical; legacy `/api/v1/registration/start` still aliased |
| `registration.verifyEmailOtp` | `POST /api/v1/auth/register/verify-email-otp` | Purpose `registration_email_otp` |
| `registration.setPassword` | `POST /api/v1/auth/register/set-password` | Provisions Keycloak user; returns tokens when IdP configured (D-126) |
| `auth.loginStart` | `POST /api/v1/auth/login/start` | |
| `auth.loginComplete` | `POST /api/v1/auth/login/complete` | Issues Keycloak tokens after purpose-bound `sign_in` OTP |
| `auth.resendChallenge` | `POST /api/v1/auth/challenge/resend` | |
| `recovery.passwordResetRequest` | `POST /api/v1/auth/recovery/password` | Enumeration-safe accept |
| `recovery.usernameSms` | `POST /api/v1/auth/recovery/username` | SMS delivery OPEN (D-121) |
| (session context) | `GET /api/v1/auth/session/me` | Requires `X-Session-Id`; returns limited-dashboard + verification handoff status |
| (ownership-match start) | `POST /api/v1/auth/verification/mobile-ownership/start` | Mock by default in development; live enablement remains OPEN |
| (sms access) | `POST /api/v1/auth/verification/sms-access/start\|complete` | D-121 OPEN; mock/fixture delivery when enabled |
| (visual KYC submit) | `POST /api/v1/auth/verification/visual-kyc/submit` | D-118 client capture; D-119 human review; D-120 temporary unavailability |
| (non-Iranian passport) | `POST /api/v1/auth/verification/non-iranian/passport` | Support review; no blanket video/Iranian-mobile requirement |
| (company KYB evidence) | `POST /api/v1/auth/verification/legal-entity/company-kyb/start` | companyInfo evidence only — not authority |
| (eligibility gate) | `GET /api/v1/auth/verification/eligibility` | Server-side participation gate |
| `support.deactivateIncompleteRegistration` | `POST /api/v1/identity/support/registration/deactivate-incomplete` | Always unavailable (`DEACTIVATION_UNAVAILABLE`) until §10 eligibility + D-124 enforceable |

**Duplicate identifiers (§3):** `registration.start` returns HTTP 409 `DUPLICATE_IDENTIFIER` with `recovery.passwordRecoveryPath` / `recovery.usernameRecoveryPath` (PWA routes). No merge/transfer.

**Passport:** Not collected on initial registration start for non-Iranian individuals (§2.3); passport uniqueness applies at verification-case collection.

**§10 / Admin auth:** Deactivation does not run. Admin bearer APIs fail closed without issuer/JWKS and without cryptographic verify. Do not treat Admin operator scenarios as approved.

Unlisted draft operations remain unimplemented. Live `/docs` annotations describe implemented fields for engineering; ratification still requires closing §3 outstanding items.
