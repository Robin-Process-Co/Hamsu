# Requirements Traceability

Maintained by MasterAgent. First audit: 2026-12-29, main `8daa3f3`, source reading only; no test was run for it.

- **Stage** IMPLEMENTED means code for it is on main. It does not mean reviewed against the criterion, switched on or working.
- A requirement is delivered only when it is verified live (REAL) against its acceptance criterion.
- Live evidence: REAL / SIMULATED / MOCK / BLOCKED / NOT TESTED.
- Areas overlap, so one requirement can appear in more than one table and totals are approximate.
- Paths are abbreviated; `S`, `CS`, `KS`, `OS`, `IS`, `NS`, `CFG` mean service source folders, `A` the Admin app, `F` the Main app.

Some security items are tracked outside this public document.

## Summary

| Area | Rows | Implemented | In progress | Not started | Blocked |
|---|---|---|---|---|---|
| Identity | 88 | 48 | 11 | 24 | 5 |
| Marketplace | 107 | 61 | 13 | 29 | 4 |
| Finance | 62 | 25 | 12 | 24 | 1 |
| Administration and platform | 106 | 43 | 27 | 28 | 8 |
| User interface | 125 | 62 | 27 | 30 | 6 |
| **Total** | 488 | 239 | 90 | 135 | 24 |

## Identity

| ID | Requirement (short) | Source | Evidence | Stage | Live evidence | Gap |
|---|---|---|---|---|---|---|
| IDN-001 | Register as individual (Iranian / non-Iranian) or legal entity | URA §2.1; RA1-3 | F/components/auth/RegisterWizard.tsx; S/register.controller.ts; registration-payload.test | IMPLEMENTED | SIMULATED | - |
| IDN-002 | Iranian: exactly five fields, no password, ID checksum and mobile format | URA §2.2; AC-01; RA1 | RegisterWizard.tsx; S/validation/iran.ts; iran.test | IMPLEMENTED | SIMULATED | - |
| IDN-003 | Non-Iranian: nationality and email, then limited dashboard | URA §2.3; RA2 | S/dto/registration.dto.ts; S/registration.service.ts | IMPLEMENTED | SIMULATED | Mobile: see IDN-048 |
| IDN-004 | Legal entity: structured D-123 minimum fields; abandoned category data dropped | URA §2.4; D-123 | S/registration.service.ts; flyway V10; validation/legal-entity.ts; registration-payload.test | IMPLEMENTED | SIMULATED | Jurisdiction checklist OPEN |
| IDN-005 | Accept terms and privacy; record versions and time | URA §2.5 | terms_acceptance insert in registration.service.ts | IN PROGRESS | SIMULATED | Tracked outside this document |
| IDN-006 | Duplicate national ID, email or mobile blocks a new account, offers recovery | URA §3.1; AC-02..04; RA12 | - | IMPLEMENTED | SIMULATED | Tracked outside this document |
| IDN-007 | Identifiers of different accounts: stop and refer to support, no detach | URA §3.1; AC-05 | uniqueness.service.ts stops at the first hit | IN PROGRESS | NOT TESTED | No cross-account detection, no support case |
| IDN-008 | Email OTP, then password, then session; no second OTP | URA §4.1; AC-06/07 | registration.service.ts; registration-password.http.test; registration-session-recovery.test | IMPLEMENTED | SIMULATED | No recorded registration on a deployed server |
| IDN-009 | Password continuation cookie, 30 min, fail closed | URA §4.1 | S/registration-continuation.ts + test; flyway V7 | IMPLEMENTED | SIMULATED | - |
| IDN-010 | Password policy at creation and reset | URA §4.2 | validation/iran.ts; iran.test; recovery.service.test | IMPLEMENTED | SIMULATED | No in-account password change (no route) |
| IDN-011 | OTP: 6 digits, 5 min, single use, purpose-bound, never logged | URA §4.3, §5.2; AC-30 | S/otp/*; otp-policy.test; otp-challenge.service.test; log-privacy.test | IMPLEMENTED | REAL (sign-in wrong/right code, OPS §1.2.0; mail went to a sink) | - |
| IDN-012 | OTP limits: 5 attempts, 15 min lock, 60 s resend, 5/h, 10/24h | URA §5.2; AC-40 | otp-policy.ts; otp-challenge.service.ts | IMPLEMENTED | SIMULATED | - |
| IDN-015 | Ordinary sign-in: Keycloak code flow + PKCE, Hamsu OTP by SPI, BFF | D-134, D-136; URA §5.1; RA4 | - | IMPLEMENTED | REAL (OPS §1.2.0, development, 2026-12-22) | Tracked outside this document |
| IDN-016 | Opaque __Host cookie, server-side encrypted tokens, CSRF, PostgreSQL as session authority | D-136; URA §14.1.2 | S/session.service.ts; oidc/csrf.ts, token-cipher.ts + tests | IMPLEMENTED | REAL for session/logout (OPS §1.2.0); rest SIMULATED | - |
| IDN-017 | 30 min idle, 12 h absolute; background traffic does not extend | URA §14.1; AC-35/36; D-126 | session.service.ts; realm lifetimes | IMPLEMENTED | SIMULATED | - |
| IDN-018 | Server-side refresh, no double consumption, no lifetime extension | D-134 item 8 | session.service.ts refreshTokens; session-refresh.race.test | IMPLEMENTED | SIMULATED | - |
| IDN-019 | Coverage prediction before time-critical operations | URA §14.1.2 | none | BLOCKED | NOT TESTED | Operation list and margin undecided |
| IDN-020 | Sign-out invalidates the session server-side | URA §14.1; AC-38 | oidc.controller.ts logout | IMPLEMENTED | REAL (OPS §1.2.0) | - |
| IDN-021 | List sessions, revoke one or all others | URA §14.1 (13D) | oidc.controller.ts; F/pages/account/security.tsx; session-management.test; sessions.render.test | IMPLEMENTED | SIMULATED | No concurrent-session limit specified |
| IDN-022 | Security reauthentication (password + code, 5 min, per operation) | URA §14.1; AC-37; D-126 | none | NOT STARTED | NOT TESTED | Prerequisite of method change |
| IDN-023 | Email is the default method | URA §6.1 | registration.service.ts auth_method_setting | IMPLEMENTED | SIMULATED | - |
| IDN-024 | SMS as sign-in method (verified, supported mobile) | URA §6.1-6.2; AC-39/44 | auth.service.ts refuses non-email | NOT STARTED | NOT TESTED | - |
| IDN-025 | Settings method change: reauth, verify new, notify, revoke others | URA §6.2; AC-31; RA5 | none | NOT STARTED | NOT TESTED | - |
| IDN-026 | TOTP enrolment (main app): QR and key, replay rejection, limits, encrypted | URA §6.3; RA5 | none (Admin TOTP only) | NOT STARTED | NOT TESTED | - |
| IDN-027 | Method reset: password + email link + SMS to prior verified mobile; revoke all; notify | URA §6.4; AC-15/33/41; RA6 | none | NOT STARTED | NOT TESTED | - |
| IDN-028 | No usable verified mobile: stop, direct to a support ticket, disclose limits | URA §6.5; AC-16 | F/pages/auth/support.tsx (static notice) | IN PROGRESS | NOT TESTED | A locked-out user has no ticket intake on that page; identity ticket POST is internal Super Admin only |
| IDN-029 | Forgotten username/email by SMS to verified mobile | URA §7.1; AC-11/12; RA7 | S/recovery.service.ts requestUsernameRecovery; F/pages/auth/recover/username.tsx | IN PROGRESS | NOT TESTED | No SMS sent; nothing ever sets usable_for_recovery, so always support path |
| IDN-030 | Password reset: single-use 15 min link, 256-bit, replacement invalidates, send limits | URA §7.2; AC-13/34 | recovery.service.ts; recovery.service.test | IMPLEMENTED | SIMULATED | - |
| IDN-031 | Reset revokes sessions, keeps method, emails notice, no auto sign-in | URA §7.2; AC-14 | recovery.service.ts; recover/password/complete.tsx | IMPLEMENTED | SIMULATED | Tracked outside this document |
| IDN-032 | Password-replacement hold cleared only by valid reset | D-136 item 11 | recovery.service.ts clearHold | IMPLEMENTED | SIMULATED | - |
| IDN-033 | Authorized email replacement with re-verification, same account | URA §7.3; AC-21/22; RA8; D-124 | only ticket type label (A/lib/admin-labels.ts) | BLOCKED | NOT TESTED | Permission key and re-verification procedure undecided |
| IDN-034 | Deactivate incomplete registration when all §10 gates hold | URA §10; AC-17..20/46; RA10 | S/support.service.ts (always DEACTIVATION_UNAVAILABLE); support.deactivation.test; A/pages/support/deactivate-incomplete.tsx | BLOCKED | SIMULATED (refusal only) | Eligibility integrations and D-124 key missing |
| IDN-035 | SMTP delivery of authentication mail; secret via approved path | URA §17.1.7; D-122 | S/mail.ts; mail.resolve.test; OPS §1.2.1 | IMPLEMENTED | SIMULATED (sink only) | No recorded real inbox delivery |
| IDN-036 | Registration e-mail delivery report, 180-day deletion | D-133 | S/registration-email-delivery*.ts + tests; A/pages/communications/registration-email-delivery.tsx | IMPLEMENTED | SIMULATED | - |
| IDN-037 | Admin manages SMTP settings and credential | D-128, D-129 | A/pages/api/communications/smtp.ts; admin-smtp-policy.test | IMPLEMENTED | SIMULATED | - |
| IDN-038 | Notices for method change and method reset (email, mobile) | URA §14.2 | none | NOT STARTED | NOT TESTED | Flows absent |
| IDN-039 | Identity event notices (received, more info, approved, rejected, revoked) in fa/en by preference | D-230; D-222; II §8 | no identity events published by identity-service | NOT STARTED | NOT TESTED | - |
| IDN-040 | No passwords, OTPs, links, secrets in logs or audit | URA §5.2, §14.3 | log-privacy.test; registration-email-delivery.secrets.test | IMPLEMENTED | SIMULATED | - |
| IDN-041 | KYC decisions and returns audited with actor, reason, key | URA §14.3; KE §2 | flyway V8; support.service.ts writeDecisionAudit | IMPLEMENTED | SIMULATED | Stored in identity table; delivery to audit-service not found |
| IDN-042 | Audit of recovery, email change, passport replacement, verification status changes | URA §14.3 | none besides IDN-041 | NOT STARTED | NOT TESTED | Tracked outside this document |
| IDN-043 | Limited dashboard with verification status and next steps; participation blocked | URA §4.1; KE §10; RA1 | S/verification-status.service.ts; F/pages/verification.tsx; journeyModel.test | IMPLEMENTED | SIMULATED | - |
| IDN-044 | Iranian step 1: national ID / mobile ownership match (Shahkar) | URA §8.1-8.2; AC-08/09; RA9; D-140 | S/kyc/kyc.service.ts startOwnershipMatch; finnotech-kyc.client.ts; kyc-journey.test | IMPLEMENTED | MOCK | Tracked outside this document |
| IDN-045 | Iranian step 2: SMS possession code (via notification-service / Magfa) | URA §8.1; D-139 amendment | kyc.service.ts mobile-possession; S/sms/access-code-sms.ts + test | IMPLEMENTED | MOCK | ACCESS_CODE_SMS_ENABLED off except stage; live BLOCKED |
| IDN-046 | Iranian step 3: live video capture, direct API, at most 5 MB | D-118, D-140; URA §8.3; AC-47 | kyc.service.ts submitVisualKyc; VerificationJourney.tsx (capture="user") | IMPLEMENTED | MOCK | File input capture, not in-page recording; live BLOCKED |
| IDN-047 | No score-only approval (human review); outage is not rejection; no auto queue | D-119, D-120; URA §8.4; AC-10 | kyc.service.ts; visual_kyc_result; kyc-journey.test | IMPLEMENTED | MOCK | Thresholds and window timezone OPEN |
| IDN-048 | Non-Iranian users: mandatory Iranian mobile with SMS verification | D-210; URA §9.2 | registration collects no mobile; SMS steps require iranian_individual | NOT STARTED | NOT TESTED | non_iranian_mobile case is never opened |
| IDN-049 | Passport uniqueness country + number; recover existing account | URA §3.2, §9.3; AC-25/45; RA11 | kyc.service.ts submitPassport; DB unique | IMPLEMENTED | SIMULATED | Refusal gives no recovery direction; no late-association review flow |
| IDN-050 | Full passport data: nationality(ies), legal name, birth date, validity, image | D-209 item 3; URA §9.1; II §3 | PassportDto; identity V17; kyc-journey.test.ts | IN PROGRESS | SIMULATED | The image has a route and private storage; it is closed without a virus scanner, and the form does not ask for it |
| IDN-051 | Manual review, approve/reject/correct foreign persons in Admin | D-209; URA §9, §12; AC-27/29; D-144 | REVIEWABLE_CASE_KINDS excludes non_iranian_* | NOT STARTED | NOT TESTED | Foreign cases open but cannot be decided |
| IDN-052 | Passport renewal or replacement on the same account after continuity review | URA §9.3; D-223; AC-26; II §3 | party evidence history (V12, trading-party.ts) | IN PROGRESS | SIMULATED | Approved applicant cannot submit a new passport |
| IDN-053 | Passport expiry: record date, reminders, stop new activity, renew | D-221, D-229, D-230 | PassportDto, V17: the date is recorded, an expired passport refused; S/participation/party-restriction.ts, V22, party-restriction.test.ts: restriction recorded, event and snapshot | IN PROGRESS | SIMULATED | Events off; no consumer in the marketplace, no reminder, no renewal; mixed passports open (OD-108) |
| IDN-054 | Revoke identity verification with reason and evidence; block new activity | D-222, D-239, D-238, D-237 | cause `verification_revoked`: S/participation/party-restriction.ts, party-restriction.test.ts | IN PROGRESS | SIMULATED | Internal function only, no route; revocation permission key is the owner's |
| IDN-055 | Optional foreign-national code with Finnotech inquiry as evidence | D-220 | client foreignerIdInquiry + client test | IN PROGRESS | MOCK | No form field or journey call |
| IDN-056 | Foreign company KYB: registration documents, representative, signing evidence, no Iranian IDs | D-209 item 3; D-290; II §4 | S/kyc/foreign-company.service.ts; V21; foreign-company.test.ts | IN PROGRESS | SIMULATED | Form on /verification (ForeignCompanyPanel.tsx, UI-045); no review yet; files closed without a virus scanner; no step for a CEO with Iranian nationality; a signatory who is not the CEO is an owner question |
| IDN-057 | Foreign parties: recorded manual screening, commercial participation refused | D-279 | participation closed for everyone; no screening record | NOT STARTED | NOT TESTED | Legal screening requirements open |
| IDN-058 | Company KYB: company information, board members, signatories as separate evidence | URA §11.1-11.2; D-140/D-144/D-342; AC-43; RA3 | kyc.service.ts submitCompanyVerification; V9; kyc-journey.test | IMPLEMENTED | MOCK | Each case runs with its own service; live BLOCKED |
| IDN-059 | CEO identity verification (CEO KYC) | URA §11.1 step 5; AC-24 | only board listing / member match on ceo_kyc | IN PROGRESS | MOCK | No individual identity verification of the CEO |
| IDN-060 | Membership match (legalId) | D-140 amendment; KE §14.2 | client + service call gated by membershipMatch | BLOCKED | MOCK | legalId meaning unconfirmed by provider |
| IDN-061 | One active verified representative with signing authority per company | D-201; D-114; KE §1; URA §11.3 | S/participation/representative-activation.ts; trading-party.test.ts | IN PROGRESS | SIMULATED | The last approval activates (D-290); only the person named as CEO |
| IDN-062 | Representative change request, decision, atomic switch, immediate deactivation on lost authority | KE §6; TD-012 | switch and deactivation: S/participation/representative-activation.ts; trading-party.test.ts | IN PROGRESS | SIMULATED | No replacement request yet |
| IDN-063 | Admin KYC/KYB queues, case workspace, three separate keys | D-144; D-076 | A/pages/identity/kyc/*; A/lib/kyc-review.ts; kyc-review.integration.test | IMPLEMENTED | SIMULATED | Iranian and corporate kinds only |
| IDN-064 | Final decision: Admin checks kyc:decide, identity applies, reason required | D-141; URA §12; AC-29 | S/kyc/kyc-command.controller.ts; S/admin-command.ts + test | IMPLEMENTED | SIMULATED | - |
| IDN-065 | Return a case for correction with reason; applicant resubmits | D-144 amendment | support.service.ts requestMissingInformation; JourneyParts | IMPLEMENTED | SIMULATED | - |
| IDN-066 | Revalidate checks when material information changes | URA §8.4; §16.2 | only company identifier lock | NOT STARTED | NOT TESTED | No profile edit path exists either |
| IDN-067 | Configurable providers, versioned and audited | KE §3; D-139 | A/pages/system/external-services/finnotech.tsx; finnotech-runtime.test; A/lib/finnotech-*.test | IMPLEMENTED | SIMULATED | Finnotech only |
| IDN-068 | Configurable required-document checklists per identity type | KE §3, §12-13 | none | NOT STARTED | NOT TESTED | No list defined by any source |
| IDN-069 | Identity document upload, private storage, access control and audit | URA §2.5; D-207; II §3/§8 | identity-documents.ts, V19; kyc-journey.test.ts | IN PROGRESS | SIMULATED | Passport image only. No view, so no view audit; closed without a virus scanner |
| IDN-070 | Configurable review SLA with overdue visibility | KE §3 SLA | none | NOT STARTED | NOT TESTED | No values approved |
| IDN-071 | Document retention, legal hold, deletion disabled | D-207, D-278 | none for identity records | NOT STARTED | NOT TESTED | - |
| IDN-072 | Read-only Admin users and companies directory with masking | D-142 | A/pages/identity/parties/*; parties-*.test | IMPLEMENTED | SIMULATED | - |
| IDN-073 | Canonical permanent party id, created only at approval, evidence history | D-172; D-223 | S/participation/trading-party.ts; V12; trading-party.test | IMPLEMENTED | SIMULATED | Duplicate assessment not run on VPS |
| IDN-074 | Foreign evidence policy: versioned, maker-checker | II §2.1, §10 note | V12 identity_policy_version | IN PROGRESS | SIMULATED | No route; no "any country" rule form, so foreign evidence is refused |
| IDN-075 | Identity resolution: case, proposal, second-person decision, mapping | D-172; II §6 | V13; participation/identity-resolution.ts + test | IN PROGRESS | SIMULATED | No route or permissions (inactive by design; D-209 TD-018 defers joins) |
| IDN-076 | Participation context for market services (verified, authorized, closed by default) | D-172; D-138 | participation-context.*; service-caller.test | IMPLEMENTED | SIMULATED | Participation closed for everyone |
| IDN-077 | Party recipients for notices | TD-034 | participation/party-recipients.ts + test | IMPLEMENTED | SIMULATED | - |
| IDN-091 | Standing of a party before its transaction is established | D-291 (OD-106) | participation/party-standing.ts + test, result-confirmation.pair.test.cjs | IMPLEMENTED | SIMULATED | No manual restriction is recorded yet |
| IDN-092 | Name and verified contact of a party for its counterparty, each access recorded | D-324 | participation/party-disclosure.ts + test; V25 | IMPLEMENTED | SIMULATED | Not yet read by competition-service |
| IDN-078 | Standing platform undertaking accepted once with dedicated SMS code | D-282, D-198 | S/undertaking/*; V14; F/pages/account/undertaking.tsx; undertaking.test | IN PROGRESS | SIMULATED | setUndertakingCodeSender never called in production code; publishing of versions not found |
| IDN-093 | Consent text accepted before the mobile match, the Iranian company form, a video, the details or image of a passport, or the details or files of a foreign company are taken; version, time and language recorded | D-347, D-340 | S/legal/*; V26; legal-text.test.ts, upload.guard.http.test.ts | IN PROGRESS | SIMULATED | No text is published |
| IDN-094 | No registration and no acceptance without published terms and privacy policy; acceptance per account, text, version and language; earlier accounts asked again before new activity | D-347 | S/legal/*; V26; legal-text.test.ts, registration-session-recovery.test.ts | IN PROGRESS | SIMULATED | No text is published, so registration is closed; the page to accept and to read accepted texts is pages/account/legal.tsx (ux-audit account-legal-*); the Admin pages to write and publish texts are open |
| IDN-095 | Notices about review, representative and passport expiry (30, 7 and 1 days) leave identity as events without personal details | D-329 | S/outbox/identity-notice.ts + test; V27; trading-party.test.ts | IN PROGRESS | SIMULATED | Switched off until notification-service has its queue |
| IDN-096 | Legal texts are written as drafts, published by a second account, or by the Super Admin alone, with the references to the owner's approval and the legal review, kept unchanged, and counted | D-347, D-352 | S/legal/legal-document.ts; V30; legal-document.test.ts; admin/src/lib/legal-documents.ts, kyc-review.integration.test.cjs | IN PROGRESS | SIMULATED | The Admin screens are open; no text is published |
| IDN-079 | Recovery/reactivation through canonical identity matching; restrictions persist | D-223 items 3-5 | none | NOT STARTED | NOT TESTED | - |
| IDN-080 | Pilot membership is invitation-based | PRD §3.3; KE §9 | registration is open; no invitation check found | NOT STARTED | NOT TESTED | Confirm intent with owner |
| IDN-081 | Acceptance with real identities on Iran Test/Stage | D-272; KE §14.4 (K1-K7) | none | BLOCKED | BLOCKED | Tracked outside this document |
| IDN-082 | SA-AC-01/06: development bootstrap starts mandatory setup, then access | SA §1.4; D-130 | infra/scripts/admin-idp-bootstrap.sh; A/pages/setup/*; admin-setup-scripts.test | IMPLEMENTED | NOT TESTED | No recorded acceptance on a server |
| IDN-083 | SA-AC-02/03/08: server-side gating until both steps done; interrupted setup resumes | SA §1.5 | A/lib/admin-auth-service.ts deriveState; A/middleware.ts; admin-auth-policy.test | IMPLEMENTED | NOT TESTED | - |
| IDN-084 | SA-AC-04/05: TOTP complete only after a valid code | SA §1.4 | A/pages/api/auth/setup/totp/verify.ts; A/lib/totp.ts + test | IMPLEMENTED | SIMULATED | - |
| IDN-085 | SA-AC-07: old password fails after change | SA §1.8 | setup/password.ts (IdP credential update) | IMPLEMENTED | NOT TESTED | - |
| IDN-086 | SA-AC-09: password checked by IdP before TOTP step; challenge cookie; distinct errors | SA §1.8 | A/pages/api/auth/login.ts; login-challenge-*.test | IMPLEMENTED | SIMULATED | - |
| IDN-087 | SA-AC-10/11: singleton enforced; redeploy changes nothing | SA §1.6 | admin-idp-bootstrap.sh refusal; ensureSingletonRow; d133-singleton-failclosed.integration.test | IMPLEMENTED | SIMULATED | - |
| IDN-088 | SA-RC-01..05: server recovery of existing account, temp password, revoke, TOTP removal, fail closed | SA §2; D-131 | scripts/admin-recover.mjs; scripts/admin-super-admin-recover.sh; infra/scripts/admin-super-admin-recovery-verify.sh | IMPLEMENTED | NOT TESTED | No CI run of the recovery found; concurrency not verified here |
| IDN-089 | SA-RC-06/07: no secrets in output; audit attempt and outcome | SA §2.6 | admin-recover.mjs admin_panel_audit inserts | IMPLEMENTED | NOT TESTED | - |
| IDN-090 | Super Admin identity verification before commercial activation | D-276 | none | NOT STARTED | NOT TESTED | - |
| IDN-097 | One or two approvers for a company and its representative, set by the Super Admin; default one, the Super Admin alone | D-352 | S/approval-mode.ts, admin-command.ts; V28, V29; approval-mode.test.ts, admin-command.test.ts; admin/src/lib/approval-mode.ts, kyc-review.integration.test.cjs | IN PROGRESS | SIMULATED | The Admin control is open |
| IDN-098 | One question to the identity provider at a time per account and step, a daily limit, and a refusal told apart from an outage | D-344, D-120 | S/kyc/provider-call.ts, kyc.service.ts, finnotech-kyc.client.ts; V31; provider-call.test.ts, kyc-journey.test.ts | IN PROGRESS | SIMULATED | Whether refused questions are charged is not documented |
| IDN-099 | National code and birth date confirmed by the registry before a person's case is approved or a representative activated; asked once, rejects nobody | D-344 | S/kyc/identity-inquiry.ts, support.service.ts, representative-activation.ts; V32; identity-inquiry.test.ts, trading-party.test.ts | IN PROGRESS | SIMULATED | The screen is `identity/kyc/cases/[caseId].tsx` (ux-audit `kyc-inquiry-*`); no documented operation proves the card serial |
| IDN-100 | A signed-in person asks for access, a copy, a correction, closure or deletion and follows the answer; a request carries out nothing | D-350 | S/privacy/privacy-request.ts; V33; privacy-request.test.ts; admin/src/lib/privacy-requests.ts, kyc-review.integration.test.cjs | IN PROGRESS | SIMULATED | Main screen: `account/PrivacyRequests.tsx` (ux-audit `privacy-requests-*`). Admin screen: admin/src/pages/identity/privacy-requests/*, privacy-request-view.test.cjs (ux-audit `privacy-*`, admin-menu 3.2.14). The retention periods and the time for an answer are open |

## Marketplace

| ID | Requirement | Source | Evidence | Stage | Live evidence | Gap |
|---|---|---|---|---|---|---|
| MKT-001 | Create and edit a Draft with optimistic concurrency | J1; publishing §2; PRD §5.1 | services/opportunity-service/src/opportunity/drafts.ts, http/public.controller.ts; opportunity-service test: 'draft: create, edit with optimistic concurrency' | IMPLEMENTED | BLOCKED | Main commands off (D-195: flag.ts; participation closed) |
| MKT-002 | Submit Draft to Pending approval; all missing fields reported | publishing §2; SM §4.2 | drafts.ts submitDraft; 'submit: incomplete drafts list their problems' | IMPLEMENTED | BLOCKED | Closed for all accounts (CLOSED_FOR_EVERYONE) |
| MKT-003 | Criteria weights total 100 | comp-rules §10.1 | drafts.ts WEIGHTS_MUST_TOTAL_100; 'weights must total exactly 100' | IMPLEMENTED | NOT TESTED | - |
| MKT-004 | Minimum start lead time X (default 4h), rechecked at approval | D-022/D-052 | drafts.ts, review.ts; 'approval D-022' | IMPLEMENTED | NOT TESTED | - |
| MKT-005 | Duration 240-1440 min from published config, fail closed | D-158 | drafts.ts DURATION_OUT_OF_RANGE; 'duration D-158' | IMPLEMENTED | NOT TESTED | - |
| MKT-006 | Transaction currency from allowlist (IRR only now), locked at publication | D-016/D-036/D-158 | drafts.ts requireAllowedCurrency; config-service registry | IMPLEMENTED | NOT TESTED | - |
| MKT-007 | Divisible/indivisible; indivisible carries no divisible conditions | comp-rules §2.3-2.4, §3.3 | drafts.ts DIVISIBLE_ONLY; 'indivisible opportunity carries none' | IMPLEMENTED | NOT TESTED | - |
| MKT-008 | Quantities exact multiples of step, no rounding, backend and form | D-012/D-235/D-244/D-257 | drafts.ts quantityStepProblems; review.ts; frontend lib/market/draft.ts, rules.ts; 'quantity step D-235' | IMPLEMENTED | NOT TESTED | Not deployed (coordination §9); rendered form untested; DB report not run |
| MKT-009 | Catalog: categories, products, units, packaging, versioned templates; binding at submission | D-146/D-147; admin-panel | catalog/catalog.ts, opportunity/terms.ts, flyway V3-V4; admin/src/pages/marketplace/catalog; catalog.test.ts | IMPLEMENTED | NOT TESTED | - |
| MKT-010 | One product per category/grade/standard/name | D-234 | catalog/product-identity.ts; 'catalog D-234' | IMPLEMENTED | NOT TESTED | DB unique index not added |
| MKT-011 | Delivery and commercial terms informational, locked at publication | D-147 | terms.ts, drafts.ts; 'published opportunity: ... cannot change' | IMPLEMENTED | NOT TESTED | - |
| MKT-012 | Delivery start optional; competition ends before it (submit, publish) | D-231/TD-022 | drafts.ts deliveryStartConflict; review.ts; 'delivery start D-231' | IMPLEMENTED | NOT TESTED | Main form does not check it (publishing doc; agent-coordination 5.2) |
| MKT-013 | Attachments: upload limits, signature check, private storage, signed 5-min links, audit | D-148/D-156 | documents/documents.ts, storage.ts; documents.test.ts; DocumentManager.tsx | IMPLEMENTED | BLOCKED | Runbook §1.13 (12-24): storage and scanner not provisioned; no later live check recorded |
| MKT-014 | Antivirus quarantine; only clean files released or submitted | D-148 | documents/scanner.ts; 'quarantine: nothing is released'; 'clamd INSTREAM client' | IMPLEMENTED | BLOCKED | No scanner host evidence |
| MKT-015 | Every attached document reviewed by a person before approval | D-148/D-149 | review.ts DOCUMENTS_NOT_REVIEWED; internal-catalog.controller.ts documents/:id/review | IMPLEMENTED | NOT TESTED | - |
| MKT-016 | Participant compliance documents gate offers | D-148 | documents.controller.ts :id/compliance; competition events onParticipantComplianceChanged; 'compliance gate' | IMPLEMENTED | BLOCKED | Upload depends on storage; participation closed |
| MKT-017 | Documents preserved and confidential; no new deletion | D-207/D-278 | documents.ts | IN PROGRESS | NOT TESTED | Retention periods publishable (config), no legal hold or retention execution in marketplace |
| MKT-018 | Approval: configured approver count, initial value 1 | D-200/D-218 | review.ts requiredApproverCount; 'approval: configured approver count' | IMPLEMENTED | BLOCKED | Approve route refuses every caller (next row) |
| MKT-019 | Approve / reject / review queue reachable by an authorized operator | D-191 (keys opportunity:review/approve/reject); publishing §2 | opportunity-service infra/admin-command.ts APPROVED_KEYS omits all three; admin-command tests 'stay fail closed' | BLOCKED | BLOCKED | NOTHING CAN BE PUBLISHED: keys unwired; D-191 keeps approve/reject closed until operator account is linked to the real person (D-018) |
| MKT-020 | Configurable approval policy: roles, stages, policy version per request, authority rechecked, material change invalidates | D-199/D-200/TD-011 | only a count in review.ts | NOT STARTED | NOT TESTED | Shared approval architecture absent |
| MKT-021 | Auto-approve rules and per-category approval paths | publishing §3 | none | NOT STARTED | NOT TESTED | Criteria are unconfigured values |
| MKT-022 | No self-approval by organizer | D-018 | review.ts SELF_APPROVAL_FORBIDDEN; test 'no self-approval' | IMPLEMENTED | NOT TESTED | Person-level linkage of operator to party not available (D-191) |
| MKT-023 | Approver one-hour reminder; no auto decision | D-021 | no reminder job or event in opportunity-service | NOT STARTED | NOT TESTED | Reminder missing |
| MKT-024 | Rejection returns to Draft with reason shown; resubmission uncapped | D-019/D-020 | review.ts rejectOpportunity; 'rejection: reason recorded' | IMPLEMENTED | BLOCKED | Reject route closed |
| MKT-025 | Daily publication limit (default 5, Tehran day), concurrency-safe | D-020/D-051/D-158 | publication-quota.ts consumeDailyQuota; 'daily publication limit' | IMPLEMENTED | NOT TESTED | - |
| MKT-026 | Bind fee conditions and their config version at Published; refuse if unavailable | D-155 | opportunity/fee-conditions.ts; 'fee conditions D-155' | IMPLEMENTED | NOT TESTED | - |
| MKT-027 | Lock parameters and bind rule/config version at Active | D-069 | lifecycle.ts runActivation; 'activation: parameters lock' | IMPLEMENTED | NOT TESTED | - |
| MKT-028 | Scheduled activation and end jobs; never activate after end | SM §4.5, §4.7; TD-014 | lifecycle.ts runActivation/runEnd; infra/jobs.ts; 'activation TD-014' | IMPLEMENTED | NOT TESTED | - |
| MKT-029 | Config outage 900 s blocks publication and activation | D-157 | infra/config-sync.ts; 'outage D-157' | IMPLEMENTED | NOT TESTED | - |
| MKT-030 | No competition-time extension | D-023/D-025 | 'no competition-time extension exists in the schema or the API' | IMPLEMENTED | NOT TESTED | - |
| MKT-031 | Marketplace list/detail with filters and pagination; anonymity of organizer | D-113/D-195 | opportunity/queries.ts, model.ts; MarketplaceList.tsx; 'marketplace: only published and active' | IMPLEMENTED | NOT TESTED | Read-only pages authorized; no recorded live check |
| MKT-032 | Undertaking versions bound at publication and accepted per activity with SMS code | D-198/D-202/TD-013/D-286 | none in marketplace services (only a rulesAccepted flag on offers) | NOT STARTED | NOT TESTED | No binding, no acceptance gate on publish/offer |
| MKT-033 | Existing incompatible opportunities: report, refuse, renew approval | D-246/TD-028 | infra/scripts/quantity-step-report.sql; review.ts refusals | IN PROGRESS | NOT TESTED | Reports not run; re-approval of approved-unpublished has no flow |
| MKT-034 | Offer window [start,end), server millisecond time | D-014/D-015 | services/competition-service/src/competition/offers.ts; competition-service test: 'window [start, end)' | IMPLEMENTED | NOT TESTED | - |
| MKT-035 | One active offer per actor; immutable versions with time and registration number | comp-rules §4.1, §5.6; D-105 | offers.ts, flyway V2; 'accepted revision', 'concurrency' | IMPLEMENTED | NOT TESTED | - |
| MKT-036 | Admission: eligibility, identity, restrictions, representative authority | comp-rules §4.2; SM §12.1 | infra/identity.ts participant gate; identity participation-context.service.ts | IN PROGRESS | BLOCKED | Every account is refused (ELIGIBILITY_CHECKS_INCOMPLETE, PARTICIPATION_NOT_ACTIVATED); eligibility checks incomplete |
| MKT-037 | Organizer cannot bid on own opportunity; rules accepted | comp-rules §2.5 | offers.ts; 'authorization: organizer cannot bid' | IMPLEMENTED | NOT TESTED | - |
| MKT-038 | Price grid from base, direction, minimum and maximum step | D-011/D-013; §5 | domain/validation.ts; 'validation: price grid' | IMPLEMENTED | NOT TESTED | - |
| MKT-039 | Quantity cap, minimum, grid; no reduction; indivisible takes all | D-012; §5.3 | domain/validation.ts; 'validation: quantity cap' | IMPLEMENTED | NOT TESTED | - |
| MKT-040 | Show final price and quantity for confirmation | comp-rules §5.4; PRD §6.1 | frontend CompetitionWorkspace.tsx | IMPLEMENTED | BLOCKED | Commands hidden unless preview flag |
| MKT-041 | Withdrawal only within announced window; recalculated; history kept | comp-rules §15.1 | offers.ts; public.controller offers/withdraw; 'withdrawal: only inside' | IMPLEMENTED | NOT TESTED | - |
| MKT-042 | Exceptional invalidation of an offer with reason | comp-rules §15.2; D-192 | offers.ts, internal.controller invalidate route | BLOCKED | BLOCKED | D-192 disables offer:invalidate for everyone until rules approved (owner) |
| MKT-043 | Idempotent offer commands; per-opportunity serialization | D-061/D-062 | infra/idempotency.ts; 'http idempotency D-062' | IMPLEMENTED | NOT TESTED | - |
| MKT-044 | Live anonymous ranking with stable alias (SSE) | D-074/D-106/D-113 | ranking-hub.ts; public.controller :id/ranking; 'http SSE D-074', 'confidentiality' | IMPLEMENTED | NOT TESTED | - |
| MKT-045 | Admin read-only competition monitoring without identities | D-192 competition:monitor | internal.controller.ts, admin marketplace/competitions pages; key absent from APPROVED_KEYS | IN PROGRESS | BLOCKED | Approved permission not wired: every caller refused |
| MKT-046 | Autobid: per-participant limit and interval (default 120 s, min 60 s) | §6.1; D-158 | competition/autobid.ts, domain/autobid.ts; 'automatic bidding D-158' | IMPLEMENTED | NOT TESTED | - |
| MKT-047 | Autobid: independent periodic check, price-only, lowest price that ranks first | §6.2-6.5; D-004 | domain/autobid.ts; 'first check one interval', 'bisection equals exhaustive scan' | IMPLEMENTED | NOT TESTED | - |
| MKT-048 | Autobid: stop when no winning price and notify at once | §6.6 | autobid.ts offer.autobid_stopped | IN PROGRESS | NOT TESTED | Event emitted; notification-service consumes no marketplace events, participant is not notified |
| MKT-049 | Autobid: reschedule on enable/interval/re-enable; sequential queue order | §6.7; D-004/D-082 | infra/jobs.ts; 'reconfiguring restarts the interval', 'jobs D-082' | IMPLEMENTED | NOT TESTED | - |
| MKT-050 | Autobid: eligibility/compliance rechecked, hold not stop | D-152 | autobid.ts offer.autobid_suspended; 'concurrent automatic checks' | IMPLEMENTED | NOT TESTED | Participant not told (no consumer) |
| MKT-051 | Exact-decimal scoring, both directions, equal-price = 100 | §10; D-003 | domain/scoring.ts, decimal.ts; 'scoring §10.3/§10.4' | IMPLEMENTED | NOT TESTED | - |
| MKT-052 | Tie-break: score, time, registration number | §11 | 'ranking §11', 'tie-break in the database' | IMPLEMENTED | NOT TESTED | - |
| MKT-053 | Immutable closure record with inputs, scores, rule version | §9.3, §17 | closure.ts competition_closure_record | IMPLEMENTED | NOT TESTED | - |
| MKT-054 | Rank-order allocation at end, winner cap, minimum total, full completion | D-008; §12-13 | domain/allocation.ts, closure.ts; allocation.test.ts | IMPLEMENTED | NOT TESTED | - |
| MKT-055 | Whole-offer allocation incl. reserves (competition-v2) | D-245 | allocation.ts; 'full-offer allocation D-245' | IMPLEMENTED | NOT TESTED | Rule switched off (competition-v1 in force), not deployed |
| MKT-056 | No winner / minimum not met: no allocation or fee, reason recorded | §13.4 | closure.ts closeNoWinner; 'no valid offer and minimum total not met' | IMPLEMENTED | NOT TESTED | - |
| MKT-057 | Ended → Allocating → Closed states driven by competition events | SM §4.9-4.13 | lifecycle.ts onAllocationStarted/onClosed*; 'lifecycle: Active → Ended' | IMPLEMENTED | NOT TESTED | - |
| MKT-058 | Fee terms use bound conditions; hold on missing FX/tariff, never substitute | D-155/D-159/D-035 | closure.ts resolveAllocationTerms; 'unbound or incomplete fee conditions' | IMPLEMENTED | NOT TESTED | - |
| MKT-059 | Non-IRR opportunity fee FX fixation and hold resolution | J8; D-078; fx-rate-policy | closure.ts holds fee_fx_rate_unavailable | NOT STARTED | NOT TESTED | No FX fixation or resolve path (IRR only per D-158) |
| MKT-060 | Selected party confirms inside the confirmation window (default 24 h); no decline action | D-038; D-291; D-322 | result-confirmation.ts confirmAsParticipant; public.controller has no decline route (zz-http.test: 404) | IMPLEMENTED | NOT TESTED | Runs only while `RESULT_CONFIRMATION_ENABLED` is open; it is closed |
| MKT-061 | Both code-verified confirmations establish the transaction; an established allocation is final | D-291; D-288; D-006 | result-confirmation.ts confirmAsParticipant, confirmAsOrganizer, runEstablishment; result-confirmation.test | IMPLEMENTED | NOT TESTED | Runs only while `RESULT_CONFIRMATION_ENABLED` is open; it is closed. No signature step and no `commitment.signed` (D-288) |
| MKT-062 | Reservation expiry releases quantity (no decline action, D-322); next reserve invited automatically | D-038/D-039 | closure.ts fillFreeQuantity; result-confirmation.ts runReservationExpiry; 'reserves D-039' | IMPLEMENTED | NOT TESTED | - |
| MKT-063 | Reserves exhausted: concluded transactions stand, then remainder policy, no manual hold | D-198 item 6/D-203 item 1 | closure.ts settleOutcome holds minimum_total_not_met_after_reserves | IN PROGRESS | NOT TESTED | Code contradicts decision |
| MKT-064 | Reserve invitee and winners notified | D-039; J6 | events reserve.invited/allocation.created; no consumer | NOT STARTED | NOT TESTED | No marketplace notifications |
| MKT-065 | Automatic Extension: one remainder, published directly, 60 min start, no quota, no chain | D-008-D-010/D-158 | lifecycle.ts createRemainder; 'Automatic Extension remainder' | IMPLEMENTED | NOT TESTED | - |
| MKT-066 | Remainder not inheriting min total/full completion; inherits fee and rule version | D-203 item 3/D-225/TD-021 | lifecycle.ts; 'remainder D-203, D-225, D-226' | IMPLEMENTED | NOT TESTED | - |
| MKT-067 | Remainder withheld when unfit, off-grid or past delivery; recorded once | D-224/D-226/D-235 | lifecycle.ts skip reasons | IMPLEMENTED | NOT TESTED | Organizer not notified; no Audit Log record with D-203 item 7 fields |
| MKT-068 | Remainder: projected schedule approved with parent; infeasible not published | D-236 items 22-30/D-264/TD-032 | none (start = now + delay) | NOT STARTED | NOT TESTED | - |
| MKT-069 | Every winner transacts at own unit price | §13.6 | closure.ts fee basis quantity x price | IMPLEMENTED | NOT TESTED | - |
| MKT-070 | Free cancel of Draft | D-024 | lifecycle.ts cancelByOrganizer; 'cancellation D-024' | IMPLEMENTED | BLOCKED | Closed with participation |
| MKT-071 | Organizer self-cancel after publication: reason, -1 penalty, ledger | D-024/D-050 | lifecycle.ts; flyway V2/V9 | IMPLEMENTED | BLOCKED | Closed with participation |
| MKT-072 | Cancellation immediately notifies all participants | D-024 | opportunity.cancelled event only; no recipient list or consumer | NOT STARTED | NOT TESTED | TD-036 recipients not built |
| MKT-073 | Self-cancel threshold X=3 puts organizer Under Review, blocks create/publish | D-049 | event flag only; identity-service consumes no marketplace event | NOT STARTED | NOT TESTED | Threshold never enforced |
| MKT-074 | Clear Under Review and reset counter (separate permissions, audited) | D-079/D-081; J7 | none found | NOT STARTED | NOT TESTED | - |
| MKT-075 | Administrative cancel with reason (opportunity:cancel); competition stops, history kept | D-075 | lifecycle.ts cancelByAdmin; admin approve/cancel page; 'administrative cancellation' | IMPLEMENTED | NOT TESTED | - |
| MKT-076 | Cancellation cause; quota restored once, same Tehran day | D-215/D-241/D-253/TD-019 | publication-quota.ts, V9; 'cancellation cause and publication quota' | IN PROGRESS | NOT TESTED | Only source is fee_conditions_not_bound, which cannot occur for quota-taking records; maintenance and verification causes have no source; the Super Admin's confirmation of D-296 is not built |
| MKT-077 | Opportunities never physically deleted; state history | publishing §3 | lifecycle recordHistory; no delete route for opportunities | IMPLEMENTED | NOT TESTED | - |
| MKT-078 | Passport expiry / revocation restrictions on offers, autobid, reserves | D-229 | no restriction state in marketplace | NOT STARTED | NOT TESTED | - |
| MKT-079 | Organizer revocation suspends published, freezes active competition | D-238 | none | NOT STARTED | NOT TESTED | - |
| MKT-080 | Frozen competition: resume with approval, or cancel after end; preserved offers | D-243/D-255/D-256/TD-030 | none | NOT STARTED | NOT TESTED | - |
| MKT-081 | Pause/resume response and reserve deadlines with exact remaining time | D-242/D-260/D-270/D-254 | none | NOT STARTED | NOT TESTED | - |
| MKT-082 | Winner release request and approval; reserve after release | D-247/D-258/D-265 | none | NOT STARTED | NOT TESTED | - |
| MKT-083 | Winner fee deadline pause and eligibility suspension | D-251/D-268/D-273 | none | NOT STARTED | NOT TESTED | - |
| MKT-084 | Released allocation: cause recorded, no fee before disclosure | D-281, D-295, D-337 | competition/release-cause.ts, V14, V20; release-cause.test.ts | IN PROGRESS | NOT TESTED | CI tests only. Admin screen with the earlier-rule view (UI-088); command client configured on no host (OD-069) |
| MKT-085 | Transaction established: audited idempotent per-allocation counterparty disclosure, masked before | D-288/D-017/D-064/D-112; J4 | contract-service has payment and receipt only; no disclosure_grant table | NOT STARTED | NOT TESTED | Core end of trade journey absent |
| MKT-086 | Both parties see counterparty identity and contacts after establishment | D-288; PRD §9.4 | none (only producer/location to winner) | NOT STARTED | NOT TESTED | - |
| MKT-087 | Producer and exact location shown only to holder of finalized allocation | D-151 | lifecycle.ts onAllocationFinalized, V5, queries.ts; 'delivery details: hidden' | IMPLEMENTED | NOT TESTED | Never fires live until finalization works |
| MKT-088 | Hold disclosure and fee while a party is restricted/revoked | D-288 TD-049; D-304 | hold at establishment (party standing, D-291 amendment) | IN PROGRESS | NOT TESTED | Rule decided by D-304; the referral for authorized review is not built |
| MKT-089 | Fee debt recorded at establishment; invoice created then; debt events | D-282/D-288/D-289/TD-039/TD-040/TD-048 | closure.ts createAllocation invoices at allocation; no fee.debt_posted | NOT STARTED | NOT TESTED | Code follows superseded timing; the overdue bar has no publisher (FIN-015) |
| MKT-090 | Standing platform undertaking with one-time code | D-282/D-277 | none | NOT STARTED | NOT TESTED | - |
| MKT-091 | No transaction signature; remove signature deadline and commitment.signed path from API and UI | D-288 | still in closure.ts, events.ts, fee-conditions.ts, CompetitionWorkspace.tsx, MyLists.tsx ('signatureDeadline') | NOT STARTED | NOT TESTED | Superseded behaviour live in code |
| MKT-092 | External goods-contract status tracking and records list | commitment §9-10; D-288 item 5 | none | BLOCKED | NOT TESTED | Coverage, actors and manual update workflow undefined (commitment §12) |
| MKT-093 | My opportunities, offers and allocations records | PRD §10.2 | public.controller opportunities/mine, offers; MyLists.tsx; frontend pages offers, opportunities | IMPLEMENTED | NOT TESTED | - |
| MKT-094 | Weekly operating hours as published configuration with defaults and minimum-duration guard | D-236/D-262/TD-032 | packages/shared/src/operating-hours.ts; config registry; operating-hours.test.cjs; 'publish: weekly hours' | IMPLEMENTED | NOT TESTED | Editor is on main; no preview; not enforced on main |
| MKT-095 | Competition inside one Tehran-day window, checked at submission and approval | D-236/D-263 | only origin/feature/operating-window (PR #121, unmerged): opportunity/operating-hours.ts | IN PROGRESS | NOT TESTED | Not on main |
| MKT-096 | Immediate field error for hours/minimum duration in form | D-263 | none | NOT STARTED | NOT TESTED | - |
| MKT-097 | Admin editor for weekly hours and affected-opportunity preview | D-236 items 31-39 | none | IN PROGRESS | NOT TESTED | No preview |
| MKT-098 | Date calendar: Persian-date closures, date hours, history; revalidation | D-266/D-267/TD-033 | none | NOT STARTED | NOT TESTED | - |
| MKT-099 | Authorized scheduling exception at approval | D-236 items 19-24/TD-033 | none | NOT STARTED | NOT TESTED | - |
| MKT-100 | Maintenance Mode: no new start, announcement, Super Admin only, history | D-204/D-280/TD-014 | none in services or admin | NOT STARTED | NOT TESTED | - |
| MKT-101 | Cancel starts inside or unreadable maintenance; preview affected; quota back | D-227/D-232/TD-023 | cause values only in publication-quota.ts | NOT STARTED | NOT TESTED | - |
| MKT-102 | Planned maintenance conflict detection and suggested window; refuse conflicting approval | D-236 items 40-48/D-261/D-280 | none | NOT STARTED | NOT TESTED | - |
| MKT-103 | Notifications for opportunity, ranking, closing, selection, obligations | PRD §10.3; J1/J3 | notification-service binds only sync alerts | NOT STARTED | NOT TESTED | No user notification of any marketplace event |
| MKT-104 | Audit Log records for publication, status changes and critical actions | publishing §3; D-072 | opportunity history tables, approvals; audit-service is main.ts plus bootstrap only | IN PROGRESS | NOT TESTED | No central audit record or fail-closed capture |
| MKT-105 | Admin supervision screens: approval queue, competitions, documents | admin-panel; J1 | admin/src/pages/marketplace/* | IN PROGRESS | BLOCKED | Queue/detail reads refused (opportunity:review, competition:monitor unwired) |
| MKT-106 | Main create/bid/confirm UI usable by users | J1-J3; D-195 | frontend components/market/*; lib/market/flag.ts | IMPLEMENTED | BLOCKED | Deliberately read-only; activation is an owner step |
| MKT-107 | End-to-end acceptance on a deployed server (opportunity to allocation to disclosure) | PRD §13; coordination 5.3 step 9 | none recorded | NOT STARTED | BLOCKED | Signed-in behaviour NOT TESTED in every release |

## Finance

| ID | Requirement (short) | Source | Evidence | Stage | Live evidence | Gap |
|---|---|---|---|---|---|---|
| FIN-001 | Separate fee invoice per liable party, unique (allocation, party) | fees §2; D-109 | CS src/competition/closure.ts createAllocation; V2__competition_domain.sql; test allocation "one invoice per liable party" | IMPLEMENTED | NOT TESTED | Issued at provisional allocation (see FIN-014); issuance off by default |
| FIN-002 | Invoice and debt created together at establishment from a waiting obligation; provisional shows nothing owed | fees §4; D-282, D-288, D-326, TD-040, TD-043 | CS closure.ts (obligation at selection), invoice-issuance.ts `issueEstablishedInvoices`, result-confirmation.ts, V20; invoice-issuance.test.ts | IMPLEMENTED | NOT TESTED | CI tests only. Issuance control and confirmation switch are off; enabling issuance is still refused in code |
| FIN-003 | Fee = percentage of accepted quantity x winner's own price, exact decimals | fees §3; D-042, D-044 | closure.ts; CS src/domain/decimal.ts; allocation tests | IMPLEMENTED | NOT TESTED | None found |
| FIN-004 | One half-up rounding to whole IRR on the final line | D-035; fx §7 | closure.ts feeAmountIrr; unit domain "fee D-035" | IMPLEMENTED | NOT TESTED | None found |
| FIN-005 | Global Fixed/Tiered model, default Fixed 1.0%, same for both sides, versioned publication | D-027, D-040, D-046, D-048 | CFG src/config/registry.ts fees.tariff_model, fees.fixed_percent; CFG tests | IMPLEMENTED | NOT TESTED | Per registry, values apply only after maker-checker publication; publication on a host not recorded |
| FIN-006 | Fee conditions bound at publication, unchanged by later config | D-155 | OS src/opportunity/fee-conditions.ts; OS V8; lifecycle test "fee conditions D-155" | IMPLEMENTED | NOT TESTED | Binds a signature deadline withdrawn by D-288; does not bind a payment deadline |
| FIN-007 | Fee terms and payment deadline visible to liable parties before the competition | fees §4; D-033 | OS model.ts opportunityView returns feeConditions (API) | IN PROGRESS | NOT TESTED | No Main screen renders fee terms; payment deadline absent from the conditions |
| FIN-008 | Tiered schedule and window configurable; schedule boundaries (lower-exclusive, upper-inclusive); whole-basis rate | D-041, D-043, D-047, D-159, D-170 | registry.ts fees.tiered_*; CS src/domain/tiered.ts; unit tiered.test.ts; Admin ConfigScreen.tsx | IMPLEMENTED | NOT TESTED | Not activated: TIERED_PREREQUISITES_MET=false |
| FIN-009 | Settled-volume ledger: Closed-allocated and own invoice settled; per trading party, IRR, both roles | D-028, D-167, D-172 | CS src/competition/volume-ledger.ts; V9; volume-ledger.test.ts "ledger D-167" | IMPLEMENTED | BLOCKED | No payment event can reach it (FIN-031, FIN-033); not activated |
| FIN-010 | Tier uses prior settled volume only; complete Tehran calendar days | D-029, D-166 | volume-ledger.ts determineTiers; tests "window D-166" | IMPLEMENTED | BLOCKED | Not activated |
| FIN-011 | Party sees its current tier on the dashboard | D-029; fees §3 | none found in frontend or public API | NOT STARTED | NOT TESTED | No read and no screen |
| FIN-012 | Historical volume import only after reconciliation, dry run, approval; missing ledger is not zero | D-169 | volume-ledger.ts planHistoricalImport/executeHistoricalImport; CS src/tools/volume-ledger.ts; test "history D-169" | IMPLEMENTED | BLOCKED | Import not approved or run |
| FIN-013 | Missing/incomplete fee conditions or tariff holds allocation; never a substituted rate | D-155, D-159 | closure.ts holds and resume job; test "hold instead of guessing" | IMPLEMENTED | NOT TESTED | No finance alert or Admin view for held competitions (FIN-049) |
| FIN-014 | Debt recorded automatically, once, per party when the platform discloses counterparties | D-288, TD-049; fees §10 | invoice.debt_posted_at column (V2) is never written; no disclosure event or consumer; KS has no disclosure code | NOT STARTED | NOT TESTED | No debt is ever posted; immediate debt recognition does not exist |
| FIN-015 | fee.debt_posted / fee.debt_closed events, idempotent, carrying due time; withdrawal republishes | TD-039, TD-048, D-289; trading-party-identity §4.3 | reader: IS fee-debt.ts, fee-debt.worker.ts (switched off); publisher: only fee.invoice_settlement_changed (volume-ledger.ts) | IN PROGRESS | fee-debt.test.ts (reader) | Publisher and its snapshot not built |
| FIN-016 | Each debt has its own 72h period from establishment | D-033, D-283, D-289 | none | NOT STARTED | NOT TESTED | No due date field, computation or storage |
| FIN-017 | Payment deadline duration configurable in Admin, global or per category | D-033; admin-panel §6 | registry.ts has no payment-deadline key | NOT STARTED | NOT TESTED | Fees §4 requires it set before go-live |
| FIN-018 | Fee payment reminders and overdue status display | D-033; notifications.md | no fee event consumer or template in notification-service | NOT STARTED | NOT TESTED | No reminders, no overdue state |
| FIN-019 | Overdue debt bars new participant and organizer activity; no bar inside 72h; lifts when all overdue settled | D-017, D-289 | IS participation-context.service.ts gives FEE_DEBT_OVERDUE / FEE_DEBT_UNKNOWN; frontend restriction code "outstanding_debt" has no producer | IN PROGRESS | fee-debt.test.ts | The state is unknown until FIN-015 has a publisher; the blanket activation block stays |
| FIN-020 | Paying, viewing debts/invoices and existing obligations stay available while barred | D-289 | CS GET /api/v1/invoices not gated on participant.allowed (public.controller.ts) | IN PROGRESS | NOT TESTED | No payment or receipt path, no Main screen |
| FIN-021 | Fee deadline pause during organizer identity restriction; bar suspended | D-251, D-268, D-273 | none | NOT STARTED | NOT TESTED | Depends on FIN-016 and identity restriction states |
| FIN-022 | Standing undertaking accepted once, own one-time code, verified party | D-282, D-286, D-198 | IS src/undertaking/*; V14__undertaking.sql; frontend pages/account/undertaking.tsx; undertaking.test.ts | IN PROGRESS | BLOCKED | No production code sets the code sender |
| FIN-023 | Undertaking enforced as a condition of commercial activity | D-282 | participation context has no undertaking check | NOT STARTED | NOT TESTED | Acceptance gates nothing yet; a new version counts only after a material change (D-301) |
| FIN-024 | Invoice issuance control: Super Admin only, audited, fail-closed, obligations kept | D-205, TD-015 | CS invoice-issuance.ts; V13; invoice-issuance-internal.controller.ts; invoice-issuance.test.ts; zz-http "Super Admin only" | IMPLEMENTED | NOT TESTED | Enable refused by constant; command client configured on no host; not activated |
| FIN-025 | Admin screen for issuance control (fa/en, confirmation, history) | D-205 item 1 | none in admin/src/pages | NOT STARTED | NOT TESTED | Screen missing; permission key still "awaiting" |
| FIN-026 | Reconciliation invoices pending obligations once, original terms | D-205 item 5, TD-015 | none | NOT STARTED | NOT TESTED | Obligations accumulate with no path to an invoice |
| FIN-027 | Released allocation: no fee for either side before disclosure; cause recorded; items of the earlier rule marked for review | D-281, D-337 | CS release-cause.ts; V14, V20; release-cause-internal.controller.ts; release-cause.test.ts | IMPLEMENTED | NOT TESTED | CI tests only. Admin screen closed (UI-088). No system-fact source, no notice |
| FIN-028 | Unique immutable INV-<Solar year>-<seq> | D-180 | CS invoice-number.ts; V10; invoice-number.test.ts | IMPLEMENTED | NOT TESTED | Pre-numbering invoices undecided |
| FIN-029 | Issued financial records cannot be altered, deleted or truncated; runtime role restricted | D-109; FEE part M | CS V11; KS V4; restricted-role.test.ts | IMPLEMENTED | NOT TESTED | Blocks the pre-confirmation correction of FIN-047 |
| FIN-030 | Payer submits bank receipt image and transaction ID | fees §1, §6; TD-035 | KS src/payment/payment-receipt.ts; V5; payment-receipt.test.ts | IN PROGRESS | BLOCKED | Data layer only: no route, upload, storage, malware scan or UI |
| FIN-031 | Authorized confirmation after reconciliation; contract-service SoR; one per invoice; publishes payment.confirmed | D-005, D-063, D-110, D-176 | KS payment-confirmation.ts; V2; payment-confirmation.test.ts | IN PROGRESS | BLOCKED | No route or operator authorization; invoice read port fails closed; publisher off (not activated) |
| FIN-032 | payment:confirm grantable to finance/custom roles; no self-confirmation | D-005, D-056 | admin permission-registry.ts "payment:confirm" (no grant page) | IN PROGRESS | NOT TESTED | No grant interface or finance role model |
| FIN-033 | Invoice status follows payment events eventually, idempotent, order-safe | D-063, D-177 | volume-ledger.ts recordPaymentConfirmation / recomputeInvoiceSettlement; infra/financial-switches.ts | IMPLEMENTED | BLOCKED | Not activated; events parked while off; dedup TTL unapproved |
| FIN-034 | Future-dated payment rejected, no override | D-174 | payment-confirmation.ts PAYMENT_DATED_IN_FUTURE; KS and CS tests | IMPLEMENTED | BLOCKED | Command unreachable |
| FIN-035 | Append-only withdrawal of a confirmation by singleton Super Admin; status recomputed | D-168, D-175, D-177 | KS V3, withdrawal function; CS recordConfirmationWithdrawal; admin lib/finance-corrections.ts (always 503) | IN PROGRESS | BLOCKED | Command closed; no Admin screen |
| FIN-036 | Reconcile confirmations between contract and competition services; ledger reconciliation | FEE B.4; D-177 | CS payment-reconciliation.ts; KS payment-records.ts; fees-internal.controller.ts (always 503) | IN PROGRESS | BLOCKED | No service-to-service read; routes closed |
| FIN-037 | Payer invoice list and detail; confidential fields never sent | D-179 | CS invoice-reads.ts; public.controller.ts; test "invoice read D-179"; infra/kong/kong.yml /api/v1/invoices | IMPLEMENTED | NOT TESTED | Detail off (FINANCIAL_INVOICE_DETAIL_READ_ENABLED) |
| FIN-038 | Main screens: invoices, debt, due date, receipt, history, approved labels | D-179; main-menu M07 | none in frontend | NOT STARTED | NOT TESTED | Whole payer UI missing |
| FIN-039 | Admin finance workspaces: receipts, confirm, invoices, volume ledger | admin-panel §6; admin-menu finance routes | only admin/src/pages/api/finance/.../withdraw.ts | NOT STARTED | NOT TESTED | No finance page |
| FIN-040 | Admin read permissions invoice:view, payment_correction:view and Admin invoice visibility | D-179 | invoices in CS adminCompetitionDetail, refused for all (competition.view key unapproved) | NOT STARTED | NOT TESTED | Keys not registered; admin cannot see any invoice |
| FIN-041 | Online gateway disabled; manual bank transfer only | fees §1; prd §9.1 | no gateway code or flag found | IMPLEMENTED | NOT TESTED | "Feature flag" of fees §1 does not exist (absence only) |
| FIN-042 | Official receiving account shown/configured for transfer | fees §1; admin-menu open item 24 | none | NOT STARTED | NOT TESTED | Ownership and account data undefined |
| FIN-043 | No financial switch on without approval; releases refuse otherwise | D-213 | */infra/financial-switches.ts; docker-compose.dev.yml "false"; infra/security/check-financial-switches.py; release-readiness.sh and .test.sh; unit fee-correction-auth | IMPLEMENTED | NOT TESTED | Procedure documented (operations-runbooks); no recorded server result read |
| FIN-044 | Partial payment recorded as label, never clears debt | D-030 | status 'partially_paid' exists; nothing writes it | IN PROGRESS | NOT TESTED | No way for Finance to record the label |
| FIN-045 | No platform refunds; optional manual audit notes | D-031 | no refund path | IMPLEMENTED | NOT TESTED | Optional notes not built |
| FIN-046 | No waiver/write-off; debt clears only by full confirmation | D-032 | no waiver path; settlement derives from confirmations | IMPLEMENTED | NOT TESTED | D-281 closure of an obligation is the approved no-liability case |
| FIN-047 | Pre-confirmation correction of obvious calculation errors, with reason and audit | fees §10; D-032 | none; CS V11 forbids changing invoice amounts | NOT STARTED | NOT TESTED | Conflicts with V11 guard; "obvious error" undefined |
| FIN-048 | Outstanding debt does not block Closed, allocated | D-006 | closure.ts has no payment condition | IMPLEMENTED | NOT TESTED | None found |
| FIN-049 | Held finalization: alerts to super_admin/finance, visibility, escalation | D-036, D-078; FEE parts F, K | finalization_hold_reason and resume job only | NOT STARTED | NOT TESTED | No alert, no Admin view |
| FIN-050 | Non-IRR fee basis converted using rate fixed at competition end; one rate incl. reserves | D-016; fx §1, §3 | closure.ts holds "fee_fx_rate_unavailable" | NOT STARTED | NOT TESTED | No rate fix or store; a non-IRR competition can be published if allowlisted and is then held indefinitely |
| FIN-051 | Currency allowlist, always includes IRR; currency locked at publication | D-036 | registry.ts publishing.currency_allowlist; OS drafts.ts requireAllowedCurrency | IMPLEMENTED | NOT TESTED | Nothing keeps non-IRR out while FX is absent |
| FIN-052 | FX source integration, collection with audit, Average/Min/Max | D-036, D-037; fx §4 | none | NOT STARTED | NOT TESTED | Providers and credentials unchosen |
| FIN-053 | Rate validity: max age 15m, discrepancy 1.0% formula | D-093, D-099 | none | NOT STARTED | NOT TESTED | No code or settings |
| FIN-054 | Fallback/floor rate, 3,000,000 IRR baseline, auto-update and pin | D-036, D-078 | none | NOT STARTED | NOT TESTED | Currency pair/units of the baseline unverified (CFG proposal R9) |
| FIN-055 | FX hold resolution by fx:resolve_hold; valuation time unchanged | D-078; J8 | key in permission-registry.ts only | NOT STARTED | NOT TESTED | Key marked "active" with no command or screen |
| FIN-056 | FX correction workflow: reason, independent approval, original kept, non-retroactive | D-034; fx §6 | none (issued invoices are immutable by V11) | NOT STARTED | NOT TESTED | No workflow |
| FIN-057 | Append-only audit of financial actions (calculation, receipt review, confirmation, settlement) | fees §12; fx §9 | invoice_status_transition, issuance change history, receipt review history, withdrawal records; admin-audit on the withdraw route | IN PROGRESS | NOT TESTED | No finance audit view/export; receipt and confirmation commands not exposed so operator audit untested; no FX audit |
| FIN-058 | Fee and payment notifications (fee.invoice_issued, payment.confirmed, debt), identity masked | notifications.md; fees §6 | CS emits fee.invoice_issued; no consumer | NOT STARTED | NOT TESTED | No financial notice of any kind |
| FIN-059 | Finance Excel export with separate permissions, date filter, 10,000 rows, injection safety, audit | D-192 item 3; FEE part J; TD-038 | CS src/infra/xlsx-writer.ts; unit xlsx-writer.test.ts | IN PROGRESS | NOT TESTED | Writer only: no export route, permission, audit or screen |
| FIN-060 | Admin reports of calculated and collected fees; personal fee records; BI read-only | prd §10.2; admin-panel §8 | none | BLOCKED | NOT TESTED | Report definitions not specified (agent-coordination §5.2) |
| FIN-061 | Outage/stale config does not change frozen fee conditions at allocation | D-157 | allocation test "outage D-157" | IMPLEMENTED | NOT TESTED | None found |
| FIN-062 | No prepayment, deposit, caps, discounts, tax or late charges | D-026, D-044 | none present | IMPLEMENTED | NOT TESTED | Notification and admin texts not audited for deposit wording |

## Administration and platform

| ID | Requirement (short) | Source | Evidence | Stage | Live evidence | Gap |
|---|---|---|---|---|---|---|
| PLT-001 | Admin shell, grouped RTL navigation filtered by permission | admin-menu §1.3, §3.1 | A/components/AdminShell.tsx; A/lib/admin-nav.ts; admin-nav.test.cjs; admin-shell-behavior.test.cjs | IMPLEMENTED | NOT TESTED | Signed-in check not recorded |
| PLT-002 | Admin landing with waiting work | menu 3.1.1 | A/pages/index.tsx; components/dashboard/OperationalLanding.tsx | IMPLEMENTED | NOT TESTED | KPI widgets not defined |
| PLT-003 | Executive dashboards | menu 3.1.2; PRD §14 | none | NOT STARTED | NOT TESTED | KPI catalogue undefined (owner) |
| PLT-004 | Operational and management reports | menu 3.1.3; admin-panel §8 | none | NOT STARTED | NOT TESTED | Report figures undefined (coordination §5.2) |
| PLT-005 | Users and organizations directory, read-only, masked, permission-gated, audited | D-142; menu 3.2.1 | A/pages/identity/parties/*; A/lib/parties-*.ts; parties-directory.integration.test.cjs | IMPLEMENTED | NOT TESTED | - |
| PLT-006 | KYC/KYB queues, case view, request info, final decision | D-141, D-144; menu 3.2.2-3 | A/pages/identity/kyc/*; IS/kyc/kyc-command.controller.ts; kyc-review.integration.test.cjs | IMPLEMENTED | NOT TESTED | kyc:decide has no grant page (Super Admin only) |
| PLT-007 | Foreign identity and mobile review screens | D-124, D-209, D-210; menu 3.2.4-5 | IS/support.controller.ts (non-Iranian case API); no Admin screen | IN PROGRESS | NOT TESTED | No screen, permission keys not registered |
| PLT-008 | Manual legal, sanctions and ownership screening record | D-279 | none | NOT STARTED | NOT TESTED | - |
| PLT-009 | Authorized representative change review | menu 3.2.6 | none | NOT STARTED | NOT TESTED | - |
| PLT-010 | Document checklist configuration | menu 3.2.7 | none in A/pages | NOT STARTED | NOT TESTED | Document type lists not enumerated |
| PLT-011 | KYC SLA monitoring | menu 3.2.9 | none | NOT STARTED | NOT TESTED | No SLA values (owner) |
| PLT-012 | Support-assisted e-mail replacement | D-124; menu 3.2.10 | none | NOT STARTED | NOT TESTED | Key named in permission-matrix only |
| PLT-013 | Incomplete-registration deactivation | D-124; menu 3.2.11 | IS/support.service.ts (always refuses); A/pages/support/deactivate-incomplete.tsx; support.deactivation.test.ts | BLOCKED | NOT TESTED | Needs obligation/contract/finance history checks and a key |
| PLT-014 | Manual account restriction | menu 3.2.12; D-053 | none | NOT STARTED | NOT TESTED | - |
| PLT-015 | Identity revocation and passport expiry: states, restrictions, reminders, review actions | D-221, D-222, D-229, D-239 | none found in Admin or notification code | NOT STARTED | NOT TESTED | Revocation permission key is the owner's |
| PLT-016 | Finnotech credential and service settings (write-only, history, rollback) | D-139; admin-panel §8 | A/pages/system/external-services/finnotech.tsx; A/pages/api/system/finnotech/*; finnotech-*.test.cjs | IMPLEMENTED | NOT TESTED | No live provider call |
| PLT-017 | Catalogue, units, specification templates, publish by second author, unique products | D-149, D-150, D-234 | A/pages/marketplace/catalog/*; services/opportunity-service/src/catalog/*; catalog.test.ts | IMPLEMENTED | NOT TESTED | D-193/D-199 Super Admin self-publish unconfirmed |
| PLT-018 | Opportunity supervision and publication approve/reject in Admin | D-018, D-019, D-191, D-218; menu 3.3.1-2 | A/pages/marketplace/opportunities/*; A/lib/market-admin-policy.ts (no approved key); permission-registry.ts (awaiting) | BLOCKED | SIMULATED | Refused for everyone, Super Admin included; not in navigation. No opportunity can be approved. Waits for operator-person link |
| PLT-019 | Competition monitoring, read-only, no identities | D-192 | A/pages/marketplace/competitions/*; registry competition:monitor awaiting | IN PROGRESS | NOT TESTED | Refused; response must drop identities |
| PLT-020 | Offer invalidation disabled for everyone | D-192 | permission-registry.ts (disabled); admin-rbac-effective.test.cjs | IMPLEMENTED | SIMULATED | - |
| PLT-021 | Administrative cancellation with reason | D-075 | A/pages/api/marketplace/opportunities/[id]/cancel.ts; opportunity-service lifecycle.ts | IN PROGRESS | SIMULATED | API open to Super Admin; screen sits on a page gated by closed review command; no grant page |
| PLT-022 | Opportunity document review | D-149 | A/pages/api/marketplace/documents/*; documents.test.ts | IN PROGRESS | MOCK | No reachable screen (T14 E.2); storage and scanner not provisioned |
| PLT-023 | Under Review clearance and self-cancel counter reset | D-079, D-081 | keys registered; no screen or route found | NOT STARTED | NOT TESTED | - |
| PLT-024 | Receipt reconciliation queue and payment confirm/reject screen | D-005; menu 3.4.1-2 | contract-service/src/payment/payment-receipt.ts, payment-confirmation.ts; no Admin screen | IN PROGRESS | NOT TESTED | No screen; payment:confirm not grantable; switches off |
| PLT-025 | Payment confirmation withdrawal by Super Admin | D-168, D-175 | A/pages/api/finance/payment-confirmations/withdraw.ts; finance-corrections-policy.test.cjs | IN PROGRESS | SIMULATED | API only, no screen |
| PLT-026 | Invoice, correction and held-competition views; bounded exports | D-179, D-185, D-192 | contract-service payment-records.ts; competition-service xlsx-writer.ts; keys not registered | IN PROGRESS | NOT TESTED | No Admin screen, keys unregistered |
| PLT-027 | Invoice issuance control (Super Admin, default off) | D-205 | competition-service/src/competition/invoice-issuance.ts; invoice-issuance.test.ts | IN PROGRESS | SIMULATED | No Admin screen; key awaiting |
| PLT-028 | Released-allocation cause review queue | D-281 | competition-service release-cause.ts, V14; release-cause.test.ts | IN PROGRESS | SIMULATED | No screen, configured on no host |
| PLT-029 | Tariff, currency, fee parameters editable | D-159, D-170 | CS/config/registry.ts; A/components/config/ConfigScreen.tsx; registry.test.ts | IMPLEMENTED | NOT TESTED | - |
| PLT-030 | Volume ledger and tier inspection screen | menu 3.4.5 | competition-service volume-ledger.ts, tools; no screen | NOT STARTED | NOT TESTED | Screen absent |
| PLT-031 | FX sources, fallback, pin, thresholds, hold resolution and corrections | D-036, D-037, D-078, D-093 | none found | NOT STARTED | NOT TESTED | IRR-only publication today (D-158) |
| PLT-032 | Commitment oversight and external contract tracking screens | menu 3.5.1, 3.5.5 | none | NOT STARTED | NOT TESTED | Contract tracking details undefined |
| PLT-033 | Undertaking texts: fa/en editing, versioning, approval, publication, acceptance history in Admin | D-277 | IS/undertaking/*; frontend/src/pages/account/undertaking.tsx; no Admin screen | IN PROGRESS | NOT TESTED | No Admin management screen; wording needs legal review |
| PLT-034 | Operational configuration: draft, approve, publish, versions, audit, sync status | D-057, D-103, D-104, D-153, D-154 | A/pages/system/configuration; A/pages/api/config/*; CS/*; config-admin-policy.test.cjs; store.test.ts | IMPLEMENTED | NOT TESTED | No publication recorded |
| PLT-035 | Super Admin may approve and publish own configuration; configurable approval workflows | D-193, D-199, TD-007 | A/lib/config-admin-policy.ts (author may not decide); CS/config/store.ts (SELF_APPROVAL_REJECTED) | NOT STARTED | NOT TESTED | Code still enforces two persons for all; no workflow policy |
| PLT-036 | First operational publication (20 mandatory values, all approved) | D-158, D-186; CFG-first-publication | registry holds them | BLOCKED | NOT TESTED | Depends on PLT-035 or a second real operator; consumers refuse until published |
| PLT-037 | Configuration rollback and concurrent publish | D-193 item 4; admin-panel §10 | version checks in CS/config/store.ts | IN PROGRESS | NOT TESTED | No controlled rollback action |
| PLT-038 | Daily limit, lead time, duration, approver count, penalty, deadlines configurable | D-022, D-049-051, D-158, D-218 | CS/config/registry.ts; opportunity-service config-sync.ts | IMPLEMENTED | NOT TESTED | Self-cancel threshold and reserve policy view absent |
| PLT-039 | Weekly competition operating hours editable and enforced | D-236, D-262, D-263 | registry competition.operating_hours_weekly; packages/shared/src/operating-hours.ts; operating-hours.test.cjs | IN PROGRESS | NOT TESTED | Editor built; server enforcement on schedules not confirmed |
| PLT-040 | Calendar dates, holidays, change preview | D-264, D-266, D-267 | none | NOT STARTED | NOT TESTED | - |
| PLT-041 | Retention periods per document category (deletion disabled) | D-278 | registry retention.* keys | IMPLEMENTED | NOT TESTED | Periods await legal review; recorded as not deployed |
| PLT-042 | Legal holds | D-278, TD-037 | none | NOT STARTED | NOT TESTED | Grants are the owner's |
| PLT-043 | Maintenance mode, announcement, conflict preview, emergency, deadline pause | D-204, D-227, D-232, D-261, D-280 | quota cause values only (publication-quota.ts); registry system:maintenance awaiting | NOT STARTED | NOT TESTED | - |
| PLT-045 | Singleton Super Admin: forced password change, TOTP, login throttle | D-130 | A/pages/login/*, setup/*; admin-auth-policy.test.cjs; infra/scripts/admin-first-super-admin.sh | IMPLEMENTED | REAL | Tracked outside this document |
| PLT-046 | Server-operated Super Admin recovery | D-131; runbook §5 | scripts/admin-recover.mjs, admin-super-admin-recover.sh | IMPLEMENTED | NOT TESTED | - |
| PLT-047 | Separate Admin IdP, database, domain; main tokens invalid | D-054-060 | docker-compose.dev.yml; A/middleware.ts; infra/nginx/admin-* | IMPLEMENTED | NOT TESTED | Live acceptance of isolation not recorded |
| PLT-048 | Verifiable operator identity on Admin commands, one-way signing keys | D-161, D-163 | packages/shared/src/admin-command.ts; admin-command.test.cjs; CI job admin-operator-contract | IMPLEMENTED | SIMULATED | No real-operator acceptance |
| PLT-049 | Operator sign-in for non-Super-Admin accounts | D-164 | A/lib/admin-principal.ts; admin-operator-sign-in.integration.test.cjs | IMPLEMENTED | SIMULATED | - |
| PLT-050 | Operator account lifecycle: create, deactivate, offboard in Admin | D-185, D-197; admin-operator-lifecycle | admin_operator_account table only; no screen | IN PROGRESS | NOT TESTED | No way in the Panel to create a second operator |
| PLT-051 | Operator to natural person link and D-056 mutual exclusion | D-056, D-165 | admin_operator_identity table; IS/participation/identity-resolution.ts | IN PROGRESS | NOT TESTED | Blocks approve/reject; COI clearance absent |
| PLT-052 | Central permission registry, default deny, no auto grants | D-189, D-191 | A/lib/permission-registry.ts, admin-rbac.ts; admin-rbac-effective.test.cjs | IMPLEMENTED | NOT TESTED | - |
| PLT-053 | Grant and revoke permissions in Panel, audited | D-129, D-133 | A/pages/security/permissions.tsx; A/pages/api/rbac/grants.ts | IMPLEMENTED | NOT TESTED | Several approved keys lack a grant interface |
| PLT-054 | Dynamic roles: create, edit, deactivate, assign, effective-permission preview, history | D-185, D-190 | none | NOT STARTED | NOT TESTED | - |
| PLT-055 | Communication and support keys grantable | D-173 | registry (COMMUNICATION_GRANTS_ENABLED) | IMPLEMENTED | NOT TESTED | Grants off until acceptance (owner switch) |
| PLT-056 | Main-user dynamic access-policy management | D-138; access-policy-management | none | NOT STARTED | NOT TESTED | Not an MVP deliverable; blocked cells and proposals open |
| PLT-057 | Audit of Admin actions, append-only | audit-log §2, §8 | infra/postgres/admin-schema.sql triggers; A/lib/admin-audit.ts; CI append-only step | IMPLEMENTED | SIMULATED | Schema fields of D-107 not all confirmed |
| PLT-059 | Business, financial and identity events audited with durable capture, fail-closed | D-072, D-083, D-117 | opportunity_state_history, catalog_audit, communication_audit, customer_ticket_history, verification_decision_audit | IN PROGRESS | NOT TESTED | Coverage map: audit-log.md §12; no central capture; PRD §13.11 not demonstrable |
| PLT-060 | Audit search, export (CSV/JSON/PDF/Excel), permissions | D-071 | admin /audit/search with /api/audit/search (records of the Admin Panel); config audit view | IN PROGRESS | NOT TESTED | Search over PG-admin only; export and the records of the services follow (audit-log.md §12.4) |
| PLT-061 | One-year retention then encrypted cold archive, retrieval | D-100, D-101 | none | NOT STARTED | NOT TESTED | - |
| PLT-063 | SMTP settings, write-only secret in Vault, test send | D-122, D-128, D-129 | A/pages/communications/providers/smtp.tsx; A/lib/vault-smtp.ts; admin-smtp-policy.test.cjs; vault-smtp-lab.yml | IMPLEMENTED | NOT TESTED | No dated acceptance in the documents reviewed |
| PLT-064 | Registration e-mail delivery report, 180-day cleanup | D-133 | A/pages/communications/registration-email-delivery.tsx; IS/registration-email-delivery*.ts and tests | IMPLEMENTED | NOT TESTED | - |
| PLT-065 | Message templates: draft, publish, preview, history, restore | D-173, D-200; T15 | A/pages/communications/message-templates.tsx; NS/admin/templates.ts; policies.test.ts | IMPLEMENTED | SIMULATED | Publication switch off except in stage file |
| PLT-066 | SMS providers (Magfa default), credentials, balance, test send | D-139 amendments | A/pages/communications/sms-providers.tsx; NS/delivery/magfa.ts; sms-test.test.ts | IMPLEMENTED | MOCK | Magfa never called live |
| PLT-067 | Recipients, groups, verification and routing screens | D-178; T15 §2 | NS API; A/components/communications/settings.tsx used only by admin/design-review | IN PROGRESS | SIMULATED | No live Admin page |
| PLT-068 | Delivery monitoring, incidents and overview screens | D-173; notifications §9 | NS/admin/monitoring.ts; components/communications/operations.tsx (design-review only) | IN PROGRESS | SIMULATED | No live Admin page |
| PLT-069 | Manual resend | D-173 | route and key exist | BLOCKED | NOT TESTED | No approved retry policy (owner) |
| PLT-070 | Operational alerts (config sync, outage, reminders, recovery, obsolete cancel) | D-157, D-171, D-178 | NS/alerts/*; alerts.test.ts; consumer.test.ts | IMPLEMENTED | SIMULATED | Sending off; recipients not assigned |
| PLT-071 | Delivery retries max 5 / 24h TTL, no failover, dedupe | D-077, D-094 | NS/delivery/dispatcher.ts; policies.test.ts | IMPLEMENTED | SIMULATED | Admin override of values not exposed |
| PLT-072 | Critical vs non-critical classes, quiet hours, channel mapping configurable | D-080, D-095, D-096 | routes API only | IN PROGRESS | NOT TESTED | No quiet-hours implementation confirmed; no screen |
| PLT-073 | Marketplace event notices to users (selection, deadlines, closing, fees, cancellation) | notifications §3-5; TD-036; PRD §13 | NS has no marketplace event templates confirmed | NOT STARTED | NOT TESTED | No marketplace event templates or consumer |
| PLT-074 | Identity and opportunity notices, passport reminders, bilingual, configurable | D-230 | none | NOT STARTED | NOT TESTED | T15 records "nothing built" |
| PLT-075 | Approver reminder and closing-proximity timers | D-021; menu 3.6.5-6 | none found | NOT STARTED | NOT TESTED | Reminder clock start open |
| PLT-076 | Main in-app notification centre | D-173; T15 | frontend/src/pages/account/notifications.tsx; NS/center/inbox.ts; center.test.ts | IMPLEMENTED | SIMULATED | NOTIFICATION_CENTER_ENABLED off |
| PLT-077 | Access-code SMS sign-in delivery | coordination §5.2 | NS/delivery/access-code.ts; IS/sms/access-code-sms.ts; tests | IMPLEMENTED | SIMULATED | Enabled in stage file only; no live result recorded |
| PLT-078 | 180-day delivery and 2-year ticket retention cleanup | D-178; D-278 | NS/retention/retention.ts | IMPLEMENTED | SIMULATED | Off; ticket deletion closed in code |
| PLT-079 | Customer support tickets: conversation, reopen, organization visibility, attachments | D-178; readiness §6.7 | NS/support/*; NS/http/support.controller.ts; support.test.ts | IN PROGRESS | SIMULATED | No gateway route, switch off, no upload route, representation port answers no, scanner absent |
| PLT-080 | Main-app support page and navigation | main-menu M10 | SupportDesk.tsx not used by any page; registry marks deferred | IN PROGRESS | NOT TESTED | No page |
| PLT-081 | Admin support inbox, assignment, classification, reports | D-173 | NS admin API; components/communications/support.tsx (design-review only) | IN PROGRESS | SIMULATED | No live Admin page |
| PLT-082 | Support SLA, hours, holidays, escalation, versioned two-person publish | TD-001; T15 §3 | NS/support/policy.ts, calendar.ts, escalation.ts; support-policy.test.ts | IN PROGRESS | SIMULATED | No live screen; escalation messages have no approved text |
| PLT-083 | Identity discrepancy ticket queue | admin-panel §3 | A/pages/support/tickets.tsx; A/pages/api/support/[...path].ts | IMPLEMENTED | NOT TESTED | Super Admin only; not in navigation |
| PLT-084 | Pre-release encrypted backup with restore drill | runbook §1.15; D-187 | infra/scripts/predeploy-backup.sh; deploy-vps.yml; CI network-backup-drill | IMPLEMENTED | NOT TESTED | Result of a deployed run not recorded in documents |
| PLT-086 | Complete recovery set (databases, files, Vault, settings) | D-187; backup-restore-design | infra/scripts/recovery-set.sh, recovery-set.test.sh | IN PROGRESS | SIMULATED | Nothing calls it |
| PLT-087 | Backup management in Admin Panel, remote SFTP/FTPS, alerts | D-187, D-194 | none | NOT STARTED | NOT TESTED | Keys named, not registered |
| PLT-088 | Independent backup server and real recovery proof | readiness §6.6 | none | BLOCKED | BLOCKED | Owner provides server before production |
| PLT-089 | PostgreSQL image pins and upgrade gate | D-132; runbook §2.2a | infra/scripts/postgres-upgrade-gate.py and test | IMPLEMENTED | REAL (read-only run on shared servers, 2026-12-23) | Move to target image needs authorization |
| PLT-090 | Manual gated deployment: main SHA, CI, D-132, environment check | agent §11.7; architecture §9.2 | .github/workflows/deploy-vps.yml; release-readiness.sh; postdeploy-verify.sh | IMPLEMENTED | REAL (Test/Stage installations recorded, D-275) | - |
| PLT-091 | Test/Stage environment isolated | D-271, D-275 | docker-compose.stage.yml; compose-files.sh; linux-bootstrap.sh | IMPLEMENTED | REAL (installation only, D-275) | Signed-in acceptance not done |
| PLT-092 | Production environment, availability targets | architecture §11.4 | docker-compose.prod.yml | BLOCKED | BLOCKED | Owner approval, legal and provider readiness |
| PLT-093 | Stage-to-prod promotion | runbook §4.2 | deploy-vps targets development and stage only | NOT STARTED | NOT TESTED | - |
| PLT-094 | CI: builds, tests, contract checks | architecture §9.1, §15.1 | .github/workflows/ci.yml | IMPLEMENTED | SIMULATED | No coverage map to PRD §13 |
| PLT-095 | Dependency and image scanning, weekly, blocking | D-132; runbook §6 | dependency-security.yml; vault-d132-monitor.yml | IMPLEMENTED | NOT TESTED | - |
| PLT-096 | TLS at the public edge, security headers, certificate renewal | architecture §8.1, §11.5 | infra/nginx/*; certbot-renewal.sh and test | IMPLEMENTED | NOT TESTED | - |
| PLT-097 | Remaining transport and gateway controls of architecture §8.1 | architecture §8.1 | infra/kong/kong.yml; Compose files | IN PROGRESS | NOT TESTED | Detail withheld from this table (public repository) |
| PLT-098 | Data-layer least privilege and secret handling per §8.2, §8.4 | architecture §8 | platform-least-privilege.md (PROPOSED) | IN PROGRESS | NOT TESTED | See that document; detail not repeated here |
| PLT-099 | Secure uploads with malware scan and private storage | PRD §12; D-148 | packages/shared/src/antivirus.ts, object-storage.ts; upload limit in kong.yml | BLOCKED | BLOCKED | Scanner and storage identities not provisioned |
| PLT-100 | OWASP ASVS Level 2 assessment | PRD §12 | none | NOT STARTED | NOT TESTED | No assessment record found |
| PLT-101 | Secret scanning and push protection | D-184 | GitHub settings (recorded read back) | IMPLEMENTED | NOT TESTED | Not a server check |
| PLT-102 | Repository private before launch | D-183 | readiness §6.6 unchecked | NOT STARTED | NOT TESTED | Owner gate |
| PLT-103 | Persian primary and English, RTL/LTR (Main) | PRD §12 | frontend/public/locales/{fa,en}; CI ltr-field-regressions | IMPLEMENTED | NOT TESTED | - |
| PLT-104 | Persian-only RTL Admin Panel | D-160 | A/pages/_document.tsx (fa, rtl); config-i18n.ts carries both languages | IMPLEMENTED | NOT TESTED | - |
| PLT-105 | Browsers Chrome, Edge, Firefox, Safari; three sizes; keyboard and contrast | D-211 | infra/scripts/ux-audit.mjs (Chromium only); ux-audit.yml | IN PROGRESS | SIMULATED | Firefox and Safari not covered |
| PLT-106 | UTC storage, Asia/Tehran display | PRD §12 | A/lib/admin-date.ts; frontend/src/lib/date | IMPLEMENTED | SIMULATED | - |
| PLT-107 | Health checks, structured logs with trace id | architecture §9.3, §6 | packages/shared/src/health.ts, logging.ts; kong correlation-id | IMPLEMENTED | NOT TESTED | - |
| PLT-108 | OpenAPI documentation of APIs | architecture §10 | packages/shared/src/openapi.ts | IMPLEMENTED | NOT TESTED | Contract alignment not audited |
| PLT-109 | Queue classes, dead-letter replay, accumulation alerts | D-208, TD-017 | durable queues, DLQ, packages/shared/src/keep-consumer.ts; runbook §3.4 | IN PROGRESS | SIMULATED | Tracked outside this document |
| PLT-110 | End-to-end journey and the twelve acceptance demonstrations | PRD §13 | coordination §5.1 stage 4 | BLOCKED | NOT TESTED | PLT-018, PLT-036, identity and payment gaps |

## User interface

| ID | Requirement | Source | Evidence | Stage | Live evidence | Gap |
|---|---|---|---|---|---|---|
| UI-001 | Homepage at / (fa) and /en, no redirect to sign-in | public-homepage §1 | frontend/src/pages/index.tsx | IMPLEMENTED | REAL (signed out): both opened, lang/dir right | - |
| UI-002 | Sections about, walkthrough, why, FAQ; hero links open the matching sample tab | public-homepage §2 | components/home/HomePage.tsx, ProductWalkthrough.tsx | IMPLEMENTED | REAL (signed out): all anchors present; tender link selects the tender tab | - |
| UI-003 | Walkthrough starts in view, pauses off-screen and on hover, static under reduced motion | public-homepage §2 | ProductWalkthrough.tsx | IMPLEMENTED | Tab choice REAL; motion, hover and reduced motion NOT TESTED live | No recorded check of the playback rules on this release |
| UI-004 | Copy states the broker role and the auction/tender roles | public-homepage §2 | locales home.json | IMPLEMENTED | REAL (signed out) | - |
| UI-005 | Copy follows the latest decisions (D-288: disclosure establishes, no signature or fee prerequisite) | D-288; public-homepage §2 | home.json why4Body | IN PROGRESS | REAL (signed out): outdated text is live | fa and en say that disclosure follows commitment and fee prerequisites. Text PR needed (UI-034) |
| UI-006 | No 'first in Iran' claim | public-homepage §3 | not in home.json | IMPLEMENTED | NOT TESTED as a live text search | - |
| UI-007 | Photo credits and licences in the footer | public-homepage §5 | HomePage.tsx PHOTO_CREDITS | IMPLEMENTED | REAL (signed out): credits shown | - |
| UI-008 | Assets from the own origin only | public-homepage §§4, 6 | public/marketing, public/brand | IMPLEMENTED | REAL (signed out): one host only, no broken picture | - |
| UI-009 | Absolute canonical and Open Graph address (optional) | public-homepage §4 | HomePage.tsx, NEXT_PUBLIC_SITE_ORIGIN | IN PROGRESS | REAL (signed out): no canonical link served | Origin not set in the build; no og:image although the card type is a large picture; no language alternates. robots.txt closes the stage to crawlers, which is right for a stage |
| UI-010 | Demo aligned with the real opportunity pages | public-homepage §8 (OPEN) | walkthroughModel.ts has its own chrome | NOT STARTED | NOT TESTED | Market pages now exist read-only; needs their approved design as reference, then both languages |
| UI-011 | One registry feeds sidebar, drawer, breadcrumbs and search | main-menu §2 | lib/navigation/registry.ts | IMPLEMENTED | SIMULATED; live NOT TESTED | - |
| UI-012 | M01 Dashboard | main-menu §3, §5.1 | pages/dashboard.tsx, DashboardHome.tsx | IMPLEMENTED | SIMULATED; live NOT TESTED (redirect without a session REAL) | - |
| UI-013 | Dashboard operational sections: summaries, priorities, recent opportunities, activity | main-menu §5.2 | liveDashboardContent() returns null for all of them | IN PROGRESS | SIMULATED; live NOT TESTED (review data only) | Components exist; no live data source is connected |
| UI-014 | Dashboard restriction notice with permitted remedies | main-menu §4; D-289 | restriction: null in liveDashboardContent() | IN PROGRESS | SIMULATED; live NOT TESTED | Never shown live; text must say overdue debt, not outstanding debt (D-289) |
| UI-015 | M02 Marketplace, read-only | main-menu M02; D-195 | pages/market/index.tsx, market/[id]/index.tsx | IMPLEMENTED | SIMULATED; live NOT TESTED | - |
| UI-016 | M03 My Opportunities, read-only | main-menu M03; D-195 | pages/opportunities/index.tsx, [id].tsx | IMPLEMENTED | SIMULATED; live NOT TESTED | - |
| UI-017 | M04 My Offers, read-only | main-menu M04; D-195 | pages/offers/index.tsx | IMPLEMENTED | SIMULATED; live NOT TESTED | - |
| UI-018 | M05 My Transactions | main-menu M05 | registry: deferred, no route | NOT STARTED | NOT TESTED | No page and no aggregate contract |
| UI-019 | M06 Commitments and contracts, standing and activity undertakings | main-menu M06; D-198, D-282 | registry: deferred; only /account/undertaking exists | IN PROGRESS | see UI-029 | No list of obligations, deadlines or disclosed counterparties; external contract tracking has no page |
| UI-020 | M07 Financial affairs: invoices, payments, receipts, debts | main-menu M07; D-029 | registry: deferred; finance views only in the design review | IN PROGRESS | SIMULATED; live NOT TESTED (review only) | Service has GET api/v1/invoices; no live page. Outstanding and overdue debt must be shown apart (D-289) |
| UI-021 | M08 Notification center | main-menu M08 | pages/account/notifications.tsx | IN PROGRESS | SIMULATED; live NOT TESTED (redirect without a session REAL) | No menu entry or header shortcut; the service answers 404 while NOTIFICATION_CENTER_ENABLED is not true |
| UI-022 | M09 Verification status | main-menu M09 | pages/verification.tsx | IMPLEMENTED | SIMULATED; live NOT TESTED (redirect without a session REAL) | - |
| UI-023 | M09 Security: sessions, end one or all others | main-menu M09; auth §14.1 | pages/account/security.tsx | IMPLEMENTED | SIMULATED; live NOT TESTED (redirect without a session REAL) | Audit covers only the signed-out visit of this page |
| UI-024 | M09 Account and contact details, profile | main-menu M09 | registry: deferred | NOT STARTED | NOT TESTED | No page; display-name policy open |
| UI-025 | M09 Organization, representative and authority | main-menu M09; D-201 | registry: deferred | NOT STARTED | NOT TESTED | No page; representative replacement (TD-012) has no screen |
| UI-026 | M10 Help and support for signed-in users | main-menu M10 | components/communications/SupportDesk.tsx, used in the review only | IN PROGRESS | SIMULATED; live NOT TESTED (review only) | No page; Kong has no route for /api/v1/support-tickets |
| UI-027 | Drawer, command search, compact sidebar, focus handling | main-menu §6; design-system §10.1 | components/shell/* | IMPLEMENTED | SIMULATED; live NOT TESTED | - |
| UI-028 | Isolated visual review, never in production | main-menu §7 | frontend/design-review; job production-isolation | IMPLEMENTED | CI: green on f153cd94 | - |
| UI-029 | Platform-fee undertaking page | D-198, D-282 | pages/account/undertaking.tsx | IMPLEMENTED | SIMULATED; live NOT TESTED (redirect and 401 without a session REAL) | No undertaking version is published, so only the empty state can appear. No menu entry; linked from /verification only |
| UI-030 | Create, edit and submit an opportunity | user-journeys J1 | OpportunityForm.tsx, pages/opportunities/new.tsx | BLOCKED | SIMULATED in a preview build; live answers 404 by design | Commands closed for every account (D-195); activation is the owner's |
| UI-031 | Organizer sees the rejection reason | D-019; J1 | queries.ts lastRejection; organizer detail page | IMPLEMENTED | SIMULATED; live NOT TESTED | The draft form that the list opens did not show it: PR 162 |
| UI-032 | Offer, amendment, withdrawal, automatic bidding, live ranking | J2 | CompetitionWorkspace.tsx | BLOCKED | SIMULATED in a preview build | Closed by D-195 and CLOSED_FOR_EVERYONE |
| UI-033 | Winner confirms the allocation; no decline action (D-322) | J3, J4 | lib/market/api.ts confirm, MyLists.tsx | BLOCKED | SIMULATED in a preview build | Closed by D-195 |
| UI-034 | Texts without a transaction signature; debt restricts only when overdue | D-288, D-289 | market.json (signatureDeadline, provisionalNote, awaitingSignature, toSign, provisional), dashboard.json, home.json, Admin competitions/[id].tsx | IN PROGRESS | Outdated homepage text REAL; others NOT TESTED | About ten texts per language still speak of signing. My next small PR; not blocked |
| UI-035 | Counterparty information after disclosure | J4; D-288 | no page | NOT STARTED | NOT TESTED | Needs the disclosure contract first |
| UI-036 | Fee debt, 72-hour deadline, payment and receipt | J5; D-289 | no live page | NOT STARTED | NOT TESTED | With UI-020 |
| UI-037 | Reserve progression shown to the next participant | J6 | no page of its own | NOT STARTED | NOT TESTED | - |
| UI-038 | Organizer cancels an opportunity | J7 | api.ts cancel, OpportunityDetail.tsx | BLOCKED | SIMULATED in a preview build | Closed by D-195 |
| UI-039 | Reasons for refused schedules (operating hours, end after delivery start) | D-236, D-262, D-263 | texts in `schedule-refusal.ts` and `market-admin-labels.ts`; the check of the hours is PR 121 (draft) | IN PROGRESS | NOT TESTED | The hours are refused only once PR 121 is merged; it waits for published hours |
| UI-040 | Producer and delivery place shown only to the holder of a final allocation | D-151 | MarketParts / OpportunityDetail | BLOCKED | NOT TESTED | Cannot be seen before a real allocation exists |
| UI-041 | RA1 Iranian individual registration | RA1; auth §§2.2, 4 | RegisterWizard.tsx | IMPLEMENTED | Form opens REAL; submission NOT TESTED on this stage | - |
| UI-042 | RA2 Non-Iranian registration | RA2; D-209 | RegisterWizard.tsx | IMPLEMENTED | Form opens REAL; submission NOT TESTED | - |
| UI-043 | RA2 Passport review: country, number, image, birth date, validity | RA2 step 3; D-209 item 3 | VerificationJourney.tsx passport step | IN PROGRESS | SIMULATED; live NOT TESTED | The step asks for name, nationality, birth date, country, number and validity, but for no passport image. Optional foreign-national code (D-220) also missing |
| UI-044 | RA3 Company registration | RA3; D-123 | RegisterWizard.tsx | IMPLEMENTED | Form opens REAL; submission NOT TESTED | - |
| UI-045 | RA3 Company, CEO and authority verification | RA3 step 3; auth §11 | VerificationJourney.tsx company step | IN PROGRESS | SIMULATED; live NOT TESTED | An Iranian company enters its ID and the CEO code. A foreign company (D-209 item 3) has its own steps (ForeignCompanyPanel.tsx) with one file each; files closed without a virus scanner |
| UI-046 | Terms can be read before acceptance | auth §2.5; RA1 step 1 | RegisterWizard.tsx; F/lib/legal/useLegalDocuments.ts; LegalPage.tsx; legal.render.test; ux-audit legal-*, register-closed, register-legal-* | IN PROGRESS | NOT TESTED | The pages /privacy and /terms, their links and new registrations stay closed until both of the owner's approved texts are published (OD-124) |
| UI-047 | RA4 Sign-in with password and code | RA4 | Keycloak theme hamsu, pages/auth/login.tsx | IMPLEMENTED | Pages REAL in fa and en; full sign-in NOT TESTED on this release | - |
| UI-048 | RA5 Change sign-in method, enroll TOTP in Main | RA5; auth §§6.2, 6.3 | no page, no command route | NOT STARTED | NOT TESTED | Service reads active_method only |
| UI-049 | RA6 Reset of the authentication method | RA6; auth §6.4 | no page, no route | NOT STARTED | NOT TESTED | - |
| UI-050 | RA7 Password recovery by e-mail link | RA7; auth §7.2 | pages/auth/recover/password.tsx, complete.tsx | IMPLEMENTED | Form opens REAL. The mail and its link were confirmed by the owner on the France server in an earlier release; Iran NOT TESTED | - |
| UI-051 | RA7 Forgotten sign-in e-mail | RA7; auth §7.1 | pages/auth/recover/username.tsx | IN PROGRESS | Page opens REAL | The service answers 'SMS deferred'; no SMS is sent (recovery.service.ts:304) |
| UI-052 | RA8, RA10 Support request without a session | RA8, RA10; auth §6.5 | pages/auth/support.tsx | IN PROGRESS | Page opens REAL | A notice only: no request can be made from it |
| UI-053 | RA9 Mobile ownership (Shahkar) | RA9 step 1 | VerificationJourney.tsx | IMPLEMENTED | SIMULATED | Tracked outside this document |
| UI-054 | RA9 SMS code to the matched line | RA9 step 2 | VerificationJourney.tsx | IMPLEMENTED | SIMULATED | Tracked outside this document |
| UI-055 | RA9 Live video, limits and provider outage | RA9 step 3; D-118, D-120 | VerificationJourney.tsx, FileField.tsx | IMPLEMENTED | SIMULATED; live NOT TESTED | Real test waits for the two steps above |
| UI-056 | RA11 Passport renewal and duplicate | RA11; D-221, D-223, D-230 | no renewal page | NOT STARTED | NOT TESTED | No page for renewal or expiry reminders |
| UI-057 | RA12 Duplicate identifiers refused without revealing the owner | RA12 | RegisterWizard.tsx, registration.service.ts | IMPLEMENTED | NOT TESTED on this stage | - |
| UI-058 | Logo introduction: once per tab, under 900 ms, none with reduced motion | design-system §9.5 | LogoIntro.tsx, logoIntro.ts (400+150+200 ms) | IMPLEMENTED | NOT TESTED live as a timed check | - |
| UI-059 | Home and language controls on authentication pages | design-system §11.4 | AuthLayout.tsx, template.ftl | IMPLEMENTED | REAL (signed out): seen at 390 in fa and en | - |
| UI-060 | Sign-in (/login) | admin-design-system §1.9 | admin/src/pages/login/index.tsx | IMPLEMENTED | REAL at 390 and 1440 on 8daa3f37 / 36c47798: new design | - |
| UI-061 | Authenticator step (/login/totp) | admin-design-system §1.9 | admin/src/pages/login/totp.tsx | IMPLEMENTED | Address answers REAL; the step itself NOT TESTED | - |
| UI-062 | First setup: password, authenticator (/setup/password, /setup/totp) | D-130; §1.9 | admin/src/pages/setup/* | IMPLEMENTED | SIMULATED; live NOT TESTED | - |
| UI-063 | Dashboard with work and shortcuts (/) | admin-menu 3.1.1 | admin/src/pages/index.tsx | IMPLEMENTED | SIMULATED; live NOT TESTED | - |
| UI-064 | Menu, compact menu, drawer, account foot (all) | admin-design-system §§1.6, 1.7 | components/AdminShell.tsx, lib/admin-nav.ts | IMPLEMENTED | SIMULATED; live NOT TESTED | sms-providers and message-templates share the mail icon (cosmetic) |
| UI-065 | Help of the page (-) | admin-design-system §2.9 | lib/admin-help.ts | IMPLEMENTED | SIMULATED; live NOT TESTED | Written for 9 paths; none yet for marketplace, configuration, Finnotech and support |
| UI-066 | Users and companies, two records (/identity/parties) | admin-menu 3.2.1; D-142 | admin/src/pages/identity/parties/* | IMPLEMENTED | SIMULATED; live NOT TESTED | - |
| UI-067 | Case queue (/identity/kyc/queues) | admin-menu 3.2.2; D-144 | admin/src/pages/identity/kyc/queues.tsx | IMPLEMENTED | SIMULATED; live NOT TESTED | - |
| UI-068 | Case and decision (/identity/kyc/cases/:id) | admin-menu 3.2.3; D-141 | admin/src/pages/identity/kyc/cases/[caseId].tsx | IMPLEMENTED | SIMULATED; live NOT TESTED | - |
| UI-069 | Opportunities: review, approve, reject, cancel, documents (/marketplace/opportunities) | admin-menu 3.3.1, 3.3.2, 3.3.10 | admin/src/pages/marketplace/opportunities/* | IMPLEMENTED | SIMULATED; live NOT TESTED | Not in the menu: reached only through the catalog's section links, so an approver without catalog:view does not find it. |
| UI-070 | Competitions: ranking, invoices, allocations, invalidate offer (/marketplace/competitions) | admin-menu 3.3.1 | admin/src/pages/marketplace/competitions/* | IMPLEMENTED | SIMULATED; live NOT TESTED | Same menu gap; text 'until confirmation and signature' outdated (D-288) |
| UI-071 | Catalog, category, template, units, history (/marketplace/catalog) | admin-menu 3.3.4; D-149 | admin/src/pages/marketplace/catalog/* | IMPLEMENTED | SIMULATED; live NOT TESTED | Duplicate products (D-234) are listed for investigation; no merge or removal |
| UI-072 | E-mail settings (/communications/providers/smtp) | admin-menu 3.6.7; D-128 | admin/src/pages/communications/providers/smtp.tsx | IMPLEMENTED | SIMULATED; live NOT TESTED | - |
| UI-073 | Registration e-mail report (/communications/registration-email-delivery) | D-133 | admin/src/pages/communications/registration-email-delivery.tsx | IMPLEMENTED | SIMULATED; live NOT TESTED | - |
| UI-074 | SMS provider and test message (/communications/sms-providers) | owner answer 2026-12-28 | admin/src/pages/communications/sms-providers.tsx | IMPLEMENTED | SIMULATED | Tracked outside this document |
| UI-075 | Message texts: draft, publish, history (/communications/message-templates) | D-199; owner answer 2026-12-28 | admin/src/pages/communications/message-templates.tsx | IMPLEMENTED | SIMULATED; live NOT TESTED | Editing the SMS text needs a second operator with publish permission until D-199 is implemented there |
| UI-076 | Permission grants (/security/permissions) | D-133 | admin/src/pages/security/permissions.tsx | IMPLEMENTED | SIMULATED; live NOT TESTED | - |
| UI-077 | Finnotech settings (/system/external-services/finnotech) | admin-menu 3.2.8 | admin/src/pages/system/external-services/finnotech.tsx | IMPLEMENTED | SIMULATED; live NOT TESTED | Text about the SMS code service to correct |
| UI-078 | Operational configuration (/system/configuration) | D-153, D-154 | admin/src/pages/system/configuration/index.tsx | IMPLEMENTED | SIMULATED; live NOT TESTED | - |
| UI-079 | Weekly competition hours (/system/configuration) | D-262 | WeekEditor (PR 156) | IMPLEMENTED | SIMULATED; live NOT TESTED | Hours not published |
| UI-080 | Identity support tickets (/support/tickets) | admin-menu 3.7.1 | admin/src/pages/support/tickets.tsx | IMPLEMENTED | SIMULATED; live NOT TESTED | No menu entry |
| UI-081 | Deactivate an incomplete registration (/support/deactivate-incomplete) | RA10; admin-menu 3.2.11 | admin/src/pages/support/deactivate-incomplete.tsx | IMPLEMENTED | SIMULATED; live NOT TESTED | No menu entry; the menu document keeps it out until its permission key exists |
| UI-082 | Support conversations, assignment, service levels, reports | admin-menu 3.7.1; T15 contracts | components/communications/support.tsx, service-levels.tsx | IN PROGRESS | SIMULATED (review only) | Built, mounted only in the design review |
| UI-083 | Incidents, deliveries, contacts, groups, routes | D-206; admin-menu 3.6.2 | components/communications/operations.tsx, settings.tsx | IN PROGRESS | SIMULATED (review only) | Built, mounted only in the design review |
| UI-084 | System monitoring and alerts | D-206 | no screen | NOT STARTED | NOT TESTED | Needs the watcher and its permissions (TD-016) |
| UI-085 | Manual review of foreign persons and mobiles | admin-menu 3.2.4, 3.2.5; D-209 | GET support/verification/non-iranian-identity exists | NOT STARTED | NOT TESTED | No screen; procedure to be written |
| UI-086 | Screening record of foreign parties | D-279 | - | NOT STARTED | NOT TESTED | I build it after the contract |
| UI-087 | Undertaking management: draft, approve, publish, acceptances | D-277 | tables of PR 146 | NOT STARTED | NOT TESTED | I build it after the contract; without it no undertaking can be published from the Panel |
| UI-088 | Released allocations: cause and queue | D-281 | pages/finance/released-allocations.tsx; release-cause.test.cjs, release-cause-api.test.cjs; ux-audit released-* | IN PROGRESS | SIMULATED; live NOT TESTED | Closed while the command client is configured on no host (OD-069) |
| UI-089 | Invoice issuance switch | D-205 | GET/PUT internal/finance/invoice-issuance | NOT STARTED | NOT TESTED | Service ready, no screen; stays off (owner) |
| UI-090 | Withdraw a payment confirmation | D-005, J5 | BFF route finance/payment-confirmations/withdraw | NOT STARTED | NOT TESTED | Route without a screen |
| UI-091 | Receipts, payment confirmation, invoices, volume ledger | admin-menu 3.4.1 to 3.4.5 | - | NOT STARTED | NOT TESTED | No screen |
| UI-092 | FX sources, fallback, hold resolution | J8; admin-menu 3.4.7 to 3.4.11 | permission fx:resolve_hold only | NOT STARTED | NOT TESTED | No screen |
| UI-093 | Tariff screens | admin-menu 3.4.4 | configuration keys fees.* | IN PROGRESS | SIMULATED; live NOT TESTED | Values can be set in the operational configuration; no screen of its own |
| UI-094 | Obligations, deadlines, external contracts, exceptions | admin-menu 3.5.1, 3.5.2, 3.5.5, 3.5.6 | - | NOT STARTED | NOT TESTED | No screen. 3.5.4 (signature provider) is withdrawn by D-288 and not counted |
| UI-095 | Maintenance: announcement, preview, history, expected end | D-204, D-227, D-280 | - | NOT STARTED | NOT TESTED | No screen |
| UI-096 | Calendar dates: open, closed, hours of one date | D-266, D-267 | weekly hours only (UI-079) | IN PROGRESS | NOT TESTED | No date editor |
| UI-097 | Frozen competitions: resume or cancel | D-243, D-255 | - | NOT STARTED | NOT TESTED | No screen |
| UI-098 | Verification state Expired and Revoked, with cause | D-239 | - | NOT STARTED | NOT TESTED | No screen |
| UI-099 | Organizer Under Review clearance and counter reset | J7; admin-menu 3.3.11, 3.3.12 | - | NOT STARTED | NOT TESTED | No screen |
| UI-100 | Representative change | admin-menu 3.2.6; TD-012 | - | NOT STARTED | NOT TESTED | No screen |
| UI-101 | Account e-mail replacement | RA8; admin-menu 3.2.10 | - | NOT STARTED | NOT TESTED | No screen; key open |
| UI-102 | Audit search, export, archive | J10; admin-menu 3.10 | - | NOT STARTED | NOT TESTED | No screen |
| UI-103 | Roles, operator accounts, approval workflows | D-191, D-199; admin-menu 3.8.1, 3.8.2 | grants screen only (UI-076) | IN PROGRESS | NOT TESTED | No screen creates an operator (D-164) |
| UI-104 | Retention periods and legal holds | D-278 | category_retention in admin/src/lib/config-i18n.ts | IN PROGRESS | NOT TESTED | Periods can be set in the operational configuration; no screen for holds |
| UI-105 | Executive dashboards and reports | admin-menu 3.1.2, 3.1.3 | - | BLOCKED | NOT TESTED | KPI catalog is an open owner question |
| UI-106 | Color, type and spacing tokens | design-system §§5, 6, 9; admin §1.3 | styles/tokens.css in both apps | IN PROGRESS | REAL (signed out) on public pages | HomePage.module.css holds 18 raw color values and journey.module.css 4 |
| UI-107 | Vazirmatn, own origin | design-system §6 | @fontsource, theme fonts | IMPLEMENTED | REAL (signed out) | - |
| UI-108 | Logo per language, never mirrored | design-system §4.2 | public/brand | IMPLEMENTED | REAL (signed out): fa and en | Main sign-in pages load the 8192 file (214 to 274 KB); the 480 file is 9 to 11 KB |
| UI-109 | One monochrome icon family, no emoji | design-system §8 | MaterialIcon.tsx, navIcons.tsx | IMPLEMENTED | REAL (signed out) on public pages | - |
| UI-110 | fa is RTL, en is LTR, language on the document | design-system §7.1 | pages/_document.tsx | IMPLEMENTED | REAL (signed out) | - |
| UI-111 | Values are left-to-right in RTL forms; Persian digits accepted | design-system §11.3 | ltr-field-regression.e2e.mjs | IMPLEMENTED | SIMULATED (CI, main green); phone keyboards and password managers NOT TESTED | - |
| UI-112 | Jalali on fa, Gregorian on en, shared date field | design-system §§7.5, 11.5 | DateField.tsx, lib/date/calendar.ts, admin-date.ts | IMPLEMENTED | SIMULATED; live NOT TESTED | No Admin DateField yet; needed by the calendar editor |
| UI-113 | Tabs, dialogs, focus return, unknown outcome, held text after session end | design-system §§11, 13, 14; D-181 | ux-audit states, admin-unknown-outcome.e2e | IMPLEMENTED | SIMULATED; live NOT TESTED | - |
| UI-114 | No page-level sideways scroll from 320 up | design-system §3, §15 | ux-audit at 7 widths | IMPLEMENTED | REAL for home, register, sign-in pages and Admin sign-in at 320 or 390; others SIMULATED | - |
| UI-115 | Contrast, names, roles (axe) | design-system §15 | ux-audit at 390 and 1440 | IMPLEMENTED | SIMULATED (CI). No claim of full WCAG conformance | - |
| UI-116 | Main landmark on every page | design-system §15 | AuthLayout.tsx (Main) has no main element | IN PROGRESS | REAL: missing on /auth/support and /auth/recover/username | One shared fix in AuthLayout |
| UI-117 | Touch targets of 44 px | design-system §15 | - | IMPLEMENTED | REAL on the homepage: only the four inline credit links are smaller | - |
| UI-118 | Reduced motion | design-system §15 | media rules in shell, tabs, tour, intro | IMPLEMENTED | NOT TESTED live | - |
| UI-119 | Forced colors | design-system §15 | no forced-colors rule | NOT STARTED | NOT TESTED | Not designed or checked |
| UI-120 | 200% zoom | design-system §15 | - | IN PROGRESS | NOT TESTED | 320 px width covers reflow; zoom itself not run |
| UI-121 | Screen reader in fa and en | design-system §15; D-211 item 2 | - | NOT STARTED | NOT TESTED | Specialized testing is after the MVP (D-211) |
| UI-122 | Chrome, Edge, Firefox, Safari | D-211 | Playwright installs chromium only | IN PROGRESS | Chromium only | Firefox and WebKit jobs are missing; Edge and Safari on devices NOT TESTED |
| UI-123 | PWA: installable | design-system §2.1 | no manifest or service worker | NOT STARTED | REAL: /manifest.json, /manifest.webmanifest and /sw.js answer 404 | Needs icons with safe area, manifest |
| UI-124 | PWA: clear offline fallback | design-system §2.1, §14 | offline texts in DashboardHome, VerificationJourney | IN PROGRESS | NOT TESTED | A page opened without network shows the browser's own error. Cache allowlist needs a security review (§20) |
| UI-125 | The owning document matches the approved Admin design | design-system §10.2; admin-design-system §1.6 | §10.2 still says navy sidebar | IN PROGRESS | - | Text correction in design-system.md §10.2 |
| UI-126 | Number of approvers of a final approval (/security/approvals) | D-352; admin-menu 3.8.5 | admin/src/pages/security/approvals.tsx; approval-mode-view.test.cjs; ux-audit approval-mode-* | IN PROGRESS | NOT TESTED | Needs the route of identity-service |
| UI-127 | Admin pages for writing, publishing and reading legal texts (/system/legal-documents) | D-347, D-352, D-292; admin-menu 3.9.5 | admin/src/pages/system/legal-documents/*; admin/src/components/legal/*; legal-document-view.test.cjs; ux-audit legal-* | IN PROGRESS | NOT TESTED | Needs the routes of identity-service. No text is published by this change |
