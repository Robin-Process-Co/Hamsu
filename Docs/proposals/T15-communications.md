# TASK 15 — Communications and support: permission matrix and owner decisions

**Status:** Policies of §2 approved (D-178); everything else is a proposal. Approved architecture: D-173.

## 1. Permission matrix

Approved on 2026-12-24 (D-173 amendment). The catalog is `rbac.md` §15; it is not repeated here.

## 2. Approved policies (Decision D-178) and their state

Nothing below is active or operationally accepted. "Tested" means automated tests with synthetic providers, storage, scanner and representation.

| # | Policy | State | Missing before use |
|---|---|---|---|
| 1 | Contact verification | implemented, tested, off (`CONTACT_VERIFICATION_ENABLED`) | code parameters approval, SMS provider, operator authorization |
| 2 | 60-minute reminder | implemented, tested | publication of the approved text |
| 3 | Recovery on three channels | implemented, tested | recipients, publication, providers |
| 4 | Cancel obsolete alerts | implemented, tested, always on | — |
| 5 | Independent monitoring | probe and synthetic tests; not deployed or scheduled | placement, channel, recipients, thresholds, outage drill |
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

### Proposed values awaiting approval

- Verification code: 6 digits, 10 minutes, 5 attempts, 60 s between sends, 5 sends per hour per contact and channel.
- Upload slot lease 10 minutes; rescan retry 10 minutes; a file overdue for its scan cannot be downloaded.
- Monitor: worker silent over 120 s, oldest due delivery over 900 s, queue over 100, any dead letter.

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

**Which critical text is used.** The publisher's `restricted_operations` decides (CFG §14.3, on PR #40, not merged):

| List | Text |
|---|---|
| publication and activation | the both-operation restriction |
| publication only, or activation only | that single text |
| empty, from `competition-service` | the notice without a restriction |
| empty from `opportunity-service`; an unknown name | none (`NO_APPROVED_TEXT`) |
| repeated name, `restriction_active` disagreeing, or any entry from `competition-service` | none; the panel shows the restriction as unknown |
| absent (older payload, CFG §14.4 rule 10) | both for `opportunity-service`, the unrestricted notice for `competition-service` |

The incident stays visible in every case, and warning, reminder, recovery and cancellation are unaffected.

## 2A. Message and recipient matrix for owner review

Nothing here grants a permission, names a recipient or activates a route. "Proposed" text is not approved.

**Operational alerts** — producer: the sending service (`config.*`, payload version 2). Recipients (proposed principle): explicitly authorized operational contacts in routed groups; contact active and channel verified at send time. In-app: the Admin feed. Priority critical. Expiry 24 h. At most 5 attempts (after 60 s, 5 min, 15 min, 1 h) for a refused or unavailable send; `unknown` is never resent. Escalation: one reminder at 60 minutes, nothing further (proposed: none). Deduplication: `<incident_id>:<event_type>`. Recovery cancels every unsent outage message. Content: service name, times, configuration version; no personal or financial data.

| Key | Persian title | Proposed English title | Persian body | Proposed English body |
|---|---|---|---|---|
| `config.sync_stale` | هشدار: همگام‌سازی پیکربندی متوقف شده است (not approved) | Warning: configuration synchronization is failing | approved, §2 | Hamsu: configuration synchronization of {{service_name}} has been failing since {{started_at}}. Last valid version: {{version_no}}. |
| `config.sync_blocked` | بحرانی: انتشار و فعال‌سازی متوقف شد (not approved) | Critical: publication and activation stopped | approved, §2 | Hamsu: because synchronization of {{service_name}} keeps failing, new publications and competition activations are temporarily stopped. Last valid version: {{version_no}}. |
| `config.sync_blocked.publication` | approved above | New opportunity publication temporarily stopped | approved above | Hamsu: publication of new opportunities is temporarily stopped because configuration synchronization keeps failing. |
| `config.sync_blocked.activation` | approved above | New competition activation temporarily stopped | approved above | Hamsu: activation of new competitions is temporarily stopped because configuration synchronization keeps failing. |
| `config.sync_blocked.unrestricted` | approved above | Persistent synchronization failure in the competition service | approved above | Hamsu: configuration synchronization of the competition service has been failing for more than 15 minutes. This alone stops no running competition. Technical review is required. |
| `config.sync_reminder` | یادآوری: اختلال همگام‌سازی پیکربندی ادامه دارد (not approved) | Reminder: synchronization failure continues | approved, §2 | Hamsu: synchronization of {{service_name}}, failing since {{started_at}}, is still failing. Please check the service. |
| `config.sync_recovered` | رفع شد: همگام‌سازی پیکربندی برقرار است (not approved) | Resolved: configuration synchronization restored | approved, §2 | Hamsu: the synchronization failure of {{service_name}} was resolved at {{recovered_at}}. Current valid version: {{version_no}}. |

Channels: SMS, organizational email, in-app (SMS has no title).

**Other messages** — none is consumed or sent; no authoritative event contract or mapping is accepted for payment or identity.

| Event (producer) | Recipient and authorization | Channel, priority | Title fa / en (proposed) | Body fa / en (proposed) | Expiry, retry, dedupe | Cancel | Never contains |
|---|---|---|---|---|---|---|---|
| `payment.confirmed` (finance, contract not accepted) | authorized payer, checked at send | in-app; normal | تأیید پرداخت / Payment confirmed | پرداخت شما تأیید شد. برای مشاهده وارد همسو شوید. / Your payment was confirmed. Sign in to Hamsu to view it. | 24 h, 5 attempts, event id | by withdrawal | amounts, other parties, references |
| `payment.confirmation_withdrawn` (finance) | authorized payer | in-app, email; critical | تغییر وضعیت پرداخت / Payment status changed | تأیید پرداخت شما برداشته شد. برای مشاهده وارد همسو شوید. / The confirmation of your payment was withdrawn. Sign in to Hamsu to view it. | same | unsent confirmation | correction reason, amounts (D-179) |
| identity: received, information needed, approved, rejected (identity) | the applicant only | in-app, email; normal | وضعیت درخواست شما / Your application | وضعیت درخواست شما تغییر کرد. برای مشاهده وارد همسو شوید. / Your application changed. Sign in to Hamsu to view it. | 24 h, 5 attempts, application and state | by a later state | identity data, reasons |
| support reply (this service) | participants authorized for the ticket now | in-app; normal | پاسخ پشتیبانی / Support replied | به درخواست شما پاسخ داده شد. / Your request has a reply. | no expiry proposed, message id | ticket closed | message text, attachments, internal notes |
| `contact.verification` (this service) | the contact being verified | that channel | subject not approved / Verification code | approved above | code valid 10 min, no automatic resend | a newer code | anything but the code |

### Still open

Alert subjects and the English texts above; the verification email subject; recipients, groups and routing; escalation; monitoring (§3); SMS (§3A); key lifecycle (§3B); support categories, priorities, remaining transitions (including when a resolved ticket closes), hours, SLA; who grants access to an organization ticket; who holds the 12 keys; financial and identity contracts and mappings; live chat.

## 3. Outages the alert path cannot report

`infra/scripts/notification-monitor.mjs` probes the broker, the service (`/internal/v1/ops/status`, no gateway route), its consumer and delivery worker, the backlog and the dead-letter queue, and reports new and recovered failures. It runs outside the service and needs no SSH login. A probe on the same host cannot report a host outage, and a stopped probe is noticed only by a receiver that expects its reports. Coordinated with Agent1: place it off the host with its own notification path. Nothing is deployed or scheduled.

### Monitoring proposal (needs approval; nothing is bought, provisioned or deployed)

| Item | Proposal |
|---|---|
| Placement | a small host of another provider, outside the Hamsu host and its network |
| Connectivity | the Hamsu host opens an authenticated tunnel outward, so no new inbound port; it reaches only the two read endpoints. **A tunnel is a new server-access mechanism, which the owner has ruled out for now: it needs a separate owner decision.** Outbound notification goes through the monitor's own provider account |
| Authentication | a broker user with monitoring rights only on one vhost: no configure or write, no access to message contents. The status route has no credential today, which is a finding in itself: give it a service credential under D-163 (own client and audience, Vault-held secret), not a shared static token. That service realm is not started; until then the route stays internal and is not put through any tunnel |
| Covers | host reachability, broker, service readiness, consumer, delivery-worker heartbeat, backlog, oldest due message, dead letters; later, stale Admin signing keys and publisher failure (D-163, D-164) as further inputs |
| Interval | every 60 s; a failure is reported after 3 consecutive runs, a recovery after 2 |
| Thresholds | heartbeat 120 s, oldest due 900 s, queue 100, any dead letter |
| Monitor failure | the monitor sends a heartbeat to an independent dead-man receiver that alerts when it is missing for 5 minutes |
| Deduplication, recovery | one open alert per failure name; recovery closes only that name |
| Escalation and recipients | first contact at once, second after 15 minutes without acknowledgement; named people are the owner's choice |
| Cost | one small virtual host and, if not self-hosted, one heartbeat service; no price is quoted here |
| Failure behaviour | an unreadable answer counts as a failure; the probe changes nothing in Hamsu |

Alerts carry no personal data, address or message text, and the heartbeat URL is a secret. Interval, failure count, recipients and escalation are proposals until the owner approves them. Read by Agent1 at `792ac51`; security review and owner approval pending.

The script today reports on the first failing run and does not require 3; that is work for after approval.

**Status (owner, 2026-12-25, relayed by Agent1):** no monitoring tunnel is authorized. Nothing is provisioned, no endpoint exposed and no connectivity set up. The two designs below are proposals only.

**Design A — tunnel**

- **Isolation:** the tunnel would end in a dedicated forwarder container joined only to an internal network it shares with the broker's management listener and `notification-service`. It forwards two fixed method-and-path pairs and refuses all else. It joins no Admin or public network, and gets no Docker socket or host network. The management listener also serves write routes, so the limit rests on the forwarder's path list and on the broker user's rights; both need a test.
- **Credentials:** none exists yet. Proposed: the tunnel key pair is made on the monitor host and only its public half reaches the Hamsu side; the infrastructure owner (Agent1's area) issues the broker user and the status credential and keeps them in Vault; 90-day rotation, with two valid at once during a change.
- **Revocation:** tunnel: remove the peer's public key; broker: delete the user; status: disable the service client. A compromised monitor host: all three at once, stop the forwarder, rebuild the host, issue new ones. It could have read queue names, counts and service states.
- **Audit:** the forwarder logs time, peer, path and result of each request and each tunnel connect and disconnect, without headers, into the host's log retention. Whether the broker logs logins at the needed detail is not verified.

**Design B — outbound heartbeat only, no tunnel**

The probe runs on the Hamsu host and sends, every 60 s, an outbound HTTPS message with failure names, counts and a timestamp, signed with a key held in Vault, to an external receiver that alerts on a failure report, on a bad signature and on silence for 5 minutes.

| | A: tunnel | B: heartbeat |
|---|---|---|
| Path into Hamsu | yes (outward-opened, still reachable through) | none |
| Sees a host or network outage | yes | yes, as silence, without a cause |
| Probe survives host failure | yes | no |
| A compromised Hamsu host can lie | partly (answers can be faked) | yes, fully (it holds the signing key) |
| A compromised monitor reaches Hamsu | two read endpoints | nothing |
| New secrets | three | one |
| Security review | new access path | outbound egress only, still needs approval |

B is the smaller step and is what this document recommends first.

**Independent delivery (both):** alerts leave through the receiver's own provider account and never through Hamsu's SMS, SMTP or broker.

## 3A. SMS adapter acceptance (Finnotech and Magfa: BLOCKED without official documents)

Each adapter must show, against the provider's documented test facility: acceptance with a provider message id; refusal; throttling reported as not sent and retried within the 5 attempts; a timeout after the request left reported `unknown` and never resent; reconciliation of `unknown` by message id or callback, with authenticated callbacks; no duplicate on worker restart or redelivery; no number or text in logs; credentials only from Vault. Delivery status is claimed only if the provider reports it. No automatic failover until a policy is approved. International numbers stay refused. Authentication OTP is not touched.

## 3B. Contact keys: rotation proposal (no key is rotated)

- **Encryption key:** add `v(n+1)`, move `active`, then re-encrypt rows in batches (a tool to be built), verify that no row names `v(n)`, keep `v(n)` as long as a restorable backup may hold rows sealed with it, then remove it.
- **Duplicate-index key:** it cannot rotate by adding. Rotation recomputes every index from the decrypted value in one maintenance window with contact changes closed; pending verification codes are invalidated, because their hash key derives from it.
- **Backup and restore:** keys are backed up by the secret store, apart from database backups. A restore drill must open a contact restored from the database backup with the restored key file.
- **Compromise:** close verification and contact changes, replace both keys, re-encrypt, re-index, review access logs, and treat stored addresses as disclosed if the database may have been read too.
- **Open:** rotation period, key custodian, how long backups are kept.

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
| `CONTACT_VERIFICATION_ENABLED` | activation switch | no code is sent |
| `RETENTION_CLEANUP_ENABLED` | activation switch | nothing is deleted |
| `SUPPORT_DOWNLOAD_SIGNING_KEY_FILE` | file with the key that signs five-minute download links (32+ characters; Vault delivery by Agent1 when attachments are near use) | downloads are refused |
| `TEMPLATE_PUBLICATION_ENABLED` | activation switch | publication is refused |
| `ADMIN_SIGNING_KEYS_FILE` (planned, after PR #42) | operator command verification; not read yet | every Admin operation is refused (the case today) |
| `PORT`, `DB_POOL_MAX` | runtime | defaults |

No SMS provider setting is read: no adapter exists, so SMS fails as not configured.

**`CONTACT_KEYS_FILE` format:** JSON `{"active":"<key id>","keys":{"<key id>":"<base64 of 32 random bytes>"},"index":"<base64 of 32 random bytes>"}`. Rotation: add a key and move `active`. Nothing re-encrypts old values, so earlier keys stay in the file. `index` does not rotate; changing it breaks duplicate detection. A rotation period is an open owner item.

## 5. Agent4 UI/UX handoff (review not done)

| Route (preview only) | User story |
|---|---|
| Main `#M08` (fa, en) | read notifications, filter unread, mark read |
| Main `#M10` (fa, en) | open a request, follow the conversation, reopen within 7 days, see why it cannot be reopened, attach a file (simulated) |
| Admin `/communications/overview`, `incidents` | see open incidents, reminder time, failed sends |
| Admin `contacts` | add a contact, send and enter a code, deactivate |
| Admin `templates`, `routing` | draft, publish as another writer, route channels |
| Admin `delivery` | status, reason, attempts, cancellation time; retry disabled |
| Admin `support`, `reports` | assign, reply, internal note, history, unread; counts |

Evidence: the `communications-review` CI artifact (screenshots at 320, 390, 768, 1024, 1280, 1440, 1920 and `results.json`). Disabled: uploads, retry, publication, verification sending, every activation. Known limits: synthetic data; no automated accessibility audit; Persian only in Admin; full-page screenshots show the sticky header mid-page.

