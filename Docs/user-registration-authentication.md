# User Registration, Authentication, Access Recovery, and KYC Initiation

- Version: 0.4 — consolidated English draft
- Status: Confirmed conversation decisions incorporated, including Decision D-118 (Iranian Visual KYC direct API / PWA capture). Dependent Docs reconciled for that journey change. Final document approval, documentation-gate clearance, and Phase 3 authorization remain separate and not granted by this file (D-092 remains in force).
- Scope: Main-platform Iranian individuals, non-Iranian individuals, and legal entities.
- Primary source: user-registration-authentication.docx, Sections 1–17.
- Retained baseline: User Registration, Authentication-(3).md, including authentication controls, method-reset details, session rules, and approval boundaries not superseded by confirmed decisions.
- Code-execution evidence reviewed for this delivery: Repository CI unit/HTTP harness tests on `identity-service` (validators, OTP policy/challenge, registration password HTTP, recovery, §10 deactivation unavailable / Admin bearer fail-closed). Live Finnotech / outbound SMS / Visual KYC provider evidence: none in this delivery.
- Implementation status: Partial — main-plane registration → email OTP → password → limited dashboard, recovery routing, and verification handoff status are implemented in-repo; full authentication acceptance is **not** claimed while destination/network OTP throttling parameters, Finnotech enablement after the D-139 selection, D-124 keys, and Admin operator scenarios remain unresolved or unwritten. Historical D-121 is not the current provider-selection status.
- Phase 3 authorization: Not granted by this document alone (gate clearance is D-127; scope remains owner-directed).
- Documentation-gate clearance: Cleared by Decision D-127 (this file does not re-clear or re-block it).

## 1. Purpose, Scope, and Decision Boundaries

This document specifies registration, email verification, password creation, initial and ordinary sign-in, authentication-method management, access recovery, and KYC initiation.

The following are separate checks or lifecycle events:

- Account creation.
- Email verification.
- Mobile ownership matching, where applicable.
- Verification of access to a mobile number.
- Identity verification.
- Company verification.
- Representative and signing-authority verification.
- Participation eligibility.

Success in one area shall not automatically establish success in another.

Administrators use a separate domain and access path. Administrator registration and authentication are outside this document's scope. Support permissions for the operations described here must nevertheless be reflected in the authoritative access-control documentation.

Confirmed product decisions are incorporated below. Retained baseline controls are not presented as newly approved decisions. Remaining provider, permission, and state-model dependencies shall be resolved without reopening confirmed product decisions or inventing additional requirements.

Product-decision confirmation, document delivery, final document approval, documentation-gate clearance, and implementation authorization shall remain separate records.

## 2. Account Types and Registration Information

### 2.1. Account Selection

The registration entry point shall offer:

- Individual.
- Legal entity.

Individuals shall identify whether they are Iranian or non-Iranian. The category determines the applicable information-completion and verification flow.

### 2.2. Iranian Individual: Initial Fields

Initial registration shall collect exactly these five applicant-information fields:

1. First name.
2. Last name.
3. National ID number.
4. Mobile number.
5. Email.

Account-category selection and acceptance of applicable terms are additional registration actions, not additional applicant-information fields in this list.

A password shall not be collected with these initial fields. Password creation shall occur after successful email verification and before initial dashboard access.

A mobile number entered during registration is recorded information only. Its presence shall not establish verified ownership, verified access, or eligibility for recovery-code delivery.

Identity validation, national-ID/mobile ownership matching, SMS access verification, and Visual KYC shall take place in the post-registration verification flow. They shall not block creation of the initial account or access to its verification-restricted dashboard.

### 2.3. Non-Iranian Individual

The registration flow shall identify the non-Iranian category, nationality, and email. Password creation shall follow email verification.

The relevant verification case shall collect identity information, a mobile number, passport information, and a passport image or scan.

Document collection shall not itself establish verified identity. Recording a mobile number shall not itself establish mobile verification.

Authorized support shall review and approve identity and mobile verification under Section 9.

### 2.4. Legal Entity

**MVP initial collection (Decision D-123):** For MVP, the registration flow shall require **only** the minimum company and CEO identity information explicitly stated in this subsection:

- Legal name.
- Country of incorporation.
- Company registration information.
- CEO identity information.
- Email.

**Structured collection (D-123 amendment 2026-12-22, TASK 13C):** company registration information and CEO identity information are collected as structured fields, not free text.

| Field | Stage | Rule at registration |
|---|---|---|
| Registered legal name | Registration | Required, 1–200 characters |
| Country of incorporation | Registration | Required, ISO 3166-1 alpha-2 selection |
| Company type | Registration | Required: Iranian Commercial Code form, or `other` with a short name (1–100) |
| Registration number | Registration | Required; Latin letters, digits and `/ - .`; Persian digits are normalized |
| Registration date | Registration | Optional; a real past date |
| CEO first name, last name | Registration | Required, 1–100 each |
| CEO nationality | Registration | Required, ISO code; independent of the company's country |
| Company national identifier | KYB (existing V9 column) | Not collected at registration |
| Official telephone, postal code, province, city, registered address | Progressive profile | Not collected at registration; columns prepared, OPEN |
| CEO national or foreign identifier, birth date, mobile | KYB / progressive profile | Not collected at registration; OPEN |
| Representative identity, position, authority relationship, evidence | KYB | OPEN |

Only the selected category's fields are sent and stored; data typed in an abandoned category is discarded. Accounts registered before this change keep their free-text values verbatim and are never parsed into structured fields. Jurisdiction-specific formats, mandatory progressive fields and evidence rules remain **OPEN** (D-123).

Do **not** infer or add fields, documents, or validation rules beyond this stated minimum for MVP initial registration. The detailed jurisdiction-specific corporate/CEO checklist remains **OPEN** until an approved source is provided and recorded. Unconfirmed fields or provider capabilities shall not be treated as approved requirements. Decisions D-118–D-122 are unchanged by D-123.

Email verification and password creation shall precede access to a limited dashboard.

Successful CEO KYC, company KYB, and authority verification are not prerequisites for initial limited-dashboard account creation. They are prerequisites for participation as described in Section 11.

An organizational email is recommended, but ownership of a dedicated email domain is not mandatory.

### 2.5. Terms and Document Collection

Applicants shall accept the terms of use and privacy notice. The accepted versions and acceptance timestamp shall be recorded. The published texts are read from identity-service. While the terms or the privacy policy is not published, registration is closed (`LEGAL_TEXT_NOT_PUBLISHED`) and the page says so; no acceptance is recorded for a text that does not exist. A registration that shows another version than the one in force is refused (`LEGAL_TEXT_CHANGED`), also when a text changes before the password is set, and the current texts are shown again. Each acceptance names the account, the text, its version, the language and the time, and is never changed.

On Test/Stage only the test mailboxes that the deployment names can register, each also with a `+tag` (D-362). Any other address is refused (`REGISTRATION_TEST_ONLY`) before anything is looked up, stored or sent, again before a code is sent once more, and again before the account is created. The registration page says so above its first step. Without a list nobody registers there. No setting lifts this on Test/Stage, and it does not exist in production.

Registration on Test/Stage uses the test texts of D-362 item 3 and never the real ones. After a test mailbox was entered, both are read with `POST /api/v1/auth/register/texts`; for any other address, and while the two are not both in force, there are none. The registration then says that these texts were shown (`testTexts`); the same version numbers of the real texts do not count. An operator with `legal_text:publish` can end registration on Test/Stage at once in the Admin Panel; from then on nobody registers there and no registration code is sent or sent again, until the Super Admin publishes both test texts anew. No other operator publishes a test text. Ending it asks nothing of accounts that exist. Until the pages of the Main app use this route, registration there stays closed. `/terms` and `/privacy` and the public routes never show them. Only an account that was registered with them is asked for a new version of them, and only such an account can be put on the list of test accounts. Every other account there is asked for the real texts alone, once those are published.

The earlier versions `mvp-terms-1` and `mvp-privacy-1` had no text. Their records stay as history and are not an acceptance of any published text. Once the texts are in force, an account that has not accepted them is asked after its next sign-in; until then it starts no new commercial activity (`LEGAL_TEXT_NOT_ACCEPTED`, checked by the server), while sign-in, support and existing obligations stay open. A new version asks again only if its publisher says so; a correction of wording does not. This acceptance is not opportunity-rule acceptance (`kyc-eligibility.md` §4), not a platform commitment signature (`commitment-contract-tracking.md`), and not the unresolved Agreement signed baseline in `access-policy-management.md`. A participation-agreement predicate is proposed only in that file §10.5 and is not created here.

The texts are shown at `/privacy` and `/terms` in Persian and English. The pages read them from identity-service. While a text is not published, its page says that it does not exist and asks not to be indexed. While one of the two is missing, the home page and the registration page link to neither, and the registration page takes no new registration and says why (OD-124). A person whose texts changed before the password was set begins again. Once both are published, the registration form links to them and sends the versions and the language that were shown when the box was ticked.

The page `/account/legal` shows a signed-in person what is still to be accepted, with the full text, an empty box and one request for each text, and what was accepted, with the words of that time. While something is due, every signed-in page says so and links there; no page is covered.

On Test/Stage the registration page asks for the address first and sends it in the body of a request. For a test mailbox the server answers with the two test texts; the page marks them as test texts and shows their words beside the box, because they have no public page. The address is then fixed until the person changes it; a change drops the texts and the tick and keeps the other fields. If the two test texts are not both there, the page says so and nobody registers. `/account/legal` marks the test texts of a signed-in account in the same way. An entry that does not say whether it is a test text is not shown at all.

Identity-document uploads shall be collected at the stage required by the applicable checklist. Uploading all verification documents shall not become an initial-registration prerequisite without an approved requirement.

## 3. Uniqueness and Duplicate-Account Prevention

### 3.1. Iranian Individual

The national ID number is the identity-uniqueness basis for an Iranian individual.

A duplicate value in any of the following shall prevent creation of a new account:

- National ID number.
- Email.
- Mobile number.

The applicant shall be directed to the appropriate existing-account recovery or support flow.

A duplicate email or mobile number shall not authorize changing an existing account, creating another identity, merging accounts, or transferring the identifier automatically.

If submitted identifiers belong to different accounts, account creation shall stop and the conflict shall be referred to support. No identifier shall be detached from another active account automatically.

### 3.2. Non-Iranian Individual and Passport Uniqueness

Passport duplication shall be checked using the combination:

`country_of_issuance + passport_number`

Passport number alone shall not be used as the duplicate-document key. The issuing country shall be recorded explicitly; nationality shall not automatically substitute for the issuing country.

The person shall have a stable internal identifier independent of the current passport number.

Passport duplicate checks shall occur when passport information is collected for the verification case. This requirement shall not independently move passport collection into initial registration or change the initial registration fields specified in Section 2.3.

If the submitted passport is associated with an existing account, the applicant shall be directed to recover that account.

If the association is discovered after a new restricted account has already been created:

- The new verification case shall not result in a second approved identity for the same person.
- Authorized support shall review the association and establish the applicant's relationship to the existing account.
- Recovery of the existing account shall preserve its stable identity, verification history, obligations, contracts, and financial records.
- The newly created restricted registration shall be handled under the applicable approved process. Section 10 may be used only if every condition in that section is satisfied.
- Accounts shall not be merged, identifiers transferred, or account history deleted automatically.

Passport renewal or replacement shall update the same account after review establishes that the replacement document belongs to the existing account holder. The stable internal identity and account history shall be preserved.

### 3.3. Email and Existing Accounts

Email shall remain the sign-in identifier, default email-code destination, and password-reset channel.

An email already assigned to an existing account shall not be used to create another account. Recovery or an authorized support process shall be used instead.

Recovery shall not change account type, identity, KYC status, obligations, contracts, or financial history.

## 4. Registration, Password Creation, and Initial Sign-In

### 4.1. Registration Sequence

The sequence shall be:

1. Select the account category and collect the applicable initial information.
2. Apply the relevant uniqueness checks.
3. Stop duplicate-account creation and offer the appropriate recovery or support path when a conflict exists.
4. Send an email-verification OTP for a valid new registration.
5. Verify the email OTP.
6. Request and validate a password.
7. Complete registration and establish the initial authenticated session.
8. Open the dashboard with restrictions appropriate to the account's verification status.
9. Display a clear action to complete individual verification or corporate verification.

Within the same continuous, valid registration flow, no second email OTP shall be requested solely for immediate dashboard entry after email verification and password creation.

Email verification alone shall not complete registration or establish the initial authenticated dashboard session before a valid password has been created.

Password creation after a refresh requires an HttpOnly, Secure continuation cookie issued only when email verification succeeds on the secure registration channel. The registration request identifier is not authorization to create a password and must not carry the continuation secret. A consumed email OTP is not accepted again. The continuation expires 30 minutes after issuance, the same length as the approved idle limit (Decision D-126), and is not an application session. An expired or missing continuation fails closed and does not create an account.

Registration and dashboard access shall not constitute KYC approval, KYB approval, authority verification, or participation eligibility.

### 4.2. Password Requirements

A password shall contain at least eight characters and include:

- At least one uppercase Latin letter.
- At least one lowercase Latin letter.
- At least one digit.
- At least one symbol.

These requirements apply to initial password creation, password changes, and password resets.

Noncompliant passwords shall be rejected with actionable validation feedback.

### 4.3. Registration-Flow Validity

A registration OTP shall be bound to its registration request, purpose, and challenge. It shall not be accepted for ordinary sign-in, settings changes, or access recovery.

An expired or closed challenge requires a new valid challenge. Restarting a challenge shall not bypass uniqueness checks or create a duplicate account.

Email verification completed during registration shall not be repeated as a general KYC step. This does not remove the email-code requirement when email is the active method for ordinary sign-in.

## 5. Ordinary Sign-In and OTP Rules

### 5.1. Ordinary Sign-In

Every ordinary sign-in shall require the correct email and password followed by a valid code from the active authentication method.

**Target mechanism (Decision D-134).** On the target path, the browser is redirected to the main Keycloak authentication flow. Keycloak verifies the password. identity-service does not accept that password in order to pass it to Keycloak. The Hamsu OTP engine in this section remains the code authority and is called from a Keycloak custom authenticator SPI. The BFF inside identity-service finishes Authorization Code with PKCE S256 and then sets only an opaque Secure HttpOnly session cookie. Token-exchange v1, direct naked impersonation, and the password grant are not part of this target path. The running login that posts the password to identity-service is transitional and does not satisfy D-134. HTTPS is mandatory for the authentication origin; installing that transport is a separate execution step.

After credential validation, the platform shall either send a code or request an authenticator-generated code according to that method.

An authenticated session shall be created only after every required step succeeds.

Missing, invalid, expired, or already-used codes shall not complete sign-in. KYC approval and recognized-device status shall not remove the code requirement.

The initial-registration exception in Section 4.1 shall not be extended to later sign-ins.

Decision D-136 implements that ordinary sign-in as an Authorization Code flow with PKCE. Keycloak verifies the password. identity-service does not receive the ordinary login password. The Hamsu OTP engine remains the business engine and is invoked by the main-realm authenticator after the password succeeds. The browser then holds only the `__Host-hamsu_session` cookie.

**Wrong passwords.** After five wrong passwords the main identity server refuses further password sign-ins of that account for 60 seconds, growing by 60 seconds up to 15 minutes; failures are forgotten after 12 hours. The refusal is always temporary, is answered like a wrong password and disables no account. A new password set through recovery ends it at once. The values equal those of the Admin realm (`operations-runbooks.md`).

### 5.2. Email and SMS Codes

| Item | Requirement |
|---|---|
| Format | Six digits generated using a cryptographically secure random generator |
| Validity | Five minutes from issuance |
| Usage | Single use |
| Failed attempts | Maximum five per verification challenge |
| Resend interval | At least 60 seconds |
| Sending limits | Maximum five sends per hour and ten per 24 hours, per account or registration request and verification purpose |
| Replacement codes | A replacement for the same challenge invalidates all previous codes for that challenge |

After five failed attempts, the challenge shall close and creation of new challenges for the same purpose shall be restricted for 15 minutes.

Resending shall not reset failed-attempt counters or active restrictions.

Codes shall be bound to the relevant account or registration request, purpose, and challenge. A code for one purpose shall not be accepted for another.

Additional destination-based and network-address-based throttling applies. The values are technical, determined by MasterAgent on 2027-01-01 (D-182):

- **Registration codes by destination:** the limits above also hold for one email address over all its registration requests. All `+tag` forms of an address together get at most 20 codes per hour and 50 per 24 hours. While one is being sent, the next request for the same mailbox is refused. Different written forms of one mailbox count as one; the address is stored and used as it was typed. An attempt that failed counts as well, whatever the reason, because the message may have arrived. Registration refuses an address with quotes or special characters.
- **By network address:** the Main edge accepts 10 requests per minute, with a burst of 10, from one client address over all public routes that send a code or a link. The answer is 429 `RATE_LIMITED`. People behind one shared address, as in some mobile networks, share this limit.
- **What counts:** the limits count per mailbox or account, whoever asks. Password recovery shows no message when a limit is reached.
- **SMS by destination number** over several accounts has no value yet; each account has the limits above.

Code values shall not be written to application logs or audit records.

## 6. Authentication Methods, Changes, and Resets

### 6.1. Supported Methods

Email shall be the default method. Users may change the method through account settings after successful registration.

| Method | Behavior |
|---|---|
| Email | Send a code to the account email |
| SMS | Send a code to the account's verified mobile number, subject to actual delivery support |
| Offline TOTP authenticator | Request an authenticator-generated code; no email or SMS is sent for that verification step |

A newly activated method shall replace the previous method. Email shall remain the sign-in identifier, and the password shall remain required.

Users shall not be able to disable the code requirement entirely.

Collecting a mobile number, matching its ownership, or verifying access shall not automatically activate SMS sign-in.

### 6.2. Changing the Method Through Settings

A method change shall require:

1. Selection of the new method.
2. Reauthentication using the password and a fresh code from the current method.
3. Verification of access to the new method.
4. Activation only after all required steps succeed.

The previous method shall remain active until completion.

SMS activation requires a verified mobile number. Entering an unverified number is insufficient.

After a successful change, an email notification shall be sent and other sessions shall be revoked. The session performing the change may remain active.

Users without access to the current method shall use the method-reset flow.

### 6.3. TOTP Enrollment

After security reauthentication, the platform shall generate a unique random secret and display it on the secure enrollment page as both a QR code and a manually enterable key.

The retained baseline configuration is:

- Six-digit codes with a 30-second period.
- A secret containing at least 160 bits of randomness.
- Acceptance of the current time step and at most one previous and one following step.
- Rejection of replayed codes already accepted for the same time step.
- A maximum of five failed attempts followed by a 15-minute restriction.

Enrollment shall become active only after successful verification of an authenticator-generated code.

The secret shall be encrypted at rest, shall not appear in email or logs, and shall not be redisplayed after activation.

Re-enrollment requires a valid method change or method reset. Standalone recovery codes are not included in this version.

### 6.4. Authentication-Method Reset

A method reset shall rely on a mobile number verified for the same account before the reset request.

Adding a new number during recovery shall not replace the previously verified number. A number merely supplied during registration is not an eligible reset destination.

The retained reset flow shall require:

1. The account email and password.
2. Confirmation through a single-use email link valid for 15 minutes.
3. A purpose-specific reset code sent only to the previously verified mobile number.
4. Verification of that code under Section 5.2.
5. Deactivation of the previous method and activation of email as the default method.

A forgotten password shall first be reset through Section 7.2. If the email inbox is inaccessible, the authorized email-change process in Section 7.3 shall precede recovery steps requiring email access.

After successful method reset:

- All existing sessions shall be revoked.
- Notifications shall be sent to the account email and verified mobile number.
- The user shall sign in again using the password and an emailed code.

A method reset shall not change the password. The mobile number shall not replace the email-confirmation step in this flow.

### 6.5. No Usable Verified Mobile Number

The retained baseline requires a usable verified recovery mobile number before activating SMS or TOTP.

For this purpose, the following facts shall remain distinguishable:

- A mobile number has been recorded on the account.
- The mobile number has been verified for that account under the applicable verification process.
- SMS delivery to that destination is supported by the operational provider integration.
- The user can complete the SMS challenge required by the applicable recovery operation.

Recording a number shall not establish verification. Manual verification of a non-Iranian number shall not, by itself, establish SMS delivery support or the ability to complete an SMS-based recovery challenge. Replaced by D-210: an Iranian mobile number with SMS verification is mandatory in the MVP.

A user who can access the current method may sign in, reauthenticate, and complete the applicable mobile-registration and verification process.

If the user cannot access the current method and has no usable verified mobile number, the automated method-reset flow shall not proceed. Email access alone shall not replace its SMS verification step.

The user shall be directed to open a support ticket.

A ticket shall not itself authorize a manual reset, automatic verification of a newly supplied number, or bypass of recovery controls.

Authorized support shall assess the account and apply an approved process. An eligible incomplete registration may follow Section 10. An account with protected history or obligations shall not be routed through that deactivation process.

These recovery limitations, including relevant SMS delivery restrictions, shall be disclosed before a method change.

## 7. Username, Password, and Email-Access Recovery

### 7.1. Forgotten Username or Email

The account username or sign-in email shall be recoverable through an SMS sent only to the verified mobile number associated with the account.

A number merely entered during registration shall not be accepted unless it has subsequently been verified.

If the user cannot access the verified mobile number or no verified number exists, the user shall open a support ticket.

Recovery shall preserve the existing account and shall not create another account for the same identity.

### 7.2. Forgotten Password

Password reset shall use a secure, single-use link sent to the account email.

The retained baseline requirements are:

- At least 256 bits of randomness in the link token.
- Expiration after 15 minutes.
- Single use.
- Invalidation of earlier password-reset links when a replacement link is issued.
- Sending intervals and limits consistent with Section 5.2.
- One answer for every address, given before the link is made and sent. A link that could not be sent shows in no answer. Only what keeps everybody from a link is answered as unavailable.

After link verification, the user shall set a password compliant with Section 4.2.

Successful reset shall revoke all existing sessions and trigger an email notification.

The user shall not be signed in automatically. The next sign-in shall require the new password and a code from the active method.

Password reset shall not remove or change the active authentication method.

Neither the previous password nor the new password shall be sent by SMS. Username recovery and method reset are separate SMS purposes.

### 7.3. Loss of Access to the Email Inbox

The user shall open a support ticket.

Support staff with explicit authorization may replace the email on the same account after re-verifying identity, establishing the requester's relationship to the account, and completing a security review.

The process shall include:

1. Recording the request and linking it to the existing account.
2. Review by support staff with the relevant explicit permission.
3. Identity re-verification and confirmation of account ownership.
4. Collection and uniqueness checking of the proposed replacement email.
5. Verification of the replacement email.
6. Replacement only after the required checks and verification succeed.
7. Audit recording of the request, review outcome, decision-maker, and change timestamp.

The account identifier, history, obligations, contracts, and financial records shall be preserved. No replacement account shall be created for this operation.

If the password is also forgotten, the password-reset link shall be sent to the new email after the authorized email change is complete.

This process is distinct from incomplete-registration deactivation. Existing obligations or financial history do not by themselves prohibit an authorized email change; they do prohibit using the incomplete-registration deactivation path.

Mobile access alone shall not automatically replace the required identity and security review for an email change.

## 8. Iranian Individual KYC

### 8.1. Selected Provider and Verification Sequence

Finnotech is the selected provider for the applicable individual identity-verification services. Provider selection is confirmed by the product owner; activation of particular services for the project remains subject to contractual and technical verification.

KYC shall begin from the dashboard after account creation.

The confirmed sequence shall remain:

1. Match the national ID number and mobile number and perform the applicable identity-information checks.
2. Send and verify an SMS to establish access to the ownership-matched line.
3. Perform Visual KYC using the Finnotech-documented **direct API** journey (Decision D-118): capture the live verification video in the Hamsu main-platform PWA/client, then submit it through the platform to Finnotech’s live-video comparison operation described in Section 8.3.
4. Receive and process the verification result under the applicable project rules (Decision D-119 temporary policy: scores alone do not auto-approve or auto-reject; see Section 8.3).

The five initial registration fields, email-verification sequence, password-creation timing, and initial dashboard access shall remain unchanged. Selecting Finnotech shall not move KYC checks into initial registration.

**Provider vs product API boundary:** Finnotech operations are **provider** integrations invoked by backend services. They are not Hamsu public identity/authentication API paths and must not be exposed as the product OpenAPI surface.

### 8.2. Separate Verification Purposes

Each verification operation shall be mapped to its own purpose:

- National-ID/mobile ownership matching checks the relationship between the identity and the mobile subscription.
- SMS verification establishes access to the line.
- Visual verification evaluates the applicant against the applicable identity evidence and supported liveness checks.
- Bank-card ownership matching checks the relationship between a bank card and a national ID.

One operation shall not be accepted as a substitute for another.

In particular, Finnotech's card-owner verification operation shall not be used as proof of mobile ownership, access to a mobile number, completed Visual KYC, or overall participation eligibility.

A bank-card check is not an approved mandatory registration or KYC step in this specification. Its inclusion in Finnotech's service catalog does not authorize collecting a bank-card number or adding a new blocking condition. Any mandatory use shall require a separately recorded product decision identifying its purpose and lifecycle stage.

### 8.3. Visual Verification — Direct API Journey (Decision D-118)

**Product decision (D-118):** Iranian individual Visual KYC uses the Finnotech-documented **direct API** pattern: live-video capture in the Hamsu PWA/client, submission via Hamsu backend to Finnotech, then project-side result handling. This **supersedes** the earlier documentation that required a Finnotech-hosted redirect journey. Documentation must **not** describe Visual KYC as a Finnotech-hosted redirect unless Finnotech documentation or written project evidence later confirms that capability for this project.

**Finnotech public documentation verified for recording (provider reference only):**

| Item | Verified public documentation |
|---|---|
| Technical page | https://docs.finnotech.ir/operations/kyc-compare-live-video-with-national-card-post — مستندات فنی «انطباق ویدئو زنده با عکس کارت ملی» |
| Business page | https://docs.finnotech.ir/services/kyc/compare-live-video-with-national-card/ — انطباق ویدئو زنده با عکس کارت ملی |
| Operation | `POST /kyc/v2/clients/{clientId}/compareLiveVideoWithNationalCard` |
| Scope | `kyc:compare-live-video-with-national-card-image:post` |
| Grant type | `client_credentials` |
| Input constraints (documented) | `form-data` (not JSON); video file maximum **5 MB**; D-140 fields: required query `trackId`; multipart `video`, `nationalCode`, `birthDate` (`yyyy/mm/dd`), `serialNumber`; optional `speechText` |
| Output categories (documented) | Face-match percentage; liveness indicator; optional spoken-text similarity when expected text is supplied; related tracking/media references as documented |
| Availability window (business page) | Service unavailable approximately **23:00–07:00**; product UX during that window is Decision **D-120** |
| Capture location (business page) | Video is recorded in the calling application or web page, then submitted |

OAuth token acquisition for provider calls follows Finnotech’s start guide (https://docs.finnotech.ir/guide.html). Provider credential handling remains operational (secrets never in git). Runtime consumers read the Admin-published Finnotech files; they do not take a second client secret from the Main PWA or from an independent environment credential pair.

**Temporary product policy (Decision D-119):** Until verified Finnotech technical Elements or contractual evidence supplies numeric Visual KYC thresholds that are then recorded as Hamsu policy, the platform shall **not** automatically approve or reject an application based solely on Visual KYC scores (face-match, liveness, optional speech similarity, or similar provider metrics). After a successful provider response is received and stored as check evidence, the Visual KYC outcome shall be routed to **authorized human review** under the existing RBAC policy (`kyc:decide` / related catalogued permissions in `rbac.md`). This temporary policy does **not** invent numeric thresholds, does **not** change Decision D-118, does **not** clear the documentation gate, and does **not** authorize Phase 3 coding (D-092). Provider outage, missing enablement, or indeterminate responses remain non-approvals and non-definitive rejections per Section 8.4.

**Unavailability UX (Decision D-120):** During Finnotech’s documented Visual KYC unavailability window (approximately 23:00–07:00 per Finnotech business documentation) and for equivalent provider unavailability of this operation, the Hamsu PWA shall show a clear message that Visual KYC is **temporarily unavailable** and that the user should **try again later**, and shall allow a later retry. Provider unavailability shall **not** be treated as an identity rejection (consistent with Section 8.4). The product shall **not** add automatic queuing or automatic resume/continuation of the Visual KYC step when the window ends. This decision does **not** change D-118 or D-119, does **not** clear the documentation gate, and does **not** authorize Phase 3 coding (D-092). Exact clock timezone interpretation for the Finnotech window remains tied to provider documentation/operations confirmation and must not be invented here.

**Still OPEN (not closed by D-118, D-119, D-120, or public pages):**

- Contractual enablement and project client scopes for this operation.
- Exact numeric acceptance thresholds and field-level Elements/JSON schemas on the technical page (dynamic Elements were not reliably verified in static review; do not invent thresholds). When verified evidence is available, D-119’s temporary manual-review-only score handling may be replaced by a recorded Decision that states the numeric policy.

The documented 5 MB video-file limit applies to this Visual KYC integration and must not become a universal upload limit for unrelated workflows.

Any additional information required by the selected visual-verification service shall be collected at the applicable verification stage. It shall not be added to the five initial registration fields merely because it appears in a provider API.

### 8.4. Existing Verification and Failure Controls

Email has already been verified during registration and shall not be verified again as a general KYC prerequisite.

Checked information shall correspond to the current account information. Changes to fields material to a check require revalidation of the affected information.

Identity/mobile ownership matching and proof of access to the line are separate checks. Successful SMS verification alone shall not establish legal ownership.

A mismatch, technical failure, and indeterminate result shall remain distinguishable:

- A mismatch shall lead to correction or support review.
- A provider outage, authentication failure, missing provider permission, or indeterminate response shall not count as successful verification.
- A technical failure shall not be recorded as a definitive identity rejection.

KYC completion shall not bypass authority checks or other participation conditions.


## 9. Non-Iranian Individual Verification

### 9.1. Identity and Passport Review

The verification case shall contain identity information, passport information, and a passport image or scan.

Support staff with explicit authorization shall review the documents, assess their relationship to the applicant, and record the verification decision.

No general requirement for a recorded video or video call has been approved for all non-Iranian applicants. Such a requirement shall not be introduced or represented as confirmed.

Detailed operational review instructions remain a documentation dependency. An unspecified review step shall not be filled by assuming an unapproved verification method.

### 9.2. Mobile Verification

Support staff with explicit authorization shall also review and verify the applicant's mobile number.

Identity approval and mobile verification shall remain independently distinguishable.

**During the MVP an Iranian mobile number with SMS verification is required of non-Iranian applicants as well (D-210, 2026-12-25).** International numbers and international SMS are deferred. This replaces the earlier rule that an Iranian number is not a general requirement, here and in the statements that repeat it (AC-28, AC-39, AC-44 and the closing lists); those are reworded with the implementation, which does not exist yet.

Iranian national-ID/mobile matching is not a general requirement for non-Iranian applicants.

The operational procedure shall identify the evidence used by authorized support to verify the mobile number and associate it with the applicant. An unspecified procedure shall not be filled by assuming an unapproved verification method.

Manual mobile verification shall not be interpreted as proof that an SMS provider supports delivery to that destination or that the applicant can complete an SMS-based recovery challenge.

SMS coverage and mobile-verification status are separate facts. Lack of SMS coverage shall not by itself prevent the authorized manual identity/mobile-review path or automatically force KYC to remain incomplete.

SMS authentication shall not be activated for an unsupported destination. The retained usable-recovery-mobile prerequisite for SMS and TOTP shall continue to apply as specified in Section 6.5.

Manual identity or mobile approval shall not waive the previously verified mobile requirement or the SMS challenge required for authentication-method reset under Section 6.4.

The account may continue to use email-based sign-in subject to the ordinary sign-in requirements and applicable account restrictions.

### 9.3. Duplicate, Renewed, and Replacement Passports

The issuing-country/passport-number combination shall be checked for a duplicate document.

An existing association shall lead to recovery of the existing account.

Passport renewal or replacement shall update the same account only after document review establishes continuity with the existing person. The stable internal identifier and history shall be retained.

### 9.4. International Number Handling

Numbers shall be collected with a country code and stored in a standard international format.

Actual supported-country coverage shall be established from provider evidence and disclosed before relying on SMS delivery.

Initial registration and email-based sign-in shall not depend on SMS delivery.

A delivery restriction shall not silently waive recovery controls or create an unapproved alternative recovery route.

## 10. Support Deactivation of Incomplete Registration

This path is permitted only when all conditions are satisfied:

- Identity verification is incomplete.
- No obligation exists.
- No contract exists.
- No financial history exists.
- Authorized support has reviewed and approved the action.

In this context, deleting a registration means removing an eligible registration from the active lifecycle. It does not mean destroying its auditable history.

The operational procedure shall document:

- How the request is associated with the affected registration.
- The evidence used to establish the requester's relationship to that registration.
- How eligibility is checked against verification status, obligations, contracts, and financial history.
- The permission required to approve the action.
- How identifier conflicts with other active accounts are checked before release.
- The records retained for the request, review, decision, and completed action.

A support ticket, knowledge of submitted registration fields, or access to a mobile number that has merely been recorded shall not independently authorize deactivation or identifier release.

The operational procedure remains a documentation dependency. This section shall not be interpreted as approving an unspecified identity-verification method, a new approval role, or a new requirement for multiple reviewers.

After an authorized decision:

1. The previous registration shall be removed from the active lifecycle.
2. Its sessions, tokens, and associated codes shall be invalidated immediately.
3. The request, review, supporting evidence references, reason, decision-maker, and action timestamp shall be retained.
4. Identifiers and contact details held solely by that eligible registration shall not improperly block a fresh registration.
5. An identifier belonging to another active account shall not be released, detached, or transferred.
6. The applicant shall complete a new registration from the beginning, including all applicable checks.

The existence of any obligation, contract, or financial history shall block this path. Completed identity verification shall also make the registration ineligible for this path.

An account that must be preserved shall use the applicable recovery or authorized information-change process.

## 11. Legal-Entity Account, KYC, KYB, and Authority

### 11.1. Account and Verification Sequence

Finnotech is the selected provider for the applicable KYC and KYB services. This selection does not establish that every required service is enabled or that every jurisdiction is supported.

The confirmed sequence shall remain:

1. Collect the applicable initial account and company information under Section 2.4, obtain acceptance of the applicable terms, and check for duplicates.
2. Verify the email through the registration email OTP under Sections 4.1 and 5.2.
3. Request and validate a password under Section 4.2.
4. Complete account creation and provide limited-dashboard access under Section 4.1.
5. Complete CEO KYC through the applicable identity-verification process: the person named as CEO matches their own mobile, confirms a code on it and records the live video on the company account (D-282; `kyc-eligibility.md` §1).
6. Complete company KYB using the applicable Finnotech corporate-verification services, subject to verified service coverage and project access.
7. Verify the CEO/company relationship and applicable representative and signing authority under Section 11.3.
8. Complete any other applicable participation requirements.

Initial limited-account creation shall not require successful completion of steps 5–8.

Participation, offer submission, creation of commitments, and execution of contracts shall remain blocked until all applicable verification, authority, and eligibility conditions are satisfied.

Within the same continuous, valid registration flow, immediate entry to the limited dashboard shall not require a second email OTP after successful email verification and password creation.

### 11.2. Company Registration Information

**MVP registration minimum:** Section 2.4 / Decision D-123. For post-registration corporate verification, company registration information and CEO identity information shall be collected and checked under an **approved** jurisdiction-specific corporate-verification checklist when that checklist exists. Until an approved source provides that checklist, it remains **OPEN**; MVP must not invent additional field, document, or validation requirements beyond Section 2.4’s stated minimum.

When approved, the checklist shall identify the required company identifiers, CEO identity fields, and supporting evidence for each supported jurisdiction.

A generic account creator's name or self-declared position shall not replace the required CEO identity and registered-CEO relationship checks.

This specification does not establish a universal company or CEO field list for all jurisdictions. Where the applicable checklist, evidence requirements, or provider coverage remain unresolved, they shall remain recorded as dependencies rather than being inferred from another jurisdiction's requirements (D-123).

Collection of verification information shall follow the sequence in Section 11.1. Successful company verification, CEO verification, and authority verification are not prerequisites for initial limited-account creation.

Finnotech documents a company-information inquiry:

- Operation: `GET /kyb/v2/clients/{clientId}/companyInfo`
- Scope: `kyb:company-info:get`
- Grant type: `client_credentials`
- Lookup input: company identifier, as defined by the provider schema.
- Documented response information includes company identifier, registration number, registered name, registration date, registered capital, address, postal code, and economic code.

This operation may supply company-registration evidence within KYB. The exact request and response mapping shall follow the verified provider schema and applicable corporate checklist.

The operation shall not be represented as independently establishing:

- The identity of the individual operating the account.
- The verified identity of the CEO.
- That a particular verified person is the company's current registered CEO.
- Representative authority or signing authority.
- Satisfaction of all participation conditions.

Registration information shall not be described as a comprehensive creditworthiness assessment unless a separately selected service and approved requirement establish that scope.


### 11.3. CEO Relationship and Signing Authority

The CEO is the identity subject of the corporate-verification process. This shall not independently determine who may operate the account, submit offers, or execute commitments and contracts.

A successful company lookup shall not establish successful CEO verification. A successful individual identity check shall not establish that the person is the company's registered CEO.

Evidence establishing the CEO/company relationship and representative or signing authority shall be identified separately.

Finnotech's documentation references separate corporate operations for authorized signatories and board members. Their availability, relevant response fields, and suitability for the project's authority checks shall be verified before they are treated as implementation-ready dependencies.

Board membership, CEO status, and signing authority shall not be treated as interchangeable. Any applicable restrictions on authority shall be considered under the approved corporate-verification checklist.

### 11.4. Eligibility and Failure Handling

Participation, offer submission, creation of commitments, and execution of contracts shall remain blocked until all applicable verification, authority, and eligibility conditions are satisfied.

Pending, unsuccessful, and incomplete checks shall remain distinguishable and shall not be converted into overall approval.

Provider service unavailability, unsupported jurisdiction, missing API access, or a technical error shall not automatically approve or definitively reject the company.

Provider responses shall be mapped to the project's authoritative review and decision model. They shall not bypass the existing final-decision permission requirements.

## 12. Support Permissions and Final Decisions

Access to a review queue, permission to view documents, or possession of a general support role shall not itself authorize a final decision.

| Operation | Required authorization boundary |
|---|---|
| Review and approve non-Iranian identity | Explicit permission for the relevant verification scope |
| Review and approve non-Iranian mobile | Explicit permission for mobile verification in the relevant scope |
| Replace account email | Explicit permission plus identity re-verification, security review, uniqueness checks, and new-email verification |
| Deactivate incomplete registration | Explicit permission and satisfaction of every Section 10 condition |
| Make a final KYC or eligibility decision | The authoritative final-decision permission and applicable scope |

**Decision D-124:** Capability boundaries for account email change and incomplete-registration deactivation remain as in this table and in `rbac.md` §15. Exact Permission Catalog **key strings** for those two operations remain **OPEN** pending a separate Decision. Do not invent key names here.

The existing access-control baseline identifies `kyc:decide` as the final KYC/eligibility decision permission. Its default day-one holder is `super_admin`; other roles require an explicit grant under that model.

The confirmed support responsibility for non-Iranian verification shall be reconciled with this model. It shall not silently remove the existing decision permission or grant unrestricted authority to every support user.

Permission delegation and completed operations shall be auditable.

Technical names for additional permissions shall not be treated as approved until recorded in the authoritative access-control document.

## 13. State and Information-Model Requirements

The information model shall distinguish at least:

- Account category.
- Stable internal person/account identifiers and their relationship.
- Email-verification status.
- Password-creation completion.
- Mobile number and mobile-verification status.
- Iranian mobile-ownership match result.
- Proof-of-access result for the line.
- Individual KYC status.
- Company KYB status.
- Representative/signing-authority status.
- Active authentication method.
- Active or deactivated registration lifecycle status.
- Support tickets, reviews, and decisions associated with the account.
- Passport issuing country, passport number, and replacement-document continuity.
- Presence of obligations, contracts, and financial history relevant to deactivation eligibility.

Email verification shall not stand in for mobile verification or KYC. KYC approval shall not stand in for authority verification or participation eligibility.

The baseline proposed these product-facing KYC labels:

- Not Started.
- In Progress.
- Under Review.
- Correction Required.
- Approved.
- Rejected.

These are proposed labels, not approval of new technical states. Their mapping to the authoritative state model remains a reconciliation dependency.

This document shall not independently establish database enum names, schema changes, migrations, or executable transition definitions.

## 14. Sessions, Notifications, and Audit

### 14.1. Session Rules

The following controls are retained from the earlier baseline:

| Item | Requirement |
|---|---|
| Initial session | Only after email verification and valid password creation in the same valid registration flow |
| Ordinary session | Only after every required sign-in step succeeds |
| Idle timeout | 30 minutes without genuine user activity |
| Absolute lifetime | 12 hours from sign-in, regardless of activity |
| Security reauthentication | Password and a fresh code; valid for at most five minutes and restricted to the relevant operation |
| Recognized-device code exemption | Not permitted |

Automatic background requests shall not extend the idle timeout. Decision D-136 keeps server-side access-token refresh from extending idle or the 12-hour absolute lifetime, and from asking for another OTP.

Security reauthentication shall not replace verification of a newly selected authentication method.

Sign-out shall immediately invalidate the current session server-side. Users shall be able to view active sessions and revoke a selected session or all other sessions.

**Session list and revocation (2026-12-22, owner-approved implementation, TASK 13D).**
- `GET /api/v1/auth/sessions` lists the account's live `auth_session` rows from PostgreSQL. A row is live when it is not revoked and is within the absolute lifetime and the idle window. For each row the response gives:
  - the start time;
  - the last activity;
  - the earlier of the idle and absolute limits;
  - a current-session marker.
- Reading the list is not genuine activity and does not move the idle clock.
- Each row is named by a one-way handle derived from the session id. The response never contains a session id, cookie value, access token or refresh token.
- `POST /api/v1/auth/sessions/{handle}/revoke` ends one other session.
- `POST /api/v1/auth/sessions/revoke-others` ends every other session. The current session stays signed in.
- Both commands require the D-136 mutation proof: an allowed Origin, the session cookie and the bound CSRF token.
- CSRF token binding (2026-12-22, TASK 13D review): the double-submit CSRF cookie is readable by page script, so the token carries a keyed one-way binding of the session, never the session id itself (format `v2`). Legacy tokens that embedded the session id are rejected; `GET /api/v1/auth/session` re-issues the cookie so live sessions migrate without signing in again.
- The current session cannot be revoked by handle (`CURRENT_SESSION`). It ends only through sign-out, so the user cannot sign themselves out by mistake.
- PostgreSQL is updated first and is authoritative. Provider refresh tokens are then revoked on a best-effort basis; a provider failure does not undo the revocation.
- A database failure answers unavailable and changes nothing.
- No device, browser or network metadata is collected for this list; none is specified.
- Concurrent sessions: neither this document nor the code limits how many sessions an account may hold. This change neither adds nor relaxes a limit. A limit or a policy permitting several sessions requires an owner decision.

Password resets and authentication-method resets shall revoke all existing sessions.

Settings-based method changes shall revoke other sessions; the session performing the change may remain active.

Incomplete-registration deactivation shall invalidate the affected registration's sessions, tokens, and codes.

An expired session requires a complete new sign-in. Session expiration shall not alter business deadlines for opportunities, offers, or commitments.

### 14.1.1. Main-app Keycloak OIDC mapping (Decision D-126)

For the **main-platform** Keycloak/OIDC client used by the Hamsu PWA (not the Admin Panel IdP), product session rules map as follows:

| Product rule | Keycloak / OIDC setting |
|---|---|
| Access token lifetime (`architecture.md` §8.1) | **Access Token Lifespan = 15 minutes (15m)** |
| Idle timeout (30 minutes; background pings do not extend idle) | **Client Session Idle = 30 minutes (30m)** |
| Absolute lifetime (12 hours from sign-in) | **Client Session Max / Absolute Lifespan = 12 hours (12h)** |
| Refresh token rotation (`architecture.md` §8.1) | **Refresh Token Rotation enabled**; refresh-token maximum lifespan aligned to the absolute session limit (**12 hours**) |
| Security reauthentication (≤5 minutes; bound to the target sensitive operation) | Supported via a short-lived credential/OTP challenge valid for **at most 5 minutes**, bound strictly to the target sensitive operation (not a substitute for method verification of a newly selected method) |
| Admin vs main separation (D-055) | Strict **Realm/IdP separation**; main-PWA Keycloak tokens are **never** accepted by the Admin Panel |

This mapping does not authorize Phase 3 coding, clear the documentation gate, or change Decisions D-118–D-125. Exact Keycloak realm/client **names** and secret values remain operational configuration (secrets via approved delivery; not invented here). Decision **D-134** keeps these lifetimes and changes the target ordinary-login mechanism; it does not change this table.

### 14.1.2. Application session authority and continuity (Decision D-134)

PostgreSQL is the only authority for whether an application session is valid. Redis may store temporary login state and must not authorize, create, or revive a session. A revoked, expired, or absent PostgreSQL session is denied even when Redis still shows it as active. If PostgreSQL cannot be checked, protected access is denied or unavailable without deleting the durable session. A Redis restart does not end durable sessions; an interrupted login transaction starts again.

The browser cookie is an opaque pointer. It is not itself the session authority. Keycloak tokens stay on the server and are not a substitute for `auth_session`.

While a session is still valid, the server may refresh the access token without a new OTP and without sending the user to login. That refresh does not extend the 12-hour absolute lifetime, does not place the refresh token in the browser, and must not let concurrent requests consume the same refresh token twice. Before a time-critical operation, the platform must be able to see whether the session covers that operation through its deadline and safety margin, and may ask the user to renew early. Failure of that early renewal does not revoke the current valid session unless a separate security rule requires it. Confirming presence on a still-valid session records genuine activity and may move the idle clock; it does not create a session, does not collect a password or OTP, and is not step-up proof. After expiry, only a full sign-in establishes a new session. The set of operations that require a coverage check, and the numeric margin, are not settled by the auction example.

### 14.2. Notifications and Delivery Purposes

The following purposes and destinations shall be distinguished:

- Registration email-verification OTP.
- Ordinary sign-in code according to the active method.
- SMS verification of access to a line.
- Username/email recovery through the verified mobile number.
- Authentication-method reset code through the previously verified mobile number.
- Password-reset link through the account email.
- Email confirmation link for an authentication-method reset.
- Replacement-email verification.
- Email notification of successful password reset.
- Email notification of a successful settings-based method change.
- Email and mobile notifications after successful method reset.

A delivery for one purpose shall not be accepted for another.

Delivery failure shall not establish verification or complete an operation. Delivery **success** (the sending mechanism reported success, e.g. SMTP acceptance) likewise shall **not** establish email verification, confirmed inbox delivery, or that the message was read. Email verification is established only after the user enters the correct purpose-bound OTP and the system accepts it. Admin Panel visibility of registration verification-email delivery attempts under Decision **D-133** / `registration_email_delivery:view` does not change this rule, must not expose OTP values, tokens, message bodies, or SMTP secrets, and retains attempt rows for **180 days** before automatic deletion (`admin-menu.md` §2.5; `rbac.md` §15).

Additional notifications not already specified shall be reconciled with the authoritative notification policy rather than assumed.

### 14.3. Audit and Sensitive Information

Verification-status changes, support decisions, non-Iranian identity/mobile approvals, email changes, passport replacements, recovery operations, and incomplete-registration deactivation shall be auditable under the authoritative policy.

Support-operation records shall identify the ticket, affected account, decision-maker, time, reason, and outcome.

Audit history shall not be deleted or rewritten when account information changes or an incomplete registration is deactivated.

Logs and audit records shall not contain:

- Password values.
- OTP values.
- TOTP secrets.
- Complete usable password-reset or method-reset links.

Identity documents and registration information are not public. Access and retention shall follow the authoritative confidentiality and access policies.

## 15. Acceptance Criteria

These are documentation and future verification criteria. They are not executed-test results.

| ID | Scenario | Expected behavior |
|---|---|---|
| AC-01 | Iranian initial registration | Collect the five initial fields; request password only after email verification |
| AC-02 | Duplicate national ID | Prevent new account creation and offer recovery or support |
| AC-03 | Duplicate mobile | Prevent new account creation; do not transfer the number automatically |
| AC-04 | Duplicate email | Prevent new account creation and offer recovery |
| AC-05 | Identifiers belong to different accounts | Stop creation and refer to support without detaching identifiers |
| AC-06 | Email verified but password not created | Do not establish the initial dashboard session |
| AC-07 | Email verified and valid password created in the same flow | Enter dashboard without a second email OTP |
| AC-08 | Iranian KYC begins | Perform national-ID/mobile matching, SMS access verification, then Visual KYC via Hamsu client capture and Finnotech direct live-video API (D-118) |
| AC-09 | SMS succeeds without ownership matching | Do not treat access verification as ownership verification |
| AC-10 | Identity-provider outage or indeterminate response | Do not approve and do not record a definitive identity rejection |
| AC-11 | Forgotten username/email with verified mobile | Send recovery information through SMS |
| AC-12 | Mobile is recorded but unverified | Do not send recovery or method-reset codes to it |
| AC-13 | Forgotten password | Use a single-use email link with 15-minute validity |
| AC-14 | Password reset succeeds | Revoke sessions, preserve the active method, notify by email, and do not sign in automatically |
| AC-15 | Method reset attempts to use a newly supplied mobile | Reject substitution for the previously verified number |
| AC-16 | Current method is inaccessible and no usable verified mobile exists | Stop automated reset and offer support-ticket submission |
| AC-17 | Unverified registration has no obligations, contracts, or financial history | Authorized support may approve deactivation |
| AC-18 | An obligation, contract, or financial history exists | Prohibit incomplete-registration deactivation |
| AC-19 | Eligible deactivation succeeds | Invalidate sessions, tokens, and codes; retain audit history; allow a fresh registration subject to uniqueness controls |
| AC-20 | An identifier belongs to another active account | Do not release or transfer it |
| AC-21 | Email inbox is inaccessible | Offer the authorized support and identity re-verification process |
| AC-22 | Authorized email replacement succeeds | Verify the replacement email and preserve the same account, obligations, contracts, and history |
| AC-23 | Legal-entity initial registration | Verify email, create password, and provide limited dashboard before KYC/KYB/authority completion |
| AC-24 | CEO verified but KYB or required authority is incomplete | Keep participation, commitments, and contracts blocked |
| AC-25 | Passport is duplicated | Check issuing country plus passport number and direct to existing-account recovery |
| AC-26 | Passport is renewed or replaced | Review continuity and update the same account with a stable internal identity |
| AC-27 | Non-Iranian identity review | Authorized support decides within scope; no blanket video or video-call requirement |
| AC-28 | Non-Iranian mobile review | Authorized support verifies it; no blanket Iranian-number requirement Replaced by D-210: an Iranian mobile number with SMS verification is mandatory in the MVP. |
| AC-29 | General support user lacks the required decision permission | Deny the final decision or sensitive operation |
| AC-30 | Code is expired, used, or bound to another purpose | Reject the code and do not complete the operation |
| AC-31 | Settings-based method change succeeds | Verify the new method, notify by email, and revoke other sessions |
| AC-32 | This document is prepared or approved | Do not infer code execution, documentation-gate clearance, or Phase 3 authorization |
| AC-33 | Method reset succeeds | Activate email as default, revoke all sessions, notify email/mobile, and require a new sign-in |
| AC-34 | Replacement password-reset link is issued | Invalidate earlier password-reset links for the account |
| AC-35 | Session has 30 minutes of inactivity | Expire the session; background traffic does not keep it alive |
| AC-36 | Session reaches 12 hours | Expire it regardless of activity |
| AC-37 | Security reauthentication is reused outside its operation or after five minutes | Do not accept it |
| AC-38 | User signs out or revokes a session | Invalidate the affected session server-side |
| AC-39 | SMS provider does not support a non-Iranian destination | Do not activate SMS authentication; do not automatically reject the authorized manual KYC/mobile-review path Replaced by D-210: an Iranian mobile number with SMS verification is mandatory in the MVP. |
| AC-40 | Five failed OTP attempts occur | Close the challenge and apply the 15-minute restriction without resetting counters on resend |
| AC-41 | Method reset has no successfully confirmed email link, or the link is expired or already used | Do not complete the reset; mobile access alone shall not replace email confirmation |
| AC-42 | An incoming SMS webhook notification is received | Do not treat receipt alone as outbound OTP delivery, successful mobile verification, authentication, or method-reset completion |
| AC-43 | Company information inquiry succeeds | Treat the result as company-registration evidence only; do not infer CEO identity, CEO/company relationship, signing authority, or overall participation eligibility |
| AC-44 | A manually verified non-Iranian mobile has no supported SMS delivery route | Preserve the distinction between manual verification and SMS usability; do not activate SMS or TOTP without satisfying the usable-recovery-mobile prerequisite Replaced by D-210: an Iranian mobile number with SMS verification is mandatory in the MVP. |
| AC-45 | A passport associated with an existing account is discovered after creation of another restricted registration | Refer to authorized review and existing-account recovery; do not approve a second identity, automatically merge accounts, or transfer identifiers; use Section 10 only if every condition is satisfied |
| AC-46 | Incomplete-registration deactivation is requested | Record the request association, supporting evidence references, eligibility review, authorized decision, and identifier-conflict checks; do not treat a ticket or an unverified registration mobile as sufficient authorization |
| AC-47 | Visual-verification integration requirements are prepared | Enforce the documented 5 MB video-file limit for the D-118 direct-API Visual KYC journey; do not describe a Finnotech-hosted redirect unless separately evidenced; do not invent score thresholds |

## 16. Canonical Specification and Dependent-Document Reconciliation

### 16.1. Canonical Scope and Consolidated Stories

This document is the single maintained specification for the registration, authentication, access-recovery, and KYC-initiation requirements described within its scope.

The requirements previously expressed in the separate Iranian individual registration, Iranian individual identity-verification, and legal-entity corporate-verification stories are consolidated into the governing sections of this document. Those three stories are no longer required as independently maintained normative specifications for these flows.

The consolidated requirements shall follow the confirmed product decisions recorded in this document:

- Iranian individual registration collects the five initial fields, verifies email, requests and validates a password, and then provides limited-dashboard access.
- Iranian identity-information validation, national-ID/mobile ownership matching, SMS access verification, and Visual KYC take place after initial registration in the sequence specified in Section 8.
- Legal-entity registration verifies email and establishes a valid password and limited account before completion of CEO KYC, company KYB, the CEO/company relationship check, and applicable authority verification.
- Participation, offer submission, commitments, and contracts remain subject to all applicable verification, authority, and eligibility conditions.

Historical story wording that places identity-provider approval before initial Iranian registration or leaves legal-entity registration timing unresolved shall not reopen these confirmed decisions.

Consolidation does not change the ownership of authoritative role permissions, state definitions, representation models, notification rules, or audit requirements maintained in the related project documentation. Those documents shall be reconciled with this specification within their respective domains.

### 16.2. Consolidated Requirement Traceability

| Consolidated requirement area | Governing sections in this document |
|---|---|
| Iranian individual registration fields, duplicate identifiers, email verification, password creation, and limited-dashboard entry | Sections 2–5 and 15 |
| Recovery and permitted support handling when identifiers are already associated with an account | Sections 3, 6, 7, and 10, as applicable, together with Section 15 |
| Post-registration identity-information validation, mobile-ownership matching, SMS access verification, and Visual KYC | Section 8 and the applicable criteria in Section 15 |
| Revalidation when information material to a check changes | Section 8.4 |
| Distinction between mobile ownership, access verification, recovery eligibility, and activation of SMS sign-in | Sections 5, 6, 8, 9, and 15, as applicable |
| Company and CEO information, jurisdiction-specific checklists, registered-CEO relationship, and signing authority | Sections 2.4 and 11 |
| Limited legal-entity account creation before completion of corporate verification | Sections 4.1 and 11.1 and the applicable criteria in Section 15 |
| Verification failures, incomplete evidence, provider outages, and indeterminate responses | Sections 8.4 and 11.4 |
| Authorized review, final-decision permissions, and participation restrictions | Sections 8–13 and 15, as applicable |
| Authoritative verification-state mapping without introducing unapproved states through display labels | Section 13 |
| Session rules, notifications, audit records, and protection of passwords and verification codes | Section 14 |
| Provider selection, project access, service coverage, Visual KYC direct-API journey (D-118), and remaining operational dependencies | Sections 8.3 and 17 |

The acceptance criteria in Section 15 remain applicable. This consolidation does not relax those criteria or establish successful provider integration.

### 16.3. Reconciliation with Other Project Documents

The following table identifies reconciliation targets outside the three consolidated stories. After the registration/authentication documentation update, the listed Docs files are expected to cite this specification for the consolidated flows; remaining OPEN dependencies in Section 17 still apply.

| Document or area | Required reconciliation |
|---|---|
| Docs/user-journeys.md | Align registration, recovery, support, and limited-dashboard journeys with this specification; use this document as the reference for the consolidated flows |
| Docs/kyc-eligibility.md | Separate Iranian, non-Iranian, and corporate flows; authorized support review; preserve eligibility gates |
| Docs/rbac.md | Explicit support scopes and compatibility with final-decision permissions |
| Docs/admin-panel.md | Controlled email replacement, foreign verification, and eligible incomplete-registration deactivation |
| Docs/notifications.md | Delivery purpose, verified destinations, and retained reset/change notifications |
| Docs/audit-log.md | Traceable support decisions, email replacement, passport continuity, and registration deactivation |
| Docs/data-models.md | Stable identity, passport composite uniqueness, independent verification statuses, ticket links, and deactivation checks |
| Docs/state-machines.md | Registration and verification order, independent review outcomes, and guarded deactivation; reconcile labels without inventing technical states |
| Docs/prd-mvp.md | Align registration completion, limited access, and participation restrictions |
| Docs/operations-runbooks.md | Authorized review procedures and support handling without unapproved recovery bypasses |
| Docs/architecture.md | Align identity, authentication, provider, permission, and audit boundaries |
| Docs/glossary.md | Distinguish recorded mobile, verified mobile, ownership match, access verification, KYC, KYB, and authority |
| Docs/documentation-governance.md | Record this document as the maintained reference for the consolidated flows; distinguish confirmed decisions from version approval, gate clearance, and coding authorization |
| Docs/implementation-readiness.md | Record unresolved dependencies and preserve the distinction between documentation delivery, implementation evidence, gate clearance, and coding authorization |

References in these documents to the three retired stories shall be redirected to the relevant sections of this document when those references are reconciled.

Each affected subsection shall be replaced as a complete subsection when preparing the corresponding documentation changes. Unaffected requirements shall be preserved. Changes shall not silently overwrite existing decisions, permission boundaries, state definitions, or audit requirements.

### 16.4. Historical Records and Approval Boundary

Any retained copies of the three former stories are historical records and shall be clearly excluded from the active normative documentation supplied to Cursor. Their existence shall not create an alternative source of current requirements.

The consolidation decision establishes where these requirements are maintained. It does not establish final document approval, completed reconciliation of other project documents, documentation-gate clearance, successful implementation, or Phase 3 coding authorization.

## 17. Remaining Dependencies and Reconciliation Work

## 17.1. Selected Provider, Service Mapping, and Remaining Dependencies

### 17.1.1. Confirmed Provider Selection

Finnotech is the product-owner-confirmed selected provider for the applicable KYC and KYB integrations.

The previous open item concerning selection of an individual/corporate verification provider is therefore resolved to that extent. The remaining work concerns service coverage, access, integration behavior, and project-specific mappings.

The product owner's statement identifies the provider used by the project. This documentation review does not independently verify deployed integrations, production access, executed requests, or runtime behavior.

Public documentation of a service shall not be treated as proof that it is included in the project's contract, enabled for its client, or operational in its environment.

### 17.1.2. Service Mapping

| Verification purpose | Finnotech reference | Documented role and project boundary |
|---|---|---|
| Bank-card/national-ID matching | `POST /kyc/v2/clients/{clientId}/cardOwnerVerification` | Matches a bank card with a national ID. Not a substitute for mobile matching, Visual KYC, or KYB. Not an approved new mandatory product step. |
| Iranian mobile/national-ID ownership matching | `GET /facility/v2/clients/{clientId}/shahkar/verify` | D-140: query `mobile`, `nationalCode`, optional `trackId`. Scope `facility:shahkar:get`. A match requires transport success, `status=DONE`, and `result.isValid=true`. Does not replace SMS proof of access. Live call remains gated. |
| Visual identity and liveness comparison | `POST /kyc/v2/clients/{clientId}/compareLiveVideoWithNationalCard` | Provider direct API used by Hamsu under D-118 (PWA capture → backend submit). D-140: required query `trackId`; multipart `video`, `nationalCode`, `birthDate` (`yyyy/mm/dd`), `serialNumber`; optional `speechText`. Max video 5 MB. Not a Hamsu public API path. Hosted redirect is **not** the product journey. Enablement/scopes remain OPEN. Numeric thresholds OPEN; D-119 temporary human-review-only for score-only outcomes. |
| Outbound SMS OTP | Finnotech Finnotext OTP. Historical D-121 treated Finnotext as an unverified candidate. Decision D-139 selected it as the outbound SMS delivery provider. Decision D-140 records the send fields. | **Provider selected** by D-139. Live send is not enabled by selection. Hamsu still owns the challenge. Delivery acceptance is not possession. |
| Company registration inquiry | `GET /kyb/v2/clients/{clientId}/companyInfo` | D-140 query `companyId`. Supplies company-registration information. Does not independently establish CEO identity, the CEO/company relationship, or signing authority. Board members and authorized signatories use the same `companyId` query. Membership match uses `nationalCode` and `legalId`. A member match is not signing authority. |
| Representative and signing authority | Separate corporate evidence and applicable Finnotech services | Confirm service access, fields, evidence coverage, and project decision rules. Do not infer authority from company lookup or board membership alone. OCR and identification inquiry stay optional unless an existing decision requires them. |
| Incoming SMS notification | Finnotech receive-SMS webhook; documented path `POST /sms/receive`; scope `facility:finnotext-inbox:post` | Receives incoming-message information. It is not an outbound OTP-dispatch operation. Receipt alone does not establish successful mobile verification or completion of an authentication or recovery challenge. |
| Outbound SMS access-verification and authentication messages | Finnotech Finnotext OTP, selected by D-139 for the purposes in Section 17.1.6 | Required Hamsu purposes and integration boundary are listed in Section 17.1.6. Incoming-SMS webhook shall not be mapped as outbound send. Selection does not enable the live call. |

Provider API scopes identify access to provider operations. They shall not be confused with the platform's internal permissions for reviewing or approving verification cases.

Provider-operation availability shall not be treated as evidence of project activation, successful execution, or approval of a new product requirement.


### 17.1.3. Remaining Provider and Operational Dependencies

Before implementation, the following shall be established using actual provider, operational, and project evidence:

- The Finnotech services included in the project agreement and enabled for the relevant environment (minor scope enablement details are **non-blocking** for infra/coding setup under Decision D-127; do not invent unverified scopes as settled).
- The applicable API versions, schemas, required inputs, response meanings, and error mappings.
- Supported jurisdictions and the boundaries of identity, company, and authority evidence.
- The exact mapping for Iranian identity-information validation and national-ID/mobile ownership matching.
- Contractual enablement and client scopes for the D-118 Visual KYC direct API (capture + `compareLiveVideoWithNationalCard`), including overnight unavailability handling.
- Handling and UX enforcement of the documented 5 MB video-file limit for that Visual KYC integration.
- The jurisdiction-appropriate company and CEO checklist and evidence establishing their relationship (**OPEN** per Decision D-123; MVP initial fields limited to §2.4 minimum until an approved checklist source is provided).
- The services and evidence used to evaluate representative and signing authority.
- Approved interpretation of visual-verification outputs, including thresholds and human-review handling where applicable.
- SMTP host/credential **values** for Decision D-122 (supplied only via approved secret delivery; not a Docs provider-selection blocker once the SMTP contract in §17.1.7 is recorded).
- Outbound SMS provider selection is confirmed by Decision D-139. Historical D-121 is not rewritten. Contractual enablement, supported destinations, credential provisioning, service configuration, service enablement, sandbox verification, production approval, and operational readiness for the purposes in Section 17.1.6 remain separate and are not established by selection. Per Decision **D-127**, remaining enablement is **non-blocking** for documentation-gate clearance, Linux infrastructure preparation, and coding setup; resolve dynamically during implementation when SMS capability is built.
- The distinction between the documented incoming-SMS webhook and the separately required outbound sending operation. The webhook reference does not establish outbound OTP capability or project activation of that capability.
- The operational procedure for authorized support review of non-Iranian identity documents and mobile numbers, including the distinction between manual mobile verification and SMS usability for authentication and recovery.
- The evidence and procedure for identity re-verification before support-assisted email replacement.
- The evidence required to associate a renewed or replacement passport with the existing person and account.
- Handling of a passport/account association discovered after another restricted registration has been created, including existing-account recovery and the applicable handling of the restricted registration.
- The operational evidence, permission checks, eligibility checks, and identifier-release controls required for support deactivation under Section 10.
- Applicable terms-of-use and privacy-notice versions.
- Mapping to authoritative permissions, state machines, notifications, audit events, and data models.
- Main-app Keycloak realm/client **identifiers and secret values** (lifetimes are decided by D-126 / §14.1.1; secrets via approved delivery only—not invented here).

Finnotech selection shall not replace the confirmed authorized-support review path for non-Iranian individuals or introduce a general video, video-call, or Iranian-mobile-number requirement for that group. Replaced by D-210: an Iranian mobile number with SMS verification is mandatory in the MVP.

Provider references shall not authorize unrestricted support decisions, automatic overall approval, or additional mandatory registration fields.

Unresolved dependencies shall remain explicitly recorded. Public service documentation, a proposed integration mapping, or inclusion in this specification shall not be presented as proof that the dependency has been resolved.

### 17.1.4. Documentation Reconciliation and Authorization

Provider selection and the service boundaries above shall be reconciled with the affected KYC/eligibility, architecture, operations, data-model, notification, audit, and implementation-readiness documentation.

The Iranian individual registration, Iranian individual identity-verification, and legal-entity corporate-verification requirements are maintained in this document under Section 16. Reconciliation of those requirements shall use the governing sections identified there rather than depend on separately maintained story files.

References elsewhere in the project to the three retired stories shall be redirected to the applicable sections of this specification. This subsection records required reconciliation; it does not assert that those other files have already been edited.

No provider API request, application implementation, database change, or migration is evidenced or authorized by this update.

Final document approval, documentation-gate clearance, and explicit Phase 3 implementation authorization remain separate requirements.

### 17.1.5. Official Provider References

- Card-owner verification: https://docs.finnotech.ir/operations/kyc-card-owner-verification-post
- Shahkar verification: https://docs.finnotech.ir/operations/facility-shahkar-verify-get
- Live-video comparison with national-card image: https://docs.finnotech.ir/operations/kyc-compare-live-video-with-national-card-post
- Company information: https://docs.finnotech.ir/operations/kyb-company-info-get
- Authorized signatories: https://docs.finnotech.ir/operations/kyb-authorized-signatories-get
- Incoming-SMS webhook: https://docs.finnotech.ir/operations/facility-webhook-receive-sms

These references identify provider documentation. They do not establish contractual inclusion, project access, enabled production services, or verified runtime behavior.

The incoming-SMS webhook reference documents receipt of incoming messages. It shall not be cited as the outbound OTP-sending operation or as independent evidence of successful mobile verification.

The exact official reference for the selected outbound SMS operation is recorded by Decisions D-139 and D-140. A guessed endpoint or an incoming-message reference shall not be used as a substitute. Historical D-121 listed Finnotext OTP as an unverified candidate; that historical record is not rewritten.

### 17.1.6. Outbound SMS — required Hamsu use cases and integration boundary (Decision D-121)

**Decision D-121:** The outbound SMS **provider mapping remains OPEN** for authentication and account-recovery use cases. Finnotech is **not** the selected outbound SMS provider until capabilities, contractual enablement, and operational readiness are verified. Finnotext OTP may be listed as an **unverified candidate** only. This decision does not clear the documentation gate or authorize Phase 3 coding. Decisions D-118, D-119, and D-120 are unchanged.

**Required SMS-capable product purposes** (content and destination rules remain in Sections 5–7 and 14; OTP format/limits in §5.2):

| Purpose | Destination rule (product) |
|---|---|
| SMS access verification of an ownership-matched line (Iranian KYC sequence) | Line under verification; distinct from ownership match |
| Ordinary sign-in code when active method is SMS | Account’s verified mobile with SMS delivery support |
| Username / sign-in-email recovery | **Verified** recovery-eligible mobile only |
| Authentication-method reset SMS step | Previously verified mobile per §6.4; not a newly supplied number |
| Post-method-reset / security notices that require SMS where specified | Verified mobile where the governing section requires it |

**Integration boundary (provider-agnostic):**

- Hamsu owns challenge creation, purpose binding, code generation/validation (unless a later Decision explicitly adopts a provider-managed OTP lifecycle), throttling, and session outcomes.
- An outbound SMS adapter, when selected, is responsible only for **accepted send** of an authorized message to an authorized destination under project credentials—not for KYC approval, ownership match, or inbound-webhook semantics.
- Incoming SMS webhooks (including Finnotech receive-SMS) are **not** outbound OTP delivery.
- Unsupported destinations must not activate SMS authentication; they must not by themselves reject authorized non-Iranian manual review paths (AC-39). Replaced in part by D-210: an Iranian mobile number is mandatory in the MVP.
- Do **not** invent provider-specific request/response fields, sender numbers, or Elements schemas in Hamsu product OpenAPI.

Closing D-121’s OPEN mapping requires a later Decision naming the provider plus verified enablement evidence recorded in Docs.

**Decision D-139 (2026-12-18):** The product owner selected Finnotech Finnotext OTP as the outbound SMS delivery provider for the purposes in the table above. D-121 is not rewritten. Hamsu still owns the challenge. Credential entry is the Admin workflow under `finnotech:manage`, not a source-code change. Provider selection is confirmed. Credentials provisioned, contracted scope confirmed, service configured, service enabled, sandbox verified, production approved, and operationally verified remain separate and are not established by this selection.

**Decision D-140 (2026-12-18):** The send contract is `POST /facility/v2/clients/{clientId}/finnotextOtp` with required query `trackId` and JSON `from`, `to`, `message`, and optional `templateId`. Scope `facility:finnotext-otp:post`. The sender and optional template are Admin settings, not applicant input. A send still requires the service toggle, a stored sender, and a token that includes the scope. Acceptance of `numberOfRecords` and `numberOfParts` is not possession.

The following statuses stay separate: provider selected; request contract verified; credentials provisioned; contracted scope confirmed; service configured; service enabled; sandbox verified; production approved; operationally verified. D-139 confirms provider selection. D-140 confirms the listed request contracts from the public OpenAPI document with digest `d57fa3e1c478528d3922dda67fb91f15abfe20b903a6e3d4ee3204a1a62b0db3`. None of the later statuses is confirmed by those decisions.

Verified request contracts, not live enablement:

| Operation | Method and path | Auth and scope | Required request fields |
|---|---|---|---|
| OAuth client credentials | `POST /dev/v2/oauth2/token` | Basic `clientId:clientSecret` | JSON `grant_type`, `nid`, `scopes` |
| OAuth token refresh | OpenAPI path `POST /dev/v2/oauth2/token/refresh`; the operation description still says `POST /dev/v2/oauth2/token` | unresolved wire path | JSON `grant_type`, `token_type`, `refresh_token` |
| Shahkar | `GET /facility/v2/clients/{clientId}/shahkar/verify` | Bearer; `facility:shahkar:get` | query `mobile`, `nationalCode`; optional `trackId` |
| Finnotext OTP | `POST /facility/v2/clients/{clientId}/finnotextOtp` | Bearer; `facility:finnotext-otp:post` | required query `trackId`; JSON `from`, `to`, `message`; optional `templateId` |
| Visual KYC | `POST /kyc/v2/clients/{clientId}/compareLiveVideoWithNationalCard` | Bearer; `kyc:compare-live-video-with-national-card-image:post` | required query `trackId`; multipart `video`, `nationalCode`, `birthDate`, `serialNumber`; optional `speechText`; video maximum 5 MB |
| Company information | `GET /kyb/v2/clients/{clientId}/companyInfo` | Bearer; `kyb:company-info:get` | query `companyId`; optional `trackId` |
| Board members | `GET /kyb/v2/clients/{clientId}/boardMembers` | Bearer; `kyb:board-members:get` | query `companyId`; optional `trackId` |
| Authorized signatories | `GET /kyb/v2/clients/{clientId}/authorizedSignatories` | Bearer; `kyb:authorized-signatories:get` | query `companyId`; optional `trackId` |
| Membership match | `GET /kyb/v2/clients/{clientId}/matchLegalIdWithMembers` | Bearer; `kyb:match-legal-id-with-members:get` | query `nationalCode`, `legalId`; optional `trackId` |
| Identification inquiry | `GET /kyc/v2/clients/{clientId}/identificationInquiry` | Bearer; `kyc:identification-inquiry:get` | query `nationalCode`, `birthDate`; optional `trackId` |
| OCR | `POST /kyc/v2/clients/{clientId}/ocr` | Bearer; `kyc:ocr-verification:post` | required query `trackId`; multipart `cardImage`, `type` |

Refresh is not called. The refresh path conflict stays unresolved. OCR and identification inquiry stay optional unless an existing authoritative decision requires them. A membership match is not signing authority. Shahkar match requires transport success, `status=DONE`, and `result.isValid=true`. Visual KYC `birthDate` uses `yyyy/mm/dd`. Provider numeric score thresholds are not Hamsu approval rules. D-119 human review remains. The 23:00–07:00 unavailability timezone remains unconfirmed, so the server does not apply a local clock block.

### 17.1.7. Email delivery — SMTP integration boundary (Decision D-122)

**Decision D-122:** Authentication and account-recovery email is integrated via **SMTP**, not left OPEN as a provider-selection blocker. The product owner provisions an SMTP server and supplies credentials through the **approved secure secret-delivery path**. Actual hostname, username, password, and related secret values must **not** appear in chat or source control; they are consumed only from the approved external secret/configuration mechanism (for example Docker Secrets, Vault, or the approved environment-secret store—selection of that mechanism remains governed by `architecture.md` §8.4 and is not reinvented here). Absence of credentials in the repository does **not** by itself block documentation readiness for this email integration decision, provided this SMTP contract and secret-delivery requirement are documented. This decision does not clear the documentation gate or authorize Phase 3 coding. Decisions D-118–D-121 are unchanged. Do not invent SMTP hostnames, ports, usernames, passwords, or TLS parameter values in Docs.

**Required email-capable product purposes** (OTP/link rules remain in Sections 4–7 and 14; §5.2 for email OTP format/limits):

| Purpose | Notes |
|---|---|
| Registration email-verification OTP | Before password creation |
| Ordinary sign-in code when active method is email | Default method |
| Password-reset single-use link | 15-minute validity; replacement invalidates earlier links |
| Method-reset email confirmation link | §6.4 |
| Replacement-email verification | After authorized support email change (§7.3) |
| Security / account notices required by email in §§6–7 | e.g. after password reset, method change, method reset |

**Provider-agnostic SMTP boundary:**

- Hamsu owns message purpose, template selection (Persian MVP per `notifications.md` / D-097), challenge binding, and outcome recording. Language by the user’s preference once D-230 item 3 is implemented.
- The SMTP adapter sends authorized messages using configuration and secrets injected at runtime; delivery failure does not by itself establish verification success.
- Secrets and connection endpoints are configuration/ops concerns under the approved secret-delivery mechanism—not Decision Log content and not git-tracked values.
- **Decisions D-128 / D-129 (Admin Panel):** Authorized administrators shall be able to manage outbound SMTP connection settings and replace SMTP credentials through the separate Admin Panel, under the security constraints in `admin-panel.md` (Communications). **D-129** assigns day-one holding to `super_admin` and allows `super_admin` to grant the capability via Admin Panel permissions settings without assigning full `super_admin`. This does not change D-122 secret-delivery rules, does not authorize plaintext credentials in chat or git, and does not by itself implement Admin UI or schema. Current host entry path for values: `operations-runbooks.md` §1.2.1.

### 17.2. Previously Open Questions Resolved by Confirmed Decisions

The following shall not remain listed as undecided product questions:

- Iranian initial registration uses five fields; password creation follows email verification.
- Iranian mobile-ownership matching and SMS access verification occur in the post-registration KYC flow, followed by Visual KYC via Hamsu client live-video capture and Finnotech direct API submission (Decision D-118).
- Duplicate national ID, email, or mobile prevents creation of a new Iranian individual account.
- Username or email recovery uses the account's verified mobile number.
- A registration-only, unverified mobile number is not an eligible recovery destination.
- Absence of a usable verified mobile leads to a support ticket; it does not authorize bypassing the reset controls.
- Authorized support may deactivate an incomplete registration only when all stated identity-verification, obligation, contract, and financial-history conditions are satisfied.
- Authorized support may replace the email on the same account after identity re-verification, security review, and verification of the replacement email, while preserving the account and its history.
- A legal entity receives a limited dashboard after email verification and password creation; CEO KYC, company KYB, and authority checks must be completed before participation.
- Authorized support reviews and approves non-Iranian identity and mobile information within an explicitly permitted scope. Replaced by D-210: an Iranian mobile number with SMS verification is mandatory in the MVP.
- A recorded video, video call, or Iranian mobile number is not a generally approved requirement for non-Iranian individuals. Replaced by D-210: an Iranian mobile number with SMS verification is mandatory in the MVP.
- Passport duplicate detection uses issuing country plus passport number; renewal or replacement preserves the person's stable internal identifier and existing account after review.
- Authentication/recovery email uses SMTP with secrets via the approved secret-delivery path; provider selection is not left OPEN as a Docs blocker (Decision D-122). Credentials themselves remain out of the repository.
- MVP legal-entity initial registration requires only the Section 2.4 minimum fields; detailed jurisdiction-specific corporate/CEO checklists remain OPEN until an approved source is provided (Decision D-123).
- Account email change and incomplete-registration deactivation retain documented capability boundaries only; exact Permission Catalog keys remain OPEN (Decision D-124).
- `identity-auth-openapi-draft.md` remains DRAFT/TBD and is not an approved API contract until request/response fields and error contracts are decided (Decision D-125).
- Main-app Keycloak OIDC session mapping is recorded in Section 14.1.1 / Decision D-126 (15m access, 30m idle, 12h absolute, rotating refresh ≤12h, ≤5m operation-bound reauth; Admin IdP separate).
- Target ordinary sign-in is Decision **D-134**: browser redirect to Keycloak, Authorization Code + PKCE S256, BFF inside identity-service, server-side tokens, opaque Secure HttpOnly cookie, PostgreSQL as the only application-session authority. Token-exchange v1, direct naked impersonation, and the password grant are forbidden on that target path. The running `login/start` + `login/complete` exchange path is transitional. Cross-service session proof, cookie name, and the operation-coverage catalog remain unresolved. The public origin is the Main name of the environment (Decision **D-135**, amendment 2026-12-26). Certificate issuance waits until that name resolves to the development server. Kong JWT text and SSE JWT (D-074) are not reconciled with the D-134 cookie session.
- Documentation gate requirements are finalized and the documentation gate is **cleared** (Decision D-127). Minor provider scopes and remaining channel enablement are **not** gate, infrastructure-prep, or coding-setup blockers. Historical D-121 left outbound SMS unselected; Decision D-139 later selected Finnotech Finnotext delivery. Remaining credentials, contracted scope, configuration, enablement, and operational verification are resolved **dynamically during implementation** when needed.

### 17.3. Recovered Baseline Requirements

The earlier registration and authentication specification provides the following details. They shall not remain marked as missing solely because they were unavailable during an earlier retrieval:

- Session idle timeout: 30 minutes without genuine user activity.
- Absolute session lifetime: 12 hours from sign-in.
- Security reauthentication validity: at most five minutes, restricted to the relevant operation.
- Authentication-method reset destination: email becomes the default method after successful completion.
- Authentication-method reset confirmation: a single-use email link valid for 15 minutes, followed by a purpose-specific code to the previously verified mobile number.
- Completed method reset: revoke all existing sessions, notify the account email and mobile number, and require a new sign-in using the password and an emailed code.
- Password-reset token: at least 256 bits of randomness; single-use; expires after 15 minutes; issuing a replacement invalidates earlier password-reset links for the account.

These retained baseline requirements do not reinstate superseded prohibitions on support-assisted email replacement or the confirmed support-ticket path. They also do not authorize a direct manual authentication-method reset outside the approved controls.

### 17.4. Cursor Documentation Boundary

When supplied to Cursor, this specification shall be treated as documentation input for the stated scope.

Cursor shall:

1. Apply the confirmed product rules when preparing the affected documentation changes.
2. Preserve compatible baseline security and business requirements.
3. Report conflicts with authoritative project documents rather than silently resolving unrelated decisions.
4. Keep registration completion, contact verification, identity verification, corporate validation, authority verification, and participation eligibility separate.
5. Keep proposed technical names distinguishable from approved identifiers in the authoritative documents.
6. Record unresolved dependencies without treating them as completed product facts; per D-127, minor provider scopes and remaining channel enablement are non-blocking for infrastructure preparation and coding setup. Decision D-139 selected Finnotech Finnotext delivery; historical D-121 is not the current provider-selection status.
7. Treat the documentation gate as **cleared** under Decision D-127. Do not invent OPEN provider selections. Begin Linux infrastructure preparation and frontend/backend implementation only when an explicit execution instruction follows the recorded readiness steps (`implementation-readiness.md` §2.3).

This document does not by itself provision servers, change application code, or run migrations; Decision D-127 clears the documentation gate and prepares the readiness path.

## 18. Delivery, Evidence, and Approval Status

### 18.1. Documentation Delivery

This Markdown text consolidates the confirmed registration, authentication, recovery, and KYC decisions within its scope.

Providing the text does not demonstrate that it has been saved into the project repository or that the dependent documentation files have been changed. Those actions require their own verifiable delivery record.

### 18.2. Implementation Evidence

Acceptance criteria in this document describe expected behavior and future verification. They shall not be presented as passed tests solely because code exists.

**Repository implementation note (non-claim of full acceptance):** Distinguish evidence classes:

| Area | Status | Evidence / blocker |
|---|---|---|
| Registration start, duplicate → recovery routing, email OTP, password before first dashboard login | **Implemented** (main PWA + `identity-service`) | In-repo HTTP/UI; CI unit/HTTP harness |
| Ordinary login OTP, password reset email path, username recovery routing | **Implemented** with SMS path **externally unverified** | Recovery accepts enumeration-safe; D-139 selected Finnotext delivery; live SMS send remains gated |
| Limited dashboard + session `X-Session-Id` (DB `auth_session`, idle/absolute checks) | **Implemented** | Session load rejects revoked/expired/idle rows; does not accept unverified Keycloak claims as product session proof |
| Iranian ownership-match / SMS access / Visual KYC handoff displays | **Handoff status only** | `GET /api/v1/auth/session/me` + PWA `/verification`; Finnotech not executed without credentials/enablement |
| §10 incomplete-registration deactivation | **Blocked / unavailable** | Always `DEACTIVATION_UNAVAILABLE` until obligation/contract/finance eligibility + D-124 key enforceable; Admin UI does not offer a successful-action form; Admin scenarios unwritten |
| Destination-based / network-address OTP throttling parameters | **Email and network address: implemented** with technical values (§5.2). SMS by number: open | §5.2 |
| Admin support command JWT authenticity | **Fail-closed** | Requires `ADMIN_OIDC_ISSUER` + `ADMIN_OIDC_JWKS_URL`; unsigned decode is not accepted; JWKS verify wiring still pending (`ADMIN_TOKEN_VERIFY_UNAVAILABLE`) |
| Development deployment on push to `main` | **Authorized for development server** per architecture §9.2 and owner scope | Observing a green push is not by itself proof that a specific deploy finished—check the deploy workflow run |

Canonical paths: `identity-auth-openapi-draft.md` §5 and `architecture.md` §10.2. Passport remains verification-stage for non-Iranian individuals (§2.3). Do **not** treat this table as complete authentication acceptance.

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

#### D-223 — Canonical identity and account reactivation

- **Decision:**
  1. One immutable canonical identity per natural or legal person; repeated registration creates no duplicate.
  2. A change of mobile number or passport, or a document renewal, does not change the canonical identity ID.
  3. An existing account is recovered through secure identity matching and re-verification, after review of why it was closed or deactivated.
  4. Restrictions, debts, obligations and suspensions remain; registering again does not bypass them. Reactivation needs successful verification and clearance of applicable restrictions.
  5. Commercial, financial, contractual and identity history is preserved; recovery and reactivation are audited.
  6. Iranian and foreign users are treated alike through the shared identity architecture.
- **Clarification (not part of the owner's text; existing account-existence rule, `design-system.md`):** a repeated registration does not reveal to the applicant that an account exists.
