# External verification and messaging — acceptance matrix and shared requirements

- **Status:** 2026-12-24. Section 1 reports the state of approved decisions (D-139, D-140, D-141, D-144). Sections 2–4 are requirements for owner approval and for the notification assignment (Agent3). No new decision is recorded here.
- **Owner direction (2026-12-24):** KYC, KYB and SMS are mandatory. They may not be skipped, bypassed or simulated as successful in the live environment.
- **Not in this file:** provider endpoints, authentication, delivery guarantees or failover behaviour that no supplied document states.

## 1. KYC and KYB

### 1.1 Four separate facts

| Fact | Owner | Never implies |
|---|---|---|
| Provider result | identity-service, one `verification_check` per call | A decision |
| Final decision | A human with `kyc:decide`, through the D-141 command | Marketplace participation |
| Account access policy | D-138, not activated | — |
| Marketplace participation eligibility | Its own approved rule | — |

The code keeps these apart: a provider result moves a case to `under_review` or leaves it open, and never approves, rejects or activates anything. The verification status reports participation as blocked in every case, also after an approval (D-138).

### 1.2 Operations

"Contracted" is the scope list the owner supplied on 2026-12-21 (D-140, TASK 11 amendment). "Built" means adapter, parser and tests with a simulated provider. **No live provider result is recorded for any operation.**

| Operation | Scope | Step | Built | Contracted | Status |
|---|---|---|---|---|---|
| Mobile ownership (Shahkar) | `facility:shahkar:get` | Individual 1, required | Yes | **No** | Blocks individual KYC |
| SMS code (Finnotext OTP) | `facility:finnotext-otp:post` | Individual 2, required | Yes | **No** | Blocks individual KYC |
| Live video against national card | `kyc:compare-live-video-with-national-card-image:post` | Individual 3, required | Yes | Yes | Reachable only after steps 1 and 2 |
| Company information | `kyb:company-info:get` | Company, required | Yes | Yes | Waits for the signatories scope |
| Board members | `kyb:board-members:get` | Company, required | Yes | Yes | Waits for the signatories scope |
| Authorized signatories | `kyb:authorized-signatories:get` | Company, required | Yes | **No** | Blocks the whole company submission |
| Membership match | `kyb:match-legal-id-with-members:get` | None | Yes, locked | Yes | The meaning of `legalId` is unconfirmed |
| Identification inquiry | `kyc:identification-inquiry:get` | None | Yes | Yes | No approved step uses it |
| Death status | `kyc:death-status-inquiry:get` | None | Yes | Yes | No approved step uses it |
| Foreign national inquiry | `kyc:foreigner-id-inquiry:get` | None | Yes | Yes | The non-Iranian procedure is not approved (D-144) |
| Shahkar by SMS | `kyc:sms-shahkar-send:get` | None | Locked | Yes | Public document shows another scope and no step to verify the code |
| Chapar messaging | `messaging:chapar:post` | None | Locked | Yes | Absent from the public document |
| National card OCR | `kyc:ocr-verification:post` | None | Yes | No | Optional candidate (D-139) |

### 1.3 Why neither journey can finish today

1. **Contract.** Individual KYC needs two scopes and company KYB one scope that the supplied contract does not grant.
2. **Network.** On 2026-12-21 Finnotech answered 403 to the development server's address for its API, sandbox and document hosts. It has not been retested.
3. **Credentials.** Whether the owner has stored working credentials in Admin could not be checked while the server is unreachable.

A company submission requires all three company services at once. Splitting it, so that company information and board members run while signatories wait, would change D-140 and needs an owner decision.

### 1.4 What the owner needs from Finnotech

- [ ] Grant `facility:shahkar:get`, `facility:finnotext-otp:post` and `kyb:authorized-signatories:get`, or name in writing the contracted operation that replaces each.
- [ ] Allow the server's outbound address.
- [ ] Confirm whether `legalId` is the company national ID.
- [ ] Documents for `messaging:chapar:post` and `kyc:sms-shahkar-send:get`: request, response, and how a sent code is verified.
- [ ] The correct token refresh address (`/oauth2/token` or `/oauth2/token/refresh`).
- [ ] The time zone of the 23:00–07:00 unavailability of the video service.
- [ ] Sandbox access and its test identities.

### 1.5 Acceptance

Each line needs a real provider answer and explicit live-test authorization. A simulated answer never counts. Owner identity data is used only if the owner enters it.

| # | Evidence |
|---|---|
| K1 | A token request succeeds for each required scope |
| K2 | Individual: matched ownership, received code, stored video result, case `under_review` |
| K3 | Individual: a mismatch and a provider outage are told apart; neither rejects the applicant |
| K4 | Company: three checks stored on three cases, each reviewed on its own |
| K5 | An operator with `kyc:decide` approves and rejects; one without it is refused |
| K6 | After approval, marketplace participation is unchanged |
| K7 | Logs and audit hold no identity number, code, video or credential |

## 2. SMS providers (Finnotech and Magfa)

### 2.1 Current state

- identity-service sends one kind of SMS, the mobile-access code, through its Finnotext adapter (D-139, D-140). SMS for sign-in, account recovery and security notices is approved but not built; a recovery request answers that SMS is deferred.
- notification-service has no send logic. Nothing exists for Magfa.
- D-139 names Finnotech as the provider for authentication messages. Using Magfa for them needs an owner decision.

### 2.2 Two separate lanes

| | Authentication codes | Operational messages |
|---|---|---|
| Owner of content and lifetime | identity-service | notification-service |
| Template | Fixed, purpose-bound | Versioned, Persian (D-097) |
| Retry | A timeout is not retried (D-140). The user asks for a new code | D-077 and D-094: at most 5 attempts within 24 hours |
| Stored | Challenge, provider reference, outcome. **Never the code or the text** | Template version, variables allowed for the recipient, outcome |
| Limits | OTP rules of `user-registration-authentication.md` §5.2 | Own limits, so that notifications cannot exhaust the code budget |
| Provider switch | Only after a definite refusal, and never the same code twice | §2.4 |

### 2.3 What every adapter provides

An adapter translates; it holds no business rule. Each reports exactly one outcome per attempt:

| Outcome | Meaning | Follow-up |
|---|---|---|
| `accepted` | The provider took the message and gave a reference | Not proof of delivery |
| `refused` | The provider definitely did not take it | May be retried or switched |
| `unknown` | Timeout or unreadable answer | The message may have been sent. No automatic resend unless the provider documents duplicate protection |
| `unavailable` | Not configured, disabled or not entitled | No call was made |

Delivery is a separate fact, `delivered`, `undelivered` or `not_reported`, and is taken only from what the provider documents.

Also required: a stable message key checked before every attempt; per-provider rate limits; health derived from real outcomes, not from a stored credential; masked numbers in logs; an audit entry for every configuration change without secret values.

### 2.4 Primary and secondary provider

- The primary provider is configuration, chosen by the owner. It is not chosen in code.
- A switch happens only after `refused` or `unavailable`. After `unknown` it could send twice, so it does not happen.
- D-077 rules out automatic **channel** failover. Automatic **provider** failover inside the SMS channel is not decided and needs owner approval.

### 2.5 Credentials

- Vault only, following the Finnotech store (D-139, TASK 11B): one path per provider, check-and-set writes, write-only fields in Admin, version history without values.
- Separate Vault roles for managing and for reading. No role reads both providers' credentials unless it sends through both.
- No credential in the database, environment, repository, logs or chat. The owner enters it in Admin.
- Managing Magfa credentials and alert recipients needs permission keys that do not exist. Until the owner approves them, no screen or route is opened.

### 2.6 Needed from each provider's documents

- [ ] Hosts, test environment and address allow-list
- [ ] Authentication and credential lifetime
- [ ] Sender lines and which message kinds each may carry
- [ ] Template registration or approval
- [ ] Send request, response, message reference and error codes
- [ ] Duplicate protection, or a statement that there is none
- [ ] Delivery status: query or callback, how a callback is authenticated, retention
- [ ] Rate limits, message length and Persian text segments
- [ ] Balance or quota query

## 3. Configuration synchronization alerts

Agent2 owns the events (D-157, D-171, PR #40). This section only fixes what a consumer must respect.

| Event | When | Payload |
|---|---|---|
| `config.sync_stale` | 300 s without a successful synchronization | `service`, `age_seconds` (null if never synchronized), `applied_version_no` |
| `config.sync_blocked` | 900 s; new publications and activations are refused | same |
| `config.sync_recovered` | After a successful validated synchronization | same |

- Each event is written once per outage and level, in the outbox, with a unique `event_id`. That id is the duplicate key per recipient and channel. `aggregate_id` is a fixed service value and identifies no outage.
- Two services report on their own, so one cause can raise two alerts.
- Channels: in-app, organizational email **and** SMS. One channel failing does not stop the others, and an emitted event is not a delivered alert.
- The notification service must not depend on `config-service` to deliver these events, or the alert fails together with what it reports.
- If the reporting service, the message broker or the notification service is itself down, no alert is sent. Covering that needs a monitor outside this path, which is not decided.

## 4. Assignment

| Work | Owner | Waits for |
|---|---|---|
| KYC and KYB integration, Vault roles and credential store | Agent1 | §1.4 |
| Alert events | Agent2 | PR #40 |
| Notification service, both SMS adapters, recipients, delivery records | Agent3 (not started) | §2.6 and the decisions below |

Admin commands that Agent3 adds must use the operator contract of D-161. No service opens its own route around it.

**Owner decisions:** the primary provider; automatic provider failover; Magfa for authentication codes; permission keys for Magfa credentials and alert recipients; the recipient list; retention of delivery records; a monitor outside the alert path; whether company checks may run before the signatories scope is granted.
