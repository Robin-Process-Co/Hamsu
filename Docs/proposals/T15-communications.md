# TASK 15 — Communications and support: permission matrix and owner decisions

**Status:** Policies of §2 approved (D-178); everything else is a proposal. Approved architecture: D-173. Endpoint and event contracts: `T15-contracts.md`.

## 1. Permission matrix

Approved on 2026-12-24 (D-173 amendment). The catalog is `rbac.md` §15; it is not repeated here. The keys use the canonical Admin roles and permissions: no second user or role system, no grant written by code, none for the Super Admin. Authorized administrators assign them on `/security/permissions`, which lists them only where `COMMUNICATION_GRANTS_ENABLED=true` (unset until acceptance).

## 2. Approved policies (Decision D-178) and their state

Nothing below is active or operationally accepted. "Tested" means automated tests with synthetic providers, storage, scanner and representation.

| # | Policy | State | Missing before use |
|---|---|---|---|
| 1 | Contact verification | implemented, tested; on for stage only (D-359, `CONTACT_VERIFICATION_ENABLED`), off elsewhere; parameters approved | published text, SMS adapter (§3A), operator authorization |
| 2 | 60-minute reminder | implemented, tested | publication of the approved text |
| 3 | Recovery on three channels | implemented, tested | recipients, publication, providers |
| 4 | Cancel obsolete alerts | implemented, tested, always on | — |
| 5 | Independent monitoring | **moved to infrastructure (Agent1), owner 2026-12-25**; not a TASK 15 completion requirement | — |
| 6 | Independent publication | implemented, tested | operator authorization |
| 7 | 180-day delivery retention | implemented, tested, off (`RETENTION_CLEANUP_ENABLED`) | operational authorization |
| 8 | 2-year ticket retention | implemented, tested, off | operational authorization; closing rule for resolved tickets |
| 9 | Reopen within 7 days | implemented, tested; routes closed | activation |
| 10 | Manual assignment | implemented, tested | Admin authorization; check that an assignee is an operator |
| 11 | Asynchronous conversation | implemented, tested; routes closed | activation |
| 12 | Organization visibility | rules implemented, tested; representation port answers no | identity-service representation, who grants access |
| 13 | Attachment limits | implemented, tested; no upload route | shared storage and scanner |
| 14 | Two uploads | implemented, tested | upload route |
| 15 | Rescan | age rule implemented, tested; signature rule tested with synthetic versions | scanner version query (not offered yet) |
| 16 | International SMS off | enforced | provider document |
| 17 | Authentication OTP unchanged | no identity-service change | — |
| 18 | Applicant-only identity notices | not built: no approved identity event exists | events, mapping, text, channels |

### Verification parameters (approved 2026-12-25, team contacts only)

Six random digits; valid 5 minutes; 60 s between sends to one address; 5 failed attempts per challenge; 5 requests an hour for each requesting operator and, independently, for each normalized address, counted over replaced and failed challenges and serialized against parallel requests. Single use; consumption and attempt counting are atomic. A code is bound (keyed HMAC) to its challenge, operator, contact, channel, address and purpose. A newer code that may have arrived replaces the older one; a send that certainly failed replaces nothing. A changed address voids outstanding codes and the verified state. **Not modelled:** an organization binding, because team contacts belong to no organization record.

### Recipient and routing management (owner, 2026-12-25)

Authorized administrators manage contacts, verification, groups (create, enable, disable), membership, routes per event and channel, and the escalation group in the Admin Panel. No person, number or address is in code, and naming people is not a development prerequisite. Membership grants no permission. The event types are the publisher contract and are not created in the Panel. A route has no second approver today; templates and the support policy do.

### Support working hours and SLA (owner, 2026-12-25)

| Item | Behavior |
|---|---|
| Configured in the Panel (`support:manage`) | time zone, working intervals per weekday, holidays, categories, first-response and resolution targets per priority, at-risk share, escalation group |
| Publication | versioned draft, published by an operator who did not write it, except by the Super Admin in one-person mode, the default (D-352; only the Super Admin changes the mode, audited); a prepared draft that nobody has saved is saved by one operator first (unchanged is allowed) and published by another; published versions never change. No version ships with code |
| First-response defaults of a new draft | critical 30, high 120, normal 480, low 1440 working minutes; editable |
| Resolution targets | empty; none is approved |
| Outside working hours | every priority, critical included, counts working time only: a critical ticket filed after closing is due 30 working minutes after the next opening. A publisher may set a priority to `elapsed`, which is a round-the-clock promise; nothing does so by default |
| First response | the first reply the customer can see; an internal note or a status change is not one |
| New ticket | priority `normal`; `support:manage` changes priority and category |
| History | each ticket stores its policy version and due instants; a later version changes no existing ticket; a priority change recounts from creation under the ticket's own version |
| Waiting for the customer, reopening | the clock does not pause and due instants do not move (pausing is not approved) |
| Customer | sees no target. Operators see them only once a version is published |
| Built, off | the message of an overdue first response (`SUPPORT_ESCALATION_MESSAGES_ENABLED`); lists show *at risk* and *breached*. No other escalation level sends a message |

The settings live in `notification-service` as versioned rows with two-person publication, the pattern of the approved configuration platform. That platform's registry holds scalar marketplace settings for two other services, so it was not extended.

### Keys, backup and monitoring ownership (owner, 2026-12-25)

Agent1 owns key management (Vault), backup and restore, and external availability monitoring. TASK 15 builds none of these. The 90-day rotation of §3B is the approved baseline for eligible keys; no key is rotated by this decision.

### Proposed values awaiting approval

- Upload slot lease 10 minutes; rescan retry 10 minutes; a file overdue for its scan cannot be downloaded.

### Approved Persian bodies (owner, 2026-12-25; drafts until published)

`{{started_at}}` is the start of the outage, `{{recovered_at}}` the recovery time, `{{version_no}}` the applied configuration version. Migration V9 stores them as draft version 2.

| Key | Body |
|---|---|
| `config.sync_stale` | همسو: همگام‌سازی تنظیمات سرویس {{service_name}} از {{started_at}} با مشکل مواجه شده است. آخرین نسخه معتبر: {{version_no}}. |
| `config.sync_blocked` | همسو: به دلیل تداوم اختلال در همگام‌سازی تنظیمات سرویس {{service_name}}، انتشار فرصت‌های جدید و فعال‌سازی رقابت‌ها موقتاً متوقف شده است. آخرین نسخه معتبر: {{version_no}}. |
| `config.sync_reminder` | همسو: اختلال در همگام‌سازی تنظیمات سرویس {{service_name}} که از {{started_at}} آغاز شده، همچنان ادامه دارد. لطفاً وضعیت سرویس را بررسی کنید. |
| `config.sync_recovered` | همسو: اختلال در همگام‌سازی تنظیمات سرویس {{service_name}} در {{recovered_at}} برطرف شد. نسخه معتبر فعلی: {{version_no}}. |

Email and in-app subjects are carried over from the earlier drafts and are **not approved**. The verification code message (in code) is not approved either.

**900-second notice without a restriction** (`config.sync_blocked.unrestricted`, owner, 2026-12-25; migration V10, draft):

- Title (in-app and email): اختلال پایدار در همگام‌سازی تنظیمات سرویس رقابت‌ها
- SMS: همسو: همگام‌سازی تنظیمات سرویس رقابت‌ها بیش از ۱۵ دقیقه با اختلال مواجه شده است. این اختلال به‌خودی‌خود موجب توقف رقابت‌های جاری نمی‌شود. بررسی فنی ضروری است.
- In-app and email: همگام‌سازی تنظیمات سرویس رقابت‌ها بیش از ۹۰۰ ثانیه با اختلال مواجه شده است. این رخداد به‌خودی‌خود موجب اعمال محدودیت عملیاتی در سرویس رقابت‌ها نمی‌شود. بررسی علت اختلال و بازیابی همگام‌سازی معتبر ضروری است.

**Single restriction** (owner, 2026-12-25; migration V12, drafts):

| Key | Title (in-app, email) | SMS | In-app and email |
|---|---|---|---|
| `config.sync_blocked.publication` | توقف موقت انتشار فرصت‌های جدید | همسو: به‌دلیل اختلال پایدار در همگام‌سازی تنظیمات، انتشار فرصت‌های جدید موقتاً متوقف شده است. | به‌دلیل اختلال بیش از ۹۰۰ ثانیه در همگام‌سازی تنظیمات معتبر، انتشار فرصت‌های جدید موقتاً متوقف شده است. بررسی فنی و بازیابی همگام‌سازی ضروری است. |
| `config.sync_blocked.activation` | توقف موقت فعال‌سازی رقابت‌های جدید | همسو: به‌دلیل اختلال پایدار در همگام‌سازی تنظیمات، فعال‌سازی رقابت‌های جدید موقتاً متوقف شده است. | به‌دلیل اختلال بیش از ۹۰۰ ثانیه در همگام‌سازی تنظیمات معتبر، فعال‌سازی رقابت‌های جدید موقتاً متوقف شده است. بررسی فنی و بازیابی همگام‌سازی ضروری است. |

**Verification code** (owner, 2026-12-25; V12, drafts). `contact.verification`: «همسو: کد تأیید اطلاعات تماس سازمانی شما: {{code}}. این کد را در اختیار دیگران قرار ندهید.» and "Hamsu: Your organizational contact verification code is {{code}}. Do not share this code with anyone." A code is sent only from a published text; an email also needs a published subject, and none is approved. Only `fa-IR` can be published: the English draft is registered and nothing sends it.

**Which critical text is used** (owner, 2026-12-25; replaces the reading of CFG §14.4 rule 10, which was not approved). Only a usable `restricted_operations` list decides; nothing is inferred from the service name, the severity or the duration.

| List in the critical event | Restriction shown | Critical text |
|---|---|---|
| publication and activation | both | both-operation text |
| one of the two | that one | that single text |
| empty | none | the notice without a restriction for `competition-service`; no approved text for `opportunity-service` |
| missing, not a list, an unknown or repeated name, `restriction_active` disagreeing, any entry from `competition-service` | **unknown** | `config.sync_blocked.unknown` (draft until published) |

The incident, its 300-second warning, reminder, recovery and cancellation are unaffected. CFG §14.4 rule 10 is still to be corrected on PR #40 by Agent2; this service already follows the rule above. Both producers on that branch send the list on every event.

## 2A. Message, recipient and escalation matrix for owner approval

**Update (REQ-47, relayed by MasterAgent):** every text below for the `config.sync_*` keys and `contact.verification`, marked P or given only in English, is now approved and stored as a draft (migration V18). The payment, identity and support rows have no producer yet and are not registered.

Nothing here grants a permission, names a recipient, publishes a text or activates a route. **Status:** A = wording approved by the owner; P = proposed, not approved. No template of this table is published. Publication needs one writer and a different publisher.

### Subjects and bodies

For a row with no separate SMS text the SMS text is the body. The in-app notification shows the subject as title and the body; SMS has no subject.

| Key (event) | Variables | Subject fa | Subject en (P) | Body fa | Body en (P) |
|---|---|---|---|---|---|
| `config.sync_stale` | service_name, started_at, version_no | P: هشدار: همگام‌سازی پیکربندی متوقف شده است | Warning: configuration synchronization is failing | A (§2) | Hamsu: configuration synchronization of {{service_name}} has been failing since {{started_at}}. Last valid version: {{version_no}}. |
| `config.sync_blocked` | service_name, version_no | P: بحرانی: انتشار و فعال‌سازی متوقف شد | Critical: publication and activation stopped | A (§2) | Hamsu: because synchronization of {{service_name}} keeps failing, publication of new opportunities and activation of competitions are temporarily stopped. Last valid version: {{version_no}}. |
| `config.sync_blocked.publication` | none | A: توقف موقت انتشار فرصت‌های جدید | New opportunity publication temporarily stopped | A, with a separate A SMS | Body: Because synchronization of valid settings has failed for more than 900 seconds, publication of new opportunities is temporarily stopped. Technical review and recovery are required. SMS: Hamsu: publication of new opportunities is temporarily stopped because of a persistent synchronization failure. |
| `config.sync_blocked.activation` | none | A: توقف موقت فعال‌سازی رقابت‌های جدید | New competition activation temporarily stopped | A, with a separate A SMS | Body: Because synchronization of valid settings has failed for more than 900 seconds, activation of new competitions is temporarily stopped. Technical review and recovery are required. SMS: Hamsu: activation of new competitions is temporarily stopped because of a persistent synchronization failure. |
| `config.sync_blocked.unrestricted` | none | A: اختلال پایدار در همگام‌سازی تنظیمات سرویس رقابت‌ها | Persistent synchronization failure in the competition service | A, with a separate A SMS | Body: Configuration synchronization of the competition service has failed for more than 900 seconds. This event itself applies no operational restriction there. The cause must be reviewed and valid synchronization restored. SMS: Hamsu: configuration synchronization of the competition service has failed for more than 15 minutes. This alone stops no running competition. Technical review is required. |
| critical with unknown restriction (`config.sync_blocked.unknown`) | service_name | A: اختلال پایدار در همگام‌سازی تنظیمات | Persistent configuration synchronization failure | A: همسو: همگام‌سازی تنظیمات سرویس {{service_name}} بیش از ۱۵ دقیقه با اختلال مواجه شده است. وضعیت محدودیت عملیاتی مشخص نیست. بررسی فنی ضروری است. | Hamsu: configuration synchronization of {{service_name}} has failed for more than 15 minutes. Whether operations are restricted is unknown. Technical review is required. |
| `config.sync_reminder` | service_name, started_at | P: یادآوری: اختلال همگام‌سازی پیکربندی ادامه دارد | Reminder: synchronization failure continues | A (§2) | Hamsu: synchronization of {{service_name}}, failing since {{started_at}}, is still failing. Please check the service. |
| `config.sync_recovered` | service_name, recovered_at, version_no | P: رفع شد: همگام‌سازی پیکربندی برقرار است | Resolved: configuration synchronization restored | A (§2) | Hamsu: the synchronization failure of {{service_name}} was resolved at {{recovered_at}}. Current valid version: {{version_no}}. |
| `contact.verification` | code | A: کد تأیید همسو | Hamsu verification code | A (registered draft) | A (registered draft, publishable; only `fa-IR` is delivered) |
| `payment.confirmed` | none | P: تأیید پرداخت | Payment confirmed | P: پرداخت شما تأیید شد. برای مشاهده وارد همسو شوید. | Your payment was confirmed. Sign in to Hamsu to view it. |
| `payment.confirmation_withdrawn` | none | P: تغییر وضعیت پرداخت | Payment status changed | P: تأیید پرداخت شما برداشته شد. برای مشاهده وارد همسو شوید. | The confirmation of your payment was withdrawn. Sign in to Hamsu to view it. |
| identity (received, information needed, approved, rejected) | none | P: وضعیت درخواست شما | Your application | P: وضعیت درخواست شما تغییر کرد. برای مشاهده وارد همسو شوید. | Your application changed. Sign in to Hamsu to view it. |
| support reply | none | P: پاسخ پشتیبانی | Support replied | P: به درخواست شما پاسخ داده شد. | Your request has a reply. |

The verification email is disabled until its subject and body are published.

### Recipient groups (proposed names; no member is assigned)

| Group | Who | Membership |
|---|---|---|
| `technical-incidents` | people responsible for the services | added by name by an authorized manager; no role gives it |
| `restriction-operations` | people who act on a stopped marketplace operation | same |

### Routing and escalation (principles approved; these exact rules await approval)

| Moment | Route key | Groups | Channels |
|---|---|---|---|
| warning (300 s) | `config.sync_stale` | technical-incidents | in-app, SMS, email |
| critical, confirmed restriction (900 s) | `config.sync_blocked` | both groups | in-app, SMS, email |
| critical, no or unknown restriction | `config.sync_stale` | technical-incidents | in-app, SMS, email |
| one reminder, 60 minutes, same incident | as the alert it follows | same | in-app, SMS, email |
| recovery | none of its own | those this incident's alerts addressed and who are still active, verified and routed | in-app, SMS, email |
| after that | — | nobody: no repeat, no further escalation | — |

In-app is the Admin feed. A channel without a recipient is recorded as `NO_RECIPIENT`.

| Other event | Recipient and authorization | Channel, priority | Expiry, retry, dedupe | Cancel | Never contains |
|---|---|---|---|---|---|
| payment events (finance contract not accepted) | the authorized relevant invoice party, checked at send | confirmed: in-app, normal; withdrawn: in-app and email, critical | 24 h, 5 attempts, event id | a withdrawal cancels an unsent confirmation | amounts, other parties, correction reason (D-179) |
| identity events (contract not accepted) | the applicant only | in-app, email; normal | 24 h, 5 attempts, application and state | a later state | identity data, reasons |
| support reply | the ticket creator and explicitly authorized representatives, checked at send | in-app; normal | no expiry proposed; message id | ticket closed | message text, files, internal notes |
| contact verification | the contact being verified | that channel | code 5 minutes, no automatic resend | a newer code | anything but the code |

Operational alerts: priority critical; expiry 24 h; at most 5 attempts (after 60 s, 5 min, 15 min, 1 h) when refused or unavailable; `unknown` is never resent; dedupe `<incident_id>:<event_type>`; no personal or financial data.

### Still open

See the decision matrix in §3C.

## 3. Outages the alert path cannot report

**Handed to Agent1 (owner, 2026-12-25).** External monitoring, its provider, budget, receiver and recipients are infrastructure work. `notification-service` keeps `/health`, `/ready` and `/internal/v1/ops/status` (not routed by the gateway) and depends on no external monitor. The text below is the handover record; the script stays until Agent1 decides.

`infra/scripts/notification-monitor.mjs` probes the broker, the service (`/internal/v1/ops/status`, no gateway route), its consumer and delivery worker, the backlog and the dead-letter queue. It runs as its own process, so a failing broker or notification service is what it reports, not what stops it. Nothing is deployed or scheduled.

### Architecture (outbound-only approved in principle, owner 2026-12-25)

No inbound tunnel, no new public port, no management interface exposed. The probe runs on the Hamsu host and sends each report outward over HTTPS, signed (HMAC-SHA256, time inside the signed body) with a key to be held in Vault, names that key in each report, and the receiver refuses a report older than the silence limit; it sends nothing without a key or over plain HTTP, follows no redirect, and carries failure names, counts, one id per failure and times only. An off-host receiver alerts on a failure report, a bad or old signature, and **silence**, which is how a host outage or a stopped probe is seen.

| Item | Proposal awaiting approval |
|---|---|
| Location of the receiver | a different provider from the Hamsu host |
| Destination | one HTTPS endpoint of a dead-man monitoring service, or a small self-run receiver; no provider is selected |
| Interval and thresholds | every 60 s; alert after 3 failing runs or 5 minutes of silence; recover after 2 good runs; worker silent 120 s, oldest due 900 s, queue 100, any dead letter |
| Recipients | named technical on-call, then the owner after 15 minutes without acknowledgement; names are the owner's choice |
| Delivery | the receiver's own email or SMS; never Hamsu's SMS, SMTP or broker |
| Operating cost | a hosted heartbeat plan, or one small host plus its upkeep; no price is stated without a chosen provider's quote |
| Key delivery (Agent1's plan, nothing provisioned) | an own Vault path, generated on the host and never printed; a read-only role for the probe only, not the service role; delivered as a file. The receiver's copy needs a channel the owner approves. Option: an asymmetric signature, so no secret is shared (not built) |
| Credentials | read-only broker user (monitoring rights, no configure, write or message access) and the signing key, both in Vault; the status route still needs a service credential under D-163 |
| Weakness | a compromised Hamsu host can send false "healthy" reports |

Simulated answers test the evaluation only. No independent monitoring is accepted before an outage drill. The script alerts on the first failing run; counting 3 runs follows approval.

## 3A. SMS providers: official documentation and integration contract (Finnotech, Magfa)

This section is the canonical reference for both providers. Do not ask the owner for these documents again; ask only for the items in §3A.5. The source files stay out of the repository.

| Stage (2026-12-25) | Magfa SMS | Finnotech SMS | Finnotech KYC/KYB |
|---|---|---|---|
| documentation received | yes | yes | yes |
| reviewed | yes | yes | earlier under D-139/D-140 (identity owner); rechecked here |
| integration designed | §3A.3 (proposed) | OTP only; no operational design possible | D-140 |
| implemented | adapter, off by default (§3A.3); no delivery poller | authentication OTP in identity-service only | identity-service, D-140 |
| tested against the provider | no | no | no |
| live integration activated | no | no | no |

| Source file (local, project root of the main checkout, untracked) | Content and version | SHA-256 |
|---|---|---|
| `Magfa.txt` (received 2026-12-25) | guide of the HTTP v2 service (REST/JSON, Persian); no version number or date inside | `21bf0fd172534831e73455cb414ecadcae93151e586f267e08069435f63fd0d7` |
| `Hamsu-Finnotech-05.zip` (the owner's message calls it `…(2).zip`) | 11 selected operations of the public OpenAPI `docs.finnotech.ir/openapi-public.json`, extracted 2026-12-18, plus an index; its `Contracts-EN` file is a work prompt, not provider documentation | `22ee42507f8cca57f42a2fd240b75c09280fabfa036694d2d40bf03dc4b56cae`; inner source digest `d57fa3e1…0db3`, the one D-140 records |

### 3A.1 Magfa HTTP v2

**Base and authentication.** `https://sms.magfa.com/api/http/sms/v2`, HTTPS, HTTP Basic with user `USERNAME/DOMAIN` and the **service password** generated in the Magfa panel (not the panel login password). JSON answers, UTF-8 only, compression optional.

**Prerequisites.** A Magfa account; a sender line whose end-user identity is registered and approved in the panel; the service password; credit; optionally an allow-list of source addresses in the panel (other sources are then refused, code 29).

| Method and path | Parameters | Answer |
|---|---|---|
| `GET /balance` | none | `status`, `balance` (long) |
| `POST /send` (JSON or form) | required arrays `senders`, `recipients`, `messages`; optional `encodings` (0 auto, 2 Persian, 5 8-bit, 6 binary), `uids` (long, the caller's id per message), `udhs`; at most 100 recipients; one-to-many or equal-length arrays | `status`; `messages[]`: `status`, `id`, `userId`, `parts`, `tariff`, `alphabet` (`DEFAULT` or `UCS2`), `recipient` |
| `GET /mid/{uid}` | `uid` required | `status`, `mid` (the message id, or `-1` when not found) |
| `GET /statuses/{mid,...}` | up to 100 ids, comma separated | `status`; `dlrs[]`: `mid`, `status`, `date` (`yyyy-mm-dd hh:mm:ss`) |
| `GET /messages[/{count}]` | inbound messages, at most 100 | `status`; `messages[]`: `body`, `senderNumber`, `recipientNumber`, `date`. Hamsu does not use it |

Numbers: sender `3000…`, `983000…`, `+983000…`; recipient `09…`, `989…`, `+989…`, `9…`. Length: Persian 70 characters for one part and 67 per part of a long message; Latin 160 and 153; one non-ASCII character makes the message Persian; price follows parts and the account tariff.

**Delivery status** (`statuses`): `-1` unknown id or more than 24 hours since sending; `0` no report yet; `1` delivered to the handset; `2` not delivered to the handset; `8` reached the operator network; `16` did not reach it.

**Error codes** (`status` of the request and of each message; `0` is success):

| Code | Meaning | Code | Meaning |
|---|---|---|---|
| 1 | invalid recipient number | 25 | invalid method name |
| 2 | invalid sender number | 27 | recipient on the operator blacklist (advertising) |
| 3 | invalid encoding | 28 | recipient blocked by prefix |
| 4 | invalid mclass | 29 | source address not allowed |
| 6 | invalid UDH | 30 | more parts than allowed (265) |
| 8 | outside the advertising window 07:00–22:00 | 31 | malformed JSON |
| 13 | empty content | 33 | recipient blocked this sender (`لغو ۱۱`) |
| 14 | insufficient credit | 34 | no approved information for this number |
| 15 | internal fault while sending; "send again" | 35 | invalid character in the text |
| 16 / 17 | account inactive / expired | 101–105, 109, 110 | array length mismatch |
| 18 / 19 | wrong username or password / invalid request (username, password, domain) | 106 / 108 | empty recipients / senders |
| 20 / 22 | sender not owned / service not enabled | 107 | too many recipients |
| 23 | cannot take a new request now; "send again" | | |
| 24 | invalid or older than one day message id | | |

### 3A.2 Finnotech

Hosts `https://api.finnotech.ir` (production) and `https://sandboxapi.finnotech.ir` (sandbox). Services use `Authorization: Bearer` (client-credentials token); the token calls use Basic `client_id:client_secret`. Envelope: `responseCode`, `trackId`, `status` (`DONE`/`FAILED`), `result`, `error{code,message}`; documented HTTP answers 200, 400, 401. `trackId` is at most 40 alphanumeric characters and is a correlation id; no document makes it a duplicate guard. Paths below are under `/{service}/v2/clients/{clientId}/`; `*` is required.

| Operation | Request | Result fields |
|---|---|---|
| `POST /dev/v2/oauth2/token` | `grant_type*`, `nid*`, `scopes*`, `bank`, `additionalInfo` | `value`, `scopes`, `lifeTime` (ms), `creationDate` (Jalali), `refreshToken` |
| `POST /dev/v2/oauth2/token/refresh` | `grant_type*`, `token_type*`, `refresh_token*` | not called: the path and its own description disagree (D-140) |
| `GET facility …/shahkar/verify` | `mobile*`, `nationalCode*`, `trackId` | `isValid` |
| `POST facility …/finnotextOtp` | query `trackId*`; JSON `from*`, `to*`, `message*`, `templateId` | `numberOfRecords`, `numberOfParts`; **no message id and no status** |
| `GET kyc …/identificationInquiry` | `nationalCode*`, `birthDate*`, `trackId` | names, birth date, father, life status, gender, identity numbers, issue office |
| `POST kyc …/ocr` | `trackId*`; multipart `cardImage*` (jpg), `type*` (`uploadCardFront`/`uploadCardBack`) | card fields and `docType` |
| `POST kyc …/compareLiveVideoWithNationalCard` | `trackId*`; multipart `video*` (≤5 MB), `nationalCode*`, `birthDate*`, `serialNumber*`, `speechText` | `faceVerification`, `liveness`, `speechSimilarity`, `printLiveness`, `replayLiveness`, `trackingCode`; unavailable 23:00–07:00 (time zone not stated). The provider states thresholds; D-119 does not adopt them |
| `GET kyb …/companyInfo`, `…/boardMembers`, `…/authorizedSignatories` | `companyId*`, `trackId` | registration data; members and shareholders; signature rules |
| `GET kyb …/matchLegalIdWithMembers` | `nationalCode*`, `legalId*`, `trackId` | `isMatched`, `positions`; gated (D-140) |

KYC, KYB and authentication belong to identity-service; D-139 and D-140, with their amendments, govern them. Contracted scopes (D-140, TASK 11) **do not include** `facility:finnotext-otp:post`, and on 2026-12-21 Finnotech's edge answered 403 to the development host.

**Finnotech and operational SMS.** The only SMS operation supplied is for verification codes, it is not in the contracted scopes, and it returns neither a message id nor a delivery status. The contract lists `messaging:chapar:post`, which the public specification does not contain. Operational alerts therefore cannot be built on Finnotech yet (D-171 keeps both providers).

**Update (D-351).** The public OpenAPI now also describes `POST /facility/v2/clients/{clientId}/finnotext` (scope `facility:finnotext:post`; `from`, `to[]`, `message[]`, optional `templateId`) and `GET …/finnotextInquiry` (scope `facility:finnotext-inquiry:get`; `inquiryTrackId` = the send's `trackId`; status -1 error, 0 waiting, 1 sent, 10 sent with error, 24 delivered, 100 not reportable). `delivery/finnotech.ts` implements both against a local fake, off by default (`FINNOTECH_SMS_ENABLED`), with a token file for these two scopes only. It was never called live. Before a live send: both scopes in the contract, a sender line, the server address accepted by Finnotech, and the token delivery by identity-service. No message length limit, error-code list or duplicate protection is documented: a timeout stays `unknown` and is never resent. While failover is off, one-time codes (access code and result confirmation) go through Magfa only, whatever the default; with failover on they follow the default provider (D-358).

### 3A.3 Magfa adapter (built against a local fake; off by default; never called live)

With credentials delivered, the balance inquiry and delivery-report reads reach the provider even while sending is off; neither sends a message.

`delivery/magfa.ts`, behind `ChannelProvider` of notification-service, plain HTTPS with the runtime's `fetch`: no new dependency. The OTP path of identity-service is not touched.

| Topic | Rule |
|---|---|
| configuration | credentials (`domain`, `username`, service `password`) in the file `MAGFA_SETTINGS_FILE`, written by the Admin Panel (write only) to Vault `secret/dev/main/magfa` and rendered for this service; an empty entry is "not configured"; sender line, enable and default held by the Admin Panel (`sms_provider`); `MAGFA_SMS_ENABLED=true` is the deployment switch, which the Panel cannot override. Anything missing → `unavailable` |
| caller id | numeric `uid` derived from the message key (first 52 bits of SHA-256): the same after a restart, nothing to store |
| accepted | request and message `status` 0 with an `id`; keep the id. Acceptance is not delivery |
| refused | a status of §3A.1 that says the message was not taken, in an answer that is not a server error, or no connection made (name not resolved, refused). Like every refusal, retried within the 5 attempts of D-077 |
| unknown | timeout, broken connection, unreadable answer, code 15 (its wording does not say the message was not taken), any other undocumented or unrelated code, and every HTTP 5xx answer of either provider. Never resent |
| reconciliation | `GET /mid/{uid}`: a positive `mid` with `status` 0 → accepted. `-1` or an error leaves it `unknown`: the guide does not say `-1` proves the message was never taken. No automatic resend and no provider switch for an unknown outcome |
| delivery reports | poll `statuses` within 24 hours of sending: 1 → delivered; 2, 16 → not delivered; 8 → in transit; 0 → no change; -1 → no more polling, stays unreported |
| logs | provider code and our ids only; never number, text, credentials or `Authorization` |

The worker asks `report` for accepted and unknown records, at most every 5 minutes within 24 hours of sending, and keeps the answer in `delivery_state`; after that an unconfirmed accepted record is `unreported`. It never sends. `GET /balance` is an audited operator inquiry.

**Failover (D-358, V35).** Off until an administrator turns it on in the Panel (`sms-failover`, audited). The first provider is the default, the second the other one; it is used only while it is enabled, switched on, has credentials and a sender line. A message goes to the second once, and only after the first definitely did not take it (`refused`, or no call was made) or confirmed that it was not delivered. A timeout, an unreadable answer and an unknown delivery state never do. A queued record keeps its lifetime and attempt limit. A record moved to the second provider never returns to the first: without the second one it waits for another attempt. It is turned on only while the second provider is ready. With it on, codes follow the default while that one is switched on and has credentials and a sender line, and stay on Magfa otherwise; a missing setting counts as off. A moved record whose second provider is gone is tried five times in all and then ends as failed, before its 24 hours. Magfa's guide does not say that its delivery states 2 and 16 are final, so a message resent after one of them can still arrive twice. A refusal of the number itself or by its holder is not tried on the second provider. Each attempt records its provider, outcome and error code, and the record why it moved. A code (access or confirmation) goes to the second only on a definite refusal in the same request: the same code under the same message key, never after a delivery report. Test messages and contact verification do not fail over. Finnotech stays switched off until its availability, contract and technical fit are verified.

### 3A.4 Acceptance and testing

Tests with a local fake of the documented answers: accepted with id; each error class; 23 retried; 15 and timeout → `unknown`, never resent; reconciliation found and not found; every delivery status; duplicate `uid`, restart and redelivery send once; no number, text or credential in logs (the adapter logs nothing). Then, with owner authorization, credentials in Vault and one consented test number: balance, one send, its delivery report, and one forced timeout with `mid`. Mock results are not provider acceptance.

### 3A.5 Open provider questions

| Provider | Missing or undocumented |
|---|---|
| Magfa | whether a repeated `uid` is accepted after a refused send; whether `uid` must be unique and what a repeated `uid` does (the guide calls it unique but states no rejection); its range; how long `mid` finds it; when `-1` can be trusted; rate and connection limits; timeouts; a test facility; callbacks (none documented); time zone of `date` |
| Magfa, account | which sender line is a service (not advertising) line, so codes 8, 27 and 33 do not stop operational alerts |
| Finnotech | specification of `messaging:chapar:post`; specification of `finnotextInquiry` (named by the OTP page, not supplied); the response-code catalogue (console download); rate limits; whether an OTP line may carry operational text; unblocking the server's address |

### 3A.6 Carried from PR #43 (PROPOSED, not approved)

Taken over from an earlier requirements note; only what §3A does not already say.

| Topic | Proposal |
|---|---|
| two lanes | authentication codes (identity-service: fixed template, no retry after a timeout, its own limits, code and text never stored) stay apart from operational messages (notification-service); notifications must not exhaust the code budget. Magfa for authentication codes needs an owner decision |
| primary provider | **Magfa is the default** (owner decision 2026-12-25; D-171 amendment). Enable and default are set in the Admin Panel. Failover: D-358, §3A.3 |
| credentials | one Vault path per provider, check-and-set writes, write-only Admin fields, version history without values, separate managing and reading roles, audit of every change. Managing them needs permission keys that do not exist |
| adapter duties | per-provider rate limits; health from real outcomes, not from a stored credential; delivery as `delivered`, `undelivered` or `not_reported`, only from what the provider documents |
| alerts | two services report on their own, so one cause can raise two incidents. If the reporting service, broker or notification service is down, no alert leaves: that needs a monitor outside this path |

**Report reads (D-357).** `GET support/reports/figures` (`support:reports_view`; priority, category and status filters) gives P-01 to P-03 of the KPI draft, `GET reports/messages` (`communications:delivery_view`; channel filter) P-04 and P-05. `from` and `to` are Tehran days, at most 366. Aggregates only, marked `draft`, with the filters echoed. A true count from 1 to 4 is answered as "<5" (rule 0.6, threshold five, by MasterAgent ruling as a proposal the owner may relax); zero and every other count are exact. A small count can still be worked out from other figures, filters or overlapping periods, and the older `support/reports` counts by status are answered the same way. Closures and reopenings are counted from the ticket history, so those from before it existed (V8) are not counted. An unknown category gives empty figures. Waiting tickets are as they stand when read; notification records removed by retention are no longer counted (those with an unknown outcome are kept and counted). The definitions are still under the owner's review. Screens, charts and export are not built.

## Documented disruptions (D-325, D-356)

`notification-service` keeps each report (`platform` or `sms`, a closed interval in the past, reason, evidence) and its confirmation or rejection (V36); a decided record does not change and there is no correction or withdrawal. The Super Admin may confirm their own report, anybody else only another operator's. A confirmation publishes `confirmation.disruption_validated` once, through the outbox, with `disruption_id`, `scope`, `started_at`, `ended_at`, `validated_at`: no evidence, reason or operator. Deadlines are moved by `competition-service`. Only the consumer in `competition-service` binds the event. Until it does, the broker returns it: it stays pending in the outbox, a log entry says so after five minutes, and it goes out by itself once the consumer is bound. Until then a confirmed disruption moves no deadline. Admin screens are not built.

## 3B. Keys of TASK 15 (90-day baseline approved; nothing is rotated)

The 90-day baseline is approved for eligible keys (owner, 2026-12-25); no automatic rotation exists for any key. Retained backups must stay readable: an old key is retired only when no row and no restorable backup needs it.

| Key, purpose | Owner; storage | Interval; version | Old key kept | Emergency revocation | Re-encryption or migration | Rollback and recovery |
|---|---|---|---|---|---|---|
| contact encryption (AES-256-GCM) | infrastructure; Vault, delivered as `CONTACT_KEYS_FILE` | 90 days; key id stored in every value | until no row and no restorable backup names it | add new, move `active`, re-encrypt at once, remove old | batch re-encryption, **tool not built** | previous file restores reading; restore drill opens a contact from a restored database |
| contact duplicate index (HMAC) | same file | not on a schedule; one version | none | replace and re-index in a window with contact changes closed | every index recomputed, **tool not built**; outstanding codes void | restore database and key file together |
| verification code MAC | derived from the index key | with it | none (codes live 5 min) | with the index key | none | request a new code |
| download link signing | infrastructure; Vault, `SUPPORT_DOWNLOAD_SIGNING_KEY_FILE` | 90 days; single key | none: links live 5 min | replace the file | none | replace again; open links are reissued |
| monitor report signing | infrastructure; Vault and the receiver | 90 days; receiver accepts two during a change | one change window | drop the old key at the receiver | none | restore the previous key at the receiver |

A missing or unreadable key refuses the operation; there is no fallback. Not covered by this schedule, each with its own lifecycle: SMS provider secrets, SMTP password, broker and database credentials, and the Admin operator signing keys (Agent1, D-163).

## 3C. Open owner decisions

| # | Decision | Recommendation | Until decided |
|---|---|---|---|
| 1 | proposed subjects and English texts of §2A | approve or edit | nothing proposed is publishable |
| 2 | a text for a critical outage with unknown restriction | approve the proposed one | no 900 s message; warning, reminder, recovery go |
| 3 | the two group names and routing rules of §2A (members are chosen later in the Panel) | approve | proposals only |
| 4 | SMS failover (Magfa is the default, decided 2026-12-25; documents reviewed, §3A) | decided: D-358, §3A.3 | off until turned on |
| 5 | closing rule for resolved tickets; who grants organization ticket access | — | routes closed |

Closed or moved: permission holders and recipients (assigned in the Panel), monitoring (Agent1), rotation baseline (approved) and custody (infrastructure and security), backup retention (Agent1), categories, hours and SLA (configured in the Panel).

## 3D. SLA policy ownership (proposed; not an approved architecture)

The implementation stays as it is until this is decided.

| Question | A — `notification-service` owns support policy (recommended) | B — `config-service` holds versioned domain documents |
|---|---|---|
| Authoritative source | `support_policy_version`; `config-service` stays authoritative for marketplace settings only | `config-service`; `notification-service` keeps a replica |
| Publication and approval | draft, then a different operator publishes (built) | existing draft, approval and publication screens, extended to documents |
| Immutable versions | enforced by a database trigger (built) | exists for scalar settings; documents to be built |
| Effective date | the publication instant; a future date is not built | the same work is needed |
| Audit | `communication_audit` and the version rows | configuration history |
| Rollback | publish the earlier content as a new version; tickets keep theirs | the same |
| Recovery | restored with the notification database | two databases must be restored consistently |
| Competing sources | none while no setting exists in both | none |
| Cost and failure | a second place where Admin publishes | third consumer: replica, staleness rule (D-157 thresholds), alert path; ticket targets depend on `config-service` |

Reassess A if a second domain needs the same kind of document.

## 3E. SLA decision matrix

Only the four first-response values are approved. Everything marked *proposed* is inactive until a policy is published.

| Case | Priority | First response | Resolution | Clock | Escalation | Staffing |
|---|---|---|---|---|---|---|
| critical security incident | critical | 30 min (approved) | none approved | proposed: `elapsed` | at risk and breach recorded | proposed `elapsed` needs a named on-call; none is committed |
| widespread service outage | critical | 30 min | none approved | proposed: `elapsed` | same | same |
| critical financial operational incident | critical | 30 min | none approved | proposed: `elapsed` | same | same |
| high | high | 2 business hours | none approved | business | same | working hours |
| normal | normal | 8 business hours | none approved | business | same | working hours |
| low | low | 24 business hours | none approved | business | same | working hours |

The three critical cases are categories of one priority. A support ticket is not the incident process of the platform: these targets concern tickets only.

| Event | Effect on deadlines (built) | Alternative awaiting approval |
|---|---|---|
| waiting for customer | none; the clock runs | pause resolution (never first response) and extend by the working time waited |
| reassignment | none | none proposed |
| reopening | none; the original resolution instant stays | a new resolution target from the reopening |
| holiday or weekend | skipped on the business clock, counted on `elapsed` | — |
| new policy or calendar version | existing tickets keep their version and instants | — |
| priority change | recounted from creation under the ticket's own version | — |

The clock is the database server's; the calendar is local to the policy time zone.

**Overdue message (OD-114, V37).** Text `support.response_overdue`, a draft until published (D-352): «مهلت پاسخ یک درخواست پشتیبانی ({reference}) گذشته است. در پنل مدیریت بررسی کنید.», as relayed by MasterAgent; the subject is a proposal. While `SUPPORT_ESCALATION_MESSAGES_ENABLED` is `true`, a first response still missing after its deadline is announced once: the Admin feed and e-mail to the members of the policy's escalation group, SMS only for a `critical` ticket. Breaches recorded more than 24 hours earlier are not announced. The message is queued, and each send made, only while the ticket is open, unanswered and still has the deadline of the recorded breach; otherwise what has not left is cancelled (`TICKET_NO_LONGER_OVERDUE`). The Admin feed item is written when queued and stays. The state shown follows the e-mail and SMS records: `pending`, then `accepted` (the provider's answer, not a delivery), `unknown`, `cancelled` or `failed`. A missing or unverified recipient and an unpublished text are recorded as failures; no ticket content is included.

**Escalation states.** *Approaching* (the at-risk share is used up) and *breached* are recorded once per ticket, target and due instant in `support_escalation`, with the policy version and escalation group. A record is not a message: its message state is `not_enabled` while nothing was queued for it. Only an overdue first response has a message, switched off (OD-114 below): queuing it sets the state to `pending` or, if nothing could be queued, `failed`; what is shown afterwards follows its records (OD-114 below). Nothing is assigned or added as a recipient.

## 3F. Support ticket policy (proposal)

| Matter | Proposal |
|---|---|
| who closes | the assignee or a holder of `support:manage`; today only the assignee can |
| automatic or manual | manual; automatic closing of resolved tickets after the 7-day window is a separate approval. Retention counts from closure, so unclosed tickets are never deleted |
| pause and resume | pause only resolution while waiting for the customer; first response never pauses |
| reopening | keep the first-response result; set a new resolution target from the reopening under the ticket's version |
| organization representative | granted per ticket by a holder of `support:manage`, only while identity-service confirms the representation; revocation by the same key |
| change of representation | access ends at the next request (checked on every read); history keeps who had it |
| escalation recipients and staffing | the group named in the published policy; members chosen in the Panel; being a member creates no on-call duty |

## 4. Settings `notification-service` reads (names only)

| Name | Purpose | When missing or invalid |
|---|---|---|
| `DATABASE_URL` | notification database | workers do not start; requests needing data fail; readiness fails |
| `RABBITMQ_URL` | alert events | workers do not start: no consumption and no dispatch |
| `IDENTITY_BASE_URL` | Main session check | notification center and support answer unavailable |
| `CONTACT_KEYS_FILE` | contact encryption and duplicate index | a contact cannot be added; a queued SMS or email is not sent and is retried |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_FROM`, `SMTP_SETTINGS_PATH`, `SMTP_PASSWORD_FILE`, `SMTP_SECRET_BACKEND` | email, as for the platform (D-122, D-128) | email is not delivered; with the `vault` backend the environment password is never used |
| `SMTP_PASSWORD` | development fallback only | — |
| `NOTIFICATION_CENTER_ENABLED`, `CUSTOMER_SUPPORT_ENABLED` | activation switches | the routes answer 404 |
| `NOTIFICATION_EMAIL_ENABLED` | activation switch, default off | email records are not claimed: they stay pending and expire at their TTL; those still within it are sent when the switch is turned on |
| `SUPPORT_ESCALATION_MESSAGES_ENABLED` | activation switch of the overdue first response message; set nowhere | nothing is queued; breaches are still recorded |
| `CONTACT_VERIFICATION_ENABLED` | activation switch | no code is sent |
| `RETENTION_CLEANUP_ENABLED` | activation switch | nothing is deleted |
| `SUPPORT_DOWNLOAD_SIGNING_KEY_FILE` | file with the key that signs five-minute download links (32+ characters; Vault delivery by Agent1 when attachments are near use) | downloads are refused |
| `TEMPLATE_PUBLICATION_ENABLED` | activation switch | publication is refused; open on stage only (D-287) |
| `NOTIFICATION_MARKET_NOTICES_ENABLED` | activation switch | no marketplace consumer and no queue; off in every environment (§ Marketplace notices) |
| `NOTIFICATION_INVOICE_NOTICES_ENABLED` | activation switch, with the marketplace switch | `fee.invoice_issued` is not bound; off in every environment (§ Issued invoice notice) |
| `NOTIFICATION_CONFIRMATION_SMS_NOTICES_ENABLED` | activation switch, with the marketplace switch | an announced result is told in the application only |
| `NOTIFICATION_CONFIRMATION_EMAIL_NOTICES_ENABLED` | activation switch, with the marketplace switch | a recorded transaction is told in the application only |
| `NOTIFICATION_PAYMENT_NOTICES_ENABLED` | activation switch, with the marketplace switch | `fee.invoice_settlement_changed` is not bound |
| `SERVICE_TOKEN_URL`, `SERVICE_CLIENT_ID`, `SERVICE_CLIENT_SECRET_FILE` | service identity (D-163) | the recipients of a party cannot be read and the event is retried |
| `MAGFA_SMS_ENABLED`, `MAGFA_SETTINGS_FILE` | activation switch and settings file | SMS records are not claimed: they stay pending and expire at their TTL |
| `NOTIFICATION_ACCESS_CODE_SMS_ENABLED` | activation switch of the access-code send | the send answers `unavailable` |
| `NOTIFICATION_ACCESS_CODE_OIDC_ISSUER`, `_JWKS_URL`, `_AUDIENCE`, `_CLIENTS` | service caller of the access-code send | every caller is refused |
| `COMMUNICATION_GRANTS_ENABLED` (Admin Panel) | lists the 12 keys on the permissions page | they cannot be granted |
| `ADMIN_SIGNING_KEYS_FILE`, `ADMIN_OIDC_ISSUER`, `ADMIN_PANEL_CLIENT_ID`, `NOTIFICATION_COMMAND_AUDIENCE`, `NOTIFICATION_COMMAND_CLIENT_ID` | operator command verification (D-161) | every Admin operation is refused |
| `NOTIFICATION_COMMAND_BASE_URL`, `NOTIFICATION_COMMAND_CLIENT_SECRET_FILE`, optional `NOTIFICATION_COMMAND_TOKEN_URL` (Admin Panel) | relay to the service | the Panel answers unavailable |
| `PORT`, `DB_POOL_MAX` | runtime | defaults |

No SMS provider setting is read: the Magfa adapter (§3A.3) is off unless `MAGFA_SMS_ENABLED` and `MAGFA_SETTINGS_FILE` are set, so SMS fails as not configured.

**`CONTACT_KEYS_FILE` format:** JSON `{"active":"<key id>","keys":{"<key id>":"<base64 of 32 random bytes>"},"index":"<base64 of 32 random bytes>"}`. Rotation: add a key and move `active`. Nothing re-encrypts old values, so earlier keys stay in the file. `index` does not rotate; changing it breaks duplicate detection. The 90-day baseline is approved; the tools of §3B are not built.

## 5. Agent4 UI/UX handoff (review not done)

| Route (preview only) | User story |
|---|---|
| Main `#M08` (fa, en) | read notifications, filter unread, mark read |
| Main `#M10` (fa, en) | open a request, follow the conversation, reopen within 7 days, see why it cannot be reopened, attach a file (simulated) |
| Admin `/communications/overview`, `incidents` | see open incidents, reminder time, failed sends |
| Admin `contacts` | add a contact, send and enter a code, deactivate; groups and members |
| Admin `service-levels` | calendar, targets, categories, escalation; save a draft, publish another author's |
| Admin `templates`, `routing` | draft, publish as another writer, route channels |
| Admin `delivery` | status, reason, attempts, cancellation time; retry disabled |
| Admin `support`, `reports` | assign, reply, internal note, history, unread; counts |

Evidence: the `communications-review` CI artifact (screenshots at 320, 390, 768, 1024, 1280, 1440, 1920 and `results.json`). Disabled: uploads, retry, publication, verification sending, every activation. Known limits: synthetic data; no automated accessibility audit; Persian only in Admin; full-page screenshots show the sticky header mid-page.

## Before retention cleanup is ever switched on (D-197)

`RETENTION_CLEANUP_ENABLED` stays `false`. It may be enabled only when both hold: a hold route exists, and records in the D-197 categories, including tickets and access history about administrative offboarding, are excluded or held. The periods are D-178 (delivery records 180 days, closed tickets two years). The send records of access codes and test messages are delivery records: they go 180 days after a final outcome; unknown and unanswered ones are kept.

## Dependency record (D-132, checked 2026-12-27)

Sources: the npm registry and the OSV database. The versions were upgraded across the repository; the lockfiles and the dependency-security workflow cover them.

| Package | Selected | Latest upstream | OSV advisories for the selected version |
|---|---|---|---|
| nodemailer | 11.4.1 | 11.4.1 | none listed |
| amqplib | 2.4.5 | 2.4.5 | none listed |
| @nestjs/swagger | 12.2.0 | 12.2.0 | none listed |


## Approval notices for the catalogue (D-200, noted, not built)

- A stage is pending an approval.
- A request is rejected.
- The one-hour reminder of D-021.

Recipients follow the configured approver roles, never a fixed list. No event, text or route exists yet.

## Automatic remainder publication (D-203, noted, not built)

The catalogue entry that applies is "Opportunity Status Changes" (`notifications.md` §2 and §4), for the parties that section already names. No new recipient or channel is added. The notification service delivers no marketplace event today.

## Advance passport expiry notices (D-221) — proposal, nothing built

D-221 asks for notices before a passport expires, sent through this notification
system, with a schedule set in the Admin Panel. No default schedule is approved.

**Blocker.** The expiry date is not collected (`international-identity.md` §10,
item 8). `trading_party_identifier.expires_on` exists but the application never
asks for it, so no notice can fire until identity-service records the date.

**Proposed default schedule** (needs owner approval): 180, 90, 30 and 7 days
before the expiry date and on the day itself, at 10:00 Asia/Tehran. If several
points are already past when a date is first recorded, only the latest is sent.

**Admin setting.** One to eight distinct offsets of 0–365 days, draft then
publish with audit, approval as for support policy. Nothing is sent until a
schedule is published.

**Ownership.** identity-service records the date and publishes it (account id,
document reference, date; also replaced or withdrawn). notification-service keeps
only that, computes what is due daily and sends once per document and offset. A
new passport cancels the old notices. Contact details are asked from identity at
send time and not copied. The text carries no passport number or country.

**Channels today.** Nothing from this system is live. In unmerged drafts: e-mail
(SMTP, off), Magfa SMS (off, never run against the provider), Admin in-app for
operational alerts only. Finnotech general SMS is unavailable and the Main PWA
has no notification centre. The `account` recipient exists only in the schema.

**Open.** Which channels; language for foreign parties (delivery is Persian,
D-097); the effect of an expired passport on participation is not part of D-221.

## Identity status change notices (D-222) — proposal, nothing built

Affected users are told when their identity status changes (revocation,
re-verification required, reactivation after re-verification; D-223). The text carries no evidence detail and no
identifier, as D-178 item 18 already requires for verification notices.

It uses the same path as the passport notices: identity-service publishes the
account id, the kind of change and an event id; notification-service sends once
per event to the affected account only, with contact details resolved at send
time. Unlike the passport notices there is no schedule: the notice follows the
change. The text says that the status changed and asks the user to sign in.

**Needs.** The identity event and contact resolution (Agent1), approved fa-IR
texts. Channels and languages for these and the passport notices are OD-037.

## Cancellation for maintenance (D-227) — proposal, nothing built

When an opportunity is cancelled because its start fell within maintenance, the
organizer and the affected users are told, with that reason.

The owner of the opportunity (Agent2's services) publishes one event: event id,
opportunity id, the reason code, the planned start and the recipient account
ids, decided by the publisher. notification-service sends once per event and
account and does not work out who is affected. A later maintenance change sends
nothing by itself.

**Needs.** The event (Agent2), account contact resolution (Agent1), approved
fa-IR texts. Channels are not settled by this note.

## Restriction notices (D-229) — proposal, nothing built

Affected users are told when a restriction from passport expiry or identity
revocation applies to their activity. It follows the D-222 path: the service
that applies the restriction publishes an event id, the account ids and the kind
of restriction; notification-service sends once per event and account. The text
carries no evidence detail and no identifier, and names no restriction the event
does not list.

**Needs.** The event from the service that applies the restriction (to be
confirmed), contact resolution (Agent1), approved fa-IR texts.

## Notification policy (D-230) — approved by the owner, nothing built

Recorded from MasterAgent's relay of the owner instruction "OD-037 —
Notification Policy". It replaces the proposed defaults in the sections above.

- Passport reminders 180, 90, 30 and 7 days before expiry and on the date.
- Channels: in-app, e-mail and SMS, each subject to approved activation.
- Persian and English by the language the user selected, not by nationality.
  D-097 (Persian delivery) has to be reconciled for these notices.
- Super Admin sets schedules, channels and both language templates in the Admin
  Panel, without a code change or deployment.
- No duplicates; old-passport reminders stop after a verified renewal; sending,
  delivery status and failures are recorded.
- Identity status, remainder not published and maintenance cancellation notices
  use the same infrastructure. No live external delivery before activation.

**Missing for in-app delivery in the Main PWA** (checked in the code):

- M08 is `deferred` with no route; `NotificationCenter` is presentational only
  and not connected to the API.
- The inbox API (`/api/v1/notifications`) is a draft in the unmerged stack,
  behind `NOTIFICATION_CENTER_ENABLED` (off). Kong already routes the path.
- Nothing produces notices for an account yet (no events from the owners).

**Language preference.** None is stored. The language is chosen per visit (URL
prefix and `ui_locales` at sign-in). identity-service would have to keep the
selected language and return it with the contact details at send time.

**Also needed.** The expiry date and the renewal and status events (Agent1), the
remainder and maintenance events (Agent2), account contact resolution (Agent1),
templates for both languages.

**D-232.** A cancellation because the maintenance state could not be read also
notifies the organizer, the affected users and the responsible administrators,
on the same infrastructure (D-230). The publisher (Agent2) marks that reason in
the cancellation event. Who the responsible administrators are is not defined
here; team recipients are the configured contact groups.
## Dual confirmation texts (D-291; drafts only)

- D-291 is today known from the coordinator; the decision register records it separately.
- V25 adds drafts for `confirmation.*`: result announced (organizer, winner), other side confirmed, transaction established, winner lapsed, suspended for review, deadline extended; each as SMS and in-app. They are edited and published in the Admin Panel under the two-person rule. No text names a counterparty. An SMS takes no link and two parts at most.
- Code send (V26): `POST /internal/v1/sms/result-confirmation-code` for identity-service, switch `NOTIFICATION_RESULT_CONFIRMATION_SMS_ENABLED` (absent means off), 6 digits, published `confirmation.code` only; the code is never stored. "accepted" is not delivery and no delivery report is read for codes yet. Its send records are not deleted by retention.
- The announced result is also queued as an SMS to each side (D-291), while `NOTIFICATION_CONFIRMATION_SMS_NOTICES_ENABLED` is `true` (off): published SMS text, the account must still act for the party, verified mobile read at each send, Iranian numbers only. A retry is not withdrawn when that side has meanwhile confirmed. A recorded transaction (N2) also goes by e-mail, while `NOTIFICATION_CONFIRMATION_EMAIL_NOTICES_ENABLED` is `true` (off). The other notices stay in the application. An SMS to an account leaves only when identity-service answers `smsAllowed: true` with the number (test accounts get none). identity-service adds that field in a change of its own, after #415; without it none leaves.
- Still to come: verified disruption records. An automatic SMS detection is evidence only and moves no deadline; "accepted" is never reported as delivered; D-291 evidence is not deleted automatically.

## Marketplace notices (PLT-073; built, switched off)

- Queue `notification.marketplace`, declared by the service only while the switch is on. Events: `allocation.created`, `reserve.invited` (the participant), `allocation.confirmed` (the organizer), `allocation.finalized` (both), `offer.autobid_stopped` (the participant), `opportunity.cancelled` by an administrator and `opportunity.remainder_not_published` (the organizer).
- D-291 events (bound ahead of the publisher; in-app only, texts `confirmation.*`): `allocation.created`/`reserve.invited` with `confirm_deadline` ask winner and organizer; `allocation.side_confirmed` asks the pending side (only when it carries `confirm_deadline`); `allocation.established` tells both; `allocation.confirmation_suspended` tells the organizer; `allocation.released` with `response_deadline_expired` tells the winner. A side that has answered is not asked again. A held window (`window_held`, `confirm_deadline` null) announces nothing; `allocation.confirmation_deadline_extended` without a `disruption_id` announces the result with the new end, with one it sends `confirmation.deadline_extended` (both to the sides still pending). Not bound: `allocation.establishment_referred` (the administrator reads it in competition-service's Admin view; an operational alert for it has no approved recipient or text). A rollback to an older copy after the switch was on sends the new names to `notification.marketplace.dlq`.
- Recipients are the accounts identity-service names for the party (TD-034). One in-app notice per account; an event is applied once.
- When the accounts cannot be read, the event leaves the queue and is kept (`market_deferred_event`); it is applied again after 1 minute, then twice as long each time, at most every 6 hours. A response deadline that has passed is not announced. A kept event that fails for another reason waits its turn again without holding the others, and one replay pass starts no new event after 10 seconds.
- A selection or reserve invitation is not shown once `allocation.confirmed`, `allocation.finalized`, `allocation.released` (now bound, no notice of its own) or `opportunity.cancelled` has closed its reservation or opportunity (`market_closed_subject`, V24, ids only, kept). Two copies applying both at the same instant can still show it.
- `/internal/v1/ops/status` reports `marketConsumerConnected` (null while off) and `deferredMarketEvents`; the monitor reports a disconnected consumer.
- The texts (template keys `market.*`, V22) are proposed **drafts**. Without a published text the record says `TEMPLATE_NOT_APPROVED` and nothing is shown.
- V27 adds the wording approved in OD-077 as new drafts, and notices for approval, rejection (with its reason, D-019), closing without a winner, participants of a cancellation, an invalidated offer, suspended and resumed automatic bidding and another release. `opportunity.approved` and `competition.closed_no_winner` notify only once they carry `organizer_party_id`, and `offer.invalidated` once it carries `participant_party_id`; until then they are ignored.
- Not covered: e-mail (the recipients read returns no address), SMS, and events that do not name the party (a notice for `allocation.released`, `reserve.expired`, cancellation recipients: TD-036), fee and payment notices.
- Before the switch: the Keycloak client `svc-notification-service` and its secret, the published texts, and an acceptance run.


## Operational alerts approved in OD-114 (2026-12-30)

- Severity: warning after 300 s without synchronization, critical after 900 s, recovery at once (measured by the publishing services, D-157). The single 60-minute reminder stays.
- A critical alert that no operator has acknowledged is sent again with the reminder text 15, 30 and 60 minutes after it became critical, at any hour. No round-the-clock human response is promised. The stage times are technical defaults; the reminder and a stage are never sent within 15 minutes of each other.
- Acknowledging an incident (Admin, key `communications:delivery_retry`) stops its escalation and is audited.
- Groups `technical-incidents` (every alert), `restriction-operations` (critical with a confirmed restriction) and `support-escalation` exist empty; members are added by name in Admin.

## Identity verification notices (2026-12-30)

- Events from the identity-service outbox, consumed from `notification.identity` while `NOTIFICATION_IDENTITY_NOTICES_ENABLED` is `true` (off by default): `identity.verification_status_changed`, `identity.representative_replaced`, `identity.passport_expiring` (reminder steps 30, 7 and 1; the notice says the real number of days left), `identity.passport_expired`, `identity.representative_change_received`, `identity.recheck_received`, `identity.service_disrupted` (only where the affected account is known). identity-service does not emit these events yet. The titles and texts are the owner's (V30, drafts); a notice links to the verification page.
- In-app only, to the account the event names; no name, reason or document data. The texts (`identity.*`) are the owner's, held as drafts (V31). A V29 draft that an operator has saved stays in place of the owner's text: check each of those seven before publishing.
- "Approved" is said only when the event says `complete: true` (every case the account needs). "Under review" and "approved" are shown once per account in 24 hours, because a company verification has several cases; a correction or rejection notice in between starts again.

## Malware scanner alerts (OD-120)

- identity-service sends `identity.malware_scan_disrupted` and `identity.malware_scan_recovered`; notification-service consumes them from `notification.malware-scan`. One incident: one notice (one more if the cause changes), one reminder after 60 minutes while it is open, one recovery to those who were addressed.
- `pending_files` counts the waiting identity and marketplace files. `pending_files_partial` (boolean, schema_version 1, in both events) says that the count may leave files out; an event without it counts as partial. The incident log then says «حداقل». The texts to recipients carry no count.
- Admin in-app, SMS and e-mail to the groups routed for the disruption (`technical-incidents` by default, members chosen in the Panel). Without a recipient the channel is recorded as failed and the Admin Panel warns.
- The owner's three texts (V32) are drafts until published (D-352); subjects for in-app and e-mail are proposals. SMS and e-mail sending stay behind their switches. The incident log shows the number of waiting files. No file is released by a recovery notice.

## Issued invoice notice (built, switched off)

`fee.invoice_issued` (competition-service; one event per invoice) tells the
accounts of `liable_party_id`, in the application and by e-mail, that an invoice
was issued; one marked `synthetic_test: true` starts with «[آزمایشی]». It names the invoice number only: no amount, no counterparty, no
deadline, and nothing that reads as paid. Critical (D-080), 24 hours and five
attempts (D-094).

No address is stored. At each send the account must still act for the party, and
its verified address is read from identity-service
(`hamsu-account-contact-read`). An account that no longer acts is cancelled
(`RECIPIENT_NOT_AUTHORIZED`), an unverified one fails (`CONTACT_UNVERIFIED`).

Texts: the owner approved the default wording of both on 2027-01-01; they are
edited and published in the Admin Panel (`invoice.issued`, drafts until then).

Needed before it is switched on: both texts published,
`NOTIFICATION_MARKET_NOTICES_ENABLED`, `NOTIFICATION_EMAIL_ENABLED` for the
e-mail, and issuance itself, which cannot be enabled today. No event announces a
voided invoice.

## Payment notices (built, switched off)

`fee.invoice_settlement_changed` tells the liable party (`trading_party_id`):
settled, `payment.confirmed` in the application; settled no longer,
`payment.withdrawn` in the application and by e-mail, with the fixed text of
D-179. No amount, reason or invoice number. The D-179 approval was for the invoice
view and authorizes no external notification: the e-mail needs the owner's approval
before it is published. The owner approved the default text of `payment.confirmed`
on 2027-01-01. Registering a payment receipt publishes no event, so
nothing can be told about it.

## English drafts of the journey notices

V40 adds `en-US` drafts beside the Persian texts of `confirmation.*` (except the
code), `invoice.issued` and `payment.*`. The owner approved them as defaults on 2027-01-01. Delivery is still Persian: no recipient language is
stored (D-230 item 3).

## Fee-payment reminder and overdue texts (drafts only)

V41 adds `fee.reminder` and `fee.overdue` (in-app and e-mail, Persian and
English); the owner approved them as defaults on 2027-01-01. Nothing sends them. Still open: when a
reminder is sent (D-033 decides no schedule) and the pause of D-251. The due
time is on `fee.debt_posted` (`due_at`, empty while paused).

## Editing these texts in the Admin Panel

Title and text of every notice are edited as a draft under message templates
and published there. `confirmation.code` stays Persian SMS only. Approval of a
default publishes nothing and switches nothing on; the reminder schedule and
external sending of `payment.withdrawn` (D-179) stay open.

The result-confirmation code: on 2027-01-01 the owner approved only the test
text «همسو: کد آزمایشی تأیید: {{code}}» / «این کد را به کسی ندهید.», for the
test run. The default draft of V42, worded for real use, is not approved and
stays unpublished until it is. These approvals are recorded as D-363.

## Conditions before a sending switch is opened

- A result SMS expires at the deadline it names, and is cancelled when the side has
  answered or the reservation or opportunity has closed (V43).
- E-mail to a customer account needs `emailAllowed: true` and a `testAccount` field
  from identity-service; without both, none leaves. For a
  test account identity allows only a listed test mailbox; the mail carries the test
  mark and at most `NOTIFICATION_TEST_EMAIL_DAILY_LIMIT` leave in 24 hours (unset:
  none). `NOTIFICATION_EMAIL_ENABLED` stays off on Stage until both sides exist.
- The Stage bound is 40 a day (MasterAgent, 2027-01-01), set only in the later
  reviewed change that opens e-mail.
- Every notice of a marketplace event carries the test label when the event says
  `synthetic_test: true`, or `null`, which means "not known, where the test rule
  applies" (MasterAgent, 2027-01-01: every notice that can reach a test account).
  Where an event carries no field (opportunity, competition, offer), each recipient is asked
  about at identity-service when the notice is made; without an answer the event waits.
  The field comes from the producing service; no notice switch opens on Stage until
  the events behind it carry it. Known limit: identity and support notices carry no
  mark. They are about an account, not a synthetic transaction (MasterAgent, 2027-01-01:
  not built now).

