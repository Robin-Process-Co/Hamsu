# Hamsu Main-Plane Identity / Authentication OpenAPI — DRAFT

- **Status:** **DRAFT / TBD** (Decision **D-125**; filename authorized under D-118). D-136 adds draft browser operations below and does not ratify this file.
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
| `auth.methodReset` | Method reset via email link + verified-mobile SMS | §6.4; D-139 selected Finnotext delivery; live send not enabled | **TBD** |
| `recovery.usernameSms` | Recover sign-in email to verified mobile only | §7.1; D-139 selected Finnotext delivery; live send not enabled | **TBD** |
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
4. Outbound SMS provider mapping if SMS operations are in scope. Historical D-121 left mapping open. D-139 selected Finnotech Finnotext delivery. Live send remains gated on credentials, contracted scope, configuration, and enablement. Resolve remaining enablement during implementation per D-127.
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
| `registration.start` | `POST /api/v1/auth/register/start` | Canonical; legacy `/api/v1/registration/start` still aliased. On Test/Stage 403 `REGISTRATION_TEST_ONLY` for an address that is no test mailbox (D-362) |
| `registration.verifyEmailOtp` | `POST /api/v1/auth/register/verify-email-otp` | Purpose `registration_email_otp` |
| `registration.setPassword` | `POST /api/v1/auth/register/set-password` | Provisions Keycloak user; returns tokens when IdP configured (D-126) |
| `auth.loginStart` | `POST /api/v1/auth/login/start` | |
| `auth.loginComplete` | `POST /api/v1/auth/login/complete` | Issues Keycloak tokens after purpose-bound `sign_in` OTP |
| `auth.resendChallenge` | `POST /api/v1/auth/challenge/resend` | |
| `recovery.passwordResetRequest` | `POST /api/v1/auth/recovery/password` | Enumeration-safe accept |
| `recovery.usernameSms` | `POST /api/v1/auth/recovery/username` | D-139 selected Finnotext delivery; live SMS send not enabled |
| (session context) | `GET /api/v1/auth/session/me` | Requires `X-Session-Id`; returns limited-dashboard + verification handoff status. `syntheticTest`: null, or for a test account `{ current, endsAt, testVerifiedAt }`, shown beside the real status and kept after the end (D-362) |
| (ownership-match start) | `POST /api/v1/auth/verification/mobile-ownership/start` | Cookie session + CSRF + allowed Origin. Shahkar (D-140 §1). Fail-closed when the service is not enabled; does not invent match success. Before a new match 409 `CONSENT_REQUIRED` or 503 `CONSENT_NOT_AVAILABLE` (`identity_video`). 409 `SUBMISSION_IN_PROGRESS`, 429 `TOO_MANY_ATTEMPTS` |
| (SMS possession) | `POST /api/v1/auth/verification/mobile-possession/start`, `…/complete` | Finnotext delivery of a Hamsu OTP (D-139). Requires a matched ownership check. Code is never re-sent by email |
| (Visual KYC) | `POST /api/v1/auth/verification/iranian/visual-kyc` | multipart `video` (≤ 5 MB, ≤ 60 seconds; MP4 with H.264, or WebM with VP8 or VP9), `birthDate`, `serialNumber`. 400 `VIDEO_INVALID`, `VIDEO_TOO_LARGE`, `VIDEO_CODEC_NOT_ALLOWED`, `VIDEO_LENGTH_NOT_ALLOWED`. HTTPS edge only. Result routes the case to human review (D-119); provider failure is temporary unavailability (D-120): 503 `VISUAL_KYC_TEMPORARILY_UNAVAILABLE`, or `VISUAL_KYC_CLOSED_HOURS` between about 23:00 and 07:00. 422 `VISUAL_KYC_NOT_COMPARED`: the provider refused the details. 409 `SUBMISSION_IN_PROGRESS`, 429 `TOO_MANY_ATTEMPTS` |
| (non-Iranian passport) | `POST /api/v1/auth/verification/non-iranian/passport` | JSON `countryOfIssuance` (not `IR`), `passportNumber`, `legalName`, `nationalities` (1 to 5; with `IR` among them 400 `IRANIAN_PATH_REQUIRED`: an Iranian citizen uses the Iranian path), `birthDate`, `expiresOn` (Gregorian `YYYY-MM-DD`). Country + number are unique among current passports. An expired passport is refused with 400 `PASSPORT_EXPIRED`; the last day counts, Tehran time. The image follows on its own route. Opens support review cases |
| (passport image) | `POST /api/v1/auth/verification/non-iranian/passport/image` | multipart `image`: PDF, JPG or PNG, at most 10,485,760 bytes (technical determination of MasterAgent, 2026-12-29; the owner can change it). HTTPS edge only, after the passport details. Kept privately, in quarantine until scanned; no route returns it. One per passport, a second one only after an infected one. 409 `PASSPORT_REQUIRED`, `CASE_UNDER_REVIEW`; 422 `DOCUMENT_TYPE_NOT_ALLOWED`, `DOCUMENT_TOO_LARGE`, `DOCUMENT_UNREADABLE`, `DOCUMENT_IMAGE_TOO_LARGE`, `DOCUMENT_TOO_MANY_PAGES`, `DOCUMENT_PROTECTED`, `DOCUMENT_ACTIVE_CONTENT` (`architecture.md` §8.2); 503 `DOCUMENT_STORAGE_UNAVAILABLE`, always while no virus scanner is configured; 503 `UPLOAD_BUSY`: one file per account and four in all at once. The session is checked before the file is read |
| (company verification) | `POST /api/v1/auth/verification/company/submit` | JSON `companyNationalId` (11 digits), `ceoNationalCode` (10 digits). Legal-entity operators only. Runs Finnotech company info, board members, member match, and authorized signatories as separate checks on `company_kyb`, `ceo_kyc`, `authority`; returns each case status and `temporarilyUnavailable` (D-140 / D-144 amendments). 409 `CONSENT_REQUIRED` or 503 `CONSENT_NOT_AVAILABLE` (`company_documents`), 409 `SUBMISSION_IN_PROGRESS`, 429 `TOO_MANY_ATTEMPTS` |
| (foreign company) | `POST /api/v1/auth/verification/company/foreign/submit` | JSON `registeredName`, `registrationNumber`, `registrationAuthority` (free text as printed), `ceoPassport` (the fields of the non-Iranian passport). All are needed the first time; later, what is left out stays as submitted. For a company registered outside Iran; no Iranian identifier and no provider call. Opens `company_kyb`, `ceo_kyc` and `authority` for a person's review, which is not open yet. 409 `COMPANY_PATH_MISMATCH`, `CEO_STEP_NOT_AVAILABLE` (the step for a CEO with Iranian nationality is not built yet), `IDENTIFIERS_LOCKED` |
| (foreign company files) | `POST /api/v1/auth/verification/company/foreign/files/{file}` | multipart `file`; `{file}` is `registration`, `ceo-passport` or `signing-authority`. Limits, scan and refusals as for the passport image. One of each per submission, a second one only after an infected one. 409 `COMPANY_DETAILS_REQUIRED` |
| (legal text) | `GET /api/v1/auth/legal-text?kind=privacy\|terms` | Public. `{ kind, version, testRegistrationOnly }`; `testRegistrationOnly` is true on Test/Stage, where only test mailboxes register (D-362). `version` is null while nothing is published, else `{ version, validFrom, sections: { fa, en } }`, each section `{ title, paragraphs }`. With `&version=N` that version, also a replaced one; 404 `LEGAL_TEXT_NOT_FOUND`. While the terms or the privacy policy is not published, `register/start` and `register/set-password` answer 503 `LEGAL_TEXT_NOT_PUBLISHED`; afterwards `register/start` needs `termsVersion`, `privacyVersion` and `legalLanguage` as shown, else 409 `LEGAL_TEXT_CHANGED` |
| (test texts for registration) | `POST /api/v1/auth/register/texts` | Public, Test/Stage only (D-362). JSON `email`. `{ test: true, terms, privacy }`, each `{ version, validFrom, sections }`. 403 `REGISTRATION_TEST_ONLY` for an address that is no test mailbox, 503 `LEGAL_TEXT_NOT_PUBLISHED` while the two are not both in force, 404 `LEGAL_TEXT_NOT_FOUND` elsewhere. `register/start` there takes the versions of these texts with `testTexts: true`, else 409 `LEGAL_TEXT_CHANGED` |
| (versions of a legal text) | `GET /api/v1/auth/legal-text/versions?kind=privacy\|terms` | Public. `{ kind, versions: [{ version, validFrom }] }`, newest first; no version before its first day |
| (own acceptances) | `GET /api/v1/auth/legal-acceptance` | Cookie session. `{ due: [{ kind, version, test }], accepted: [{ id, kind, version, language, test, acceptedAt }] }`; `test`: a test text of Test/Stage (D-362). The words of one that is due or was accepted: `GET …/text?kind=&version=&test=true`, else 404 `LEGAL_TEXT_NOT_FOUND` |
| (accept a legal text) | `POST /api/v1/auth/legal-acceptance` | Cookie session + CSRF + allowed Origin. JSON `kind`, `version`, `language`, `accepted: true`, and `test: true` for a test text. `{ kind, version, test, acceptedAt }`; a repetition answers with the first time. 409 `LEGAL_TEXT_CHANGED` |
| (own privacy requests) | `GET /api/v1/auth/privacy-requests` | Cookie session. `{ requests: [{ id, reference, type, status, createdAt, description, answer, answeredAt }] }`, newest first |
| (send a privacy request) | `POST /api/v1/auth/privacy-requests` | Cookie session + CSRF + allowed Origin. `type` (`access`, `copy`, `correction`, `account_closure`, `deletion`), `description` (required for a correction, up to 2000 characters). 201 `{ id, reference, type, status: "received", createdAt }`; 409 `PRIVACY_REQUEST_OPEN` while one of the type is open. No approval, disclosure or deletion (D-350) |
| (category: what is open) | `GET /api/v1/auth/category-correction` | Cookie session. `{ category, path: self \| request \| none, reason: null \| VERIFICATION_STARTED \| COMPANY_ACCOUNT \| ACCOUNT_NOT_ACTIVE, targets[], openRequest, lastAnswered }`; a request is `{ id, reference, status, currentCategory, targetCategory, createdAt, answer, answeredAt }` or null (D-348) |
| (category: code) | `POST /api/v1/auth/category-correction/code` | Cookie session + CSRF + allowed Origin. Code to the e-mail address of the account. `{ challengeId, expiresAt, resendAvailableAt }`; 409 `CATEGORY_REVIEW_REQUIRED`, `CATEGORY_CORRECTION_NOT_POSSIBLE`; 503 `EMAIL_DELIVERY_FAILED` |
| (category: correct) | `POST /api/v1/auth/category-correction` | Cookie session + CSRF + allowed Origin. `challengeId`, `code`, `targetCategory`; for `iranian_individual` `nationalId`, `mobile` and any missing name, for `non_iranian_individual` `nationality`. `{ category }`; 409 `CATEGORY_REVIEW_REQUIRED`, `CATEGORY_CHANGED`: nothing changed, the code stays valid; 409 `DUPLICATE_IDENTIFIER` with `field`: nothing changed, the code is used up |
| (category: request) | `POST /api/v1/auth/category-correction/request` | Cookie session + CSRF + allowed Origin. The same fields without the code, and `reason` and `evidence` (up to 2000 characters each). 201 with the request; 409 `CATEGORY_REQUEST_OPEN`, `CATEGORY_REQUEST_NOT_NEEDED`, `CATEGORY_CORRECTION_NOT_POSSIBLE`. Changes nothing itself |
| (identity consent) | `GET /api/v1/auth/verification/identity-consent?kind=identity_video\|passport\|company_documents` | Cookie session. `{ kind, version, acceptedAt }`; `version` is null while the step is closed, else `{ id, number, textFa, textEn, checkboxFa, checkboxEn, privacyPolicy: { version } }` |
| (own consents) | `GET /api/v1/auth/verification/identity-consent/accepted` | Cookie session. `{ accepted: [{ kind, number, language, acceptedAt, text, checkbox, privacyPolicy: { version } }] }`, word for word |
| (accept the consent) | `POST /api/v1/auth/verification/identity-consent` | Cookie session + CSRF + allowed Origin. JSON `kind`, `versionId`, `language` (`fa`, `en`), `accepted: true`. `{ kind, acceptedAt }`; a repetition answers with the first time. 409 `CONSENT_VERSION_CHANGED`. Without it the upload of the step answers 409 `CONSENT_REQUIRED`; while no text is published 503 `CONSENT_NOT_AVAILABLE` |
| (undertaking in force) | `GET /api/v1/auth/undertakings/platform-fee` | Cookie session. Text of the version in force and when this account's party accepted it (D-282) |
| (undertaking acceptance) | `POST /api/v1/auth/undertakings/platform-fee/acceptance/start`, `…/complete` | Cookie session + CSRF + allowed Origin. Code of its own to the verified mobile number (D-198). `403 SYNTHETIC_ACCOUNT_REQUIRED` for an account that is not a listed test account now, except in an environment named `development` or `production` (D-362). `SMS_NOT_AVAILABLE` until its message type is approved in notification-service, and always for a test account, whose number is invented (D-362) |
| (internal final decide) | `POST /internal/identity/kyc/final-decision` | Not on the gateway. D-141 client token and operator token (D-161); the operator is the token's subject. An approval of `company_kyb`, `ceo_kyc` or `authority` needs two operators: first `{ decided: false, outcome: "awaiting_second_approval" }`, then the decision; 409 `SECOND_APPROVER_REQUIRED` for the same operator. While the approval mode is one, the Super Admin decides alone (D-352) |
| (internal test accounts) | `GET` and `POST /internal/identity/test-accounts`; `POST …/{id}/verify`, `…/{id}/end` | Not on the gateway. Super Admin only, like the approval mode. `GET`: `open`, `maxDays`, `entries[]`. `POST`: `userAccountId`, `days` (1 to 30), `reason`; 409 `TEST_ACCOUNTS_CLOSED`, `TEST_ACCOUNT_LISTED`, `TEST_ACCOUNT_REFUSED` (its mailbox is not a test mailbox of this server, it was not registered with the test texts, or it has begun an identity verification). `verify` and `end`: `reason`; 404 `TEST_ACCOUNT_NOT_FOUND`, 409 `TEST_ACCOUNT_ENDED`, `TEST_ACCOUNT_VERIFIED`, `TEST_VERIFICATION_PERSONS_ONLY`, `ACCOUNT_NOT_ACTIVE` (D-299, D-362) |
| (internal approval mode) | `GET` and `POST /internal/identity/approval-modes` | Not on the gateway. D-141 client token and operator token (D-161). Super Admin only: the realm role in that token and `x-admin-super-admin: true` from the Admin backend, both. `GET`: `modes[]` with `process`, `approvers`, `isDefault`, `history[]`. `POST`: `process` (`company_approval`, `legal_text`), `approvers` (1 or 2), `reason`; 409 `APPROVAL_MODE_UNCHANGED` (D-352) |
| (internal privacy requests) | `GET /internal/identity/privacy-requests[/{id}]`, `POST /internal/identity/privacy-requests/{id}/take`, `/answer`, `/decline` | Not on the gateway. Super Admin only, as for the approval mode. List: `?state=closed`, `{ total, requests[] }`. `answer`: `answer`, `authorityCheck`; `decline`: `answer`. 409 `PRIVACY_REQUEST_CHANGED`, 404 `PRIVACY_REQUEST_NOT_FOUND` (D-350) |
| (internal category corrections) | `GET /internal/identity/category-corrections[/{id}]`, `POST /internal/identity/category-corrections/{id}/take`, `/approve`, `/decline` | Not on the gateway. Super Admin only, as for the approval mode. List: `?state=closed`, `{ total, requests[] }`. Single: also `reason`, `evidence`, `details` (national ID and mobile masked), `party` (`restrictions`, `feeDebt`) or null, `cases`, `changes`, `events`. `approve`: `answer`, `evidenceCheck`, and makes the change; `decline`: `answer`. 409 `CATEGORY_REQUEST_CHANGED`, `CATEGORY_CHANGED`, `DUPLICATE_IDENTIFIER`, `IRANIAN_PATH_REQUIRED`, 404 `CATEGORY_REQUEST_NOT_FOUND` (D-348) |
| (internal activation check) | `POST /internal/identity/kyc/activate-representative` | Not on the gateway. D-141 client token and operator token (D-161). `verificationCaseId` of an approved `authority` case, `reason`, `identityEvidenceAt` (the evidence the operator saw); basis `kyc:decide` (D-290). Needs as many operators as an approval. `AUTHORITY_NOT_APPROVED`, `REPRESENTATIVE_CONDITIONS_MISSING`: nothing changed |
| (internal representative deactivation) | `POST /internal/identity/kyc/deactivate-representative` | Not on the gateway. Same tokens and basis. `verificationCaseId` of the `authority` case, `reason` (TD-012). `REPRESENTATIVE_NOT_ACTIVE`: nothing changed |
| (internal request for another video) | `POST /internal/identity/kyc/request-new-video` | Not on the gateway. Same tokens and basis. `verificationCaseId` of an approved `ceo_kyc` case, `reason`. `NEW_VIDEO_NOT_POSSIBLE`: nothing changed |
| (internal repeated inquiry) | `POST /internal/identity/kyc/repeat-identity-inquiry` | Not on the gateway. Same tokens and basis. `verificationCaseId` of an `iranian_individual_kyc` or `ceo_kyc` case, `reason`. `{ result }`. 409 `IDENTITY_INQUIRY_NOT_POSSIBLE`, 503 `PROVIDER_NOT_ENABLED`. The final decision answers 409 `IDENTITY_NOT_CONFIRMED` while the inquiry has not matched (D-344) |
| (internal preliminary review) | `POST /internal/identity/kyc/request-missing-information` | Not on the gateway. D-141 client token and operator token (D-161). `verificationCaseId`, `reason`; basis `kyc:preliminary:review` (D-144 amendment) |
| (internal legal documents) | `/internal/identity/legal-documents`: `GET` (list), `versions`, `text`, `acceptance-report`, `drafts/:draftId`; `POST` `save`, `submit`, `return`, `publish`, `end-test-texts` | Not on the gateway. D-141 client token and operator token (D-161). Basis `legal_text:view`; `legal_text:manage` for `save` and `submit`; `legal_text:publish` for `return`, `publish` and `end-test-texts` (D-347, D-352). 409 `SECOND_PERSON_REQUIRED`, `DRAFT_CHANGED`, `DRAFT_NOT_OPEN`, `DRAFT_NOT_SUBMITTED`, `DRAFT_INCOMPLETE`, `VALID_FROM_PASSED`, `VALID_FROM_TOO_EARLY`, `FIRST_VERSION_ASKS_EVERYBODY`, `PRIVACY_NOT_PUBLISHED`; for the kinds `test_terms` and `test_privacy`, listed on Test/Stage only, `TEST_LABEL_MISSING` and `TEST_TEXTS_CLOSED`. `save` names the draft it changes (`draftId`, `baseRevision`). JSON bodies up to 1 MB on these routes only |
| (internal evidence policy) | `/internal/identity/evidence-policies`: `GET` (list), `:version`; `POST` `prepare`, `approve`, `retire` | Not on the gateway. D-141 client token and operator token (D-161). Basis `kyc:evidence_policy:prepare` or `kyc:evidence_policy:approve` for reads, the first for `prepare`, the second for `approve` and `retire` (D-318, D-356). A version is prepared complete, with `basedOn` the newest version seen, and never edited. 409 `EVIDENCE_POLICY_CHANGED`, `EVIDENCE_POLICY_NOT_OPEN`, `EVIDENCE_POLICY_NOT_IN_FORCE`, `SECOND_PERSON_REQUIRED`; 404 `EVIDENCE_POLICY_NOT_FOUND`; 400 `VALIDATION` with `field` |
| `support.deactivateIncompleteRegistration` | `POST /internal/identity/support/registration/deactivate-incomplete` (not on the gateway, D-161) | Always unavailable (`DEACTIVATION_UNAVAILABLE`) until §10 eligibility + D-124 enforceable |

**Duplicate identifiers (§3):** `registration.start` returns HTTP 409 `DUPLICATE_IDENTIFIER` with `recovery.passwordRecoveryPath` / `recovery.usernameRecoveryPath` (PWA routes). No merge/transfer.

**Passport:** Not collected on initial registration start for non-Iranian individuals (§2.3); passport uniqueness applies at verification-case collection.

**§10 / Admin auth:** Deactivation does not run. Admin commands fail closed without the Vault-delivered signing keys and without cryptographic verification of both tokens (D-161, D-163). Do not treat Admin operator scenarios as approved.

Unlisted draft operations remain unimplemented. Live `/docs` annotations describe implemented fields for engineering; ratification still requires closing §3 outstanding items.

## 4. D-136 ordinary sign-in draft (not a D-125 contract)

These operations are DRAFT. Responses must not contain access tokens, refresh tokens, or internal credentials.

| Draft operation | Method and path | Response sketch |
|---|---|---|
| `auth.oidcStart` | `GET /api/v1/auth/oidc/start` | Redirect to Keycloak |
| `auth.oidcCallback` | `GET /api/v1/auth/oidc/callback` | Sets `__Host-hamsu_session` and redirects to the dashboard |
| `auth.session` | `GET /api/v1/auth/session` | Account id, lifecycle, CSRF token, expiry. No tokens |
| `auth.sessionRefresh` | `POST /api/v1/auth/session/refresh` | `{ refreshed: boolean }`. Requires `X-Hamsu-CSRF` |
| `auth.logout` | `POST /api/v1/auth/logout` | Clears the cookie. Requires `X-Hamsu-CSRF` |

`/internal/v1/login-transactions/` is not a browser operation and is not published through Kong.
