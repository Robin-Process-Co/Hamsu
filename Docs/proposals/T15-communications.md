# TASK 15 — Communications and support: permission matrix and owner decisions

**Status:** Policies of §2 approved (D-178); everything else is a proposal. Approved architecture: D-173.

## 1. Permission matrix

Approved on 2026-12-24 (D-173 amendment). The catalog is `rbac.md` §15; it is not repeated here.

## 2. Approved policies (Decision D-178) and their state

Nothing below is active or operationally accepted. "Tested" means automated tests with synthetic providers, storage, scanner and representation.

| # | Policy | State | Missing before use |
|---|---|---|---|
| 1 | Contact verification | implemented, tested, off (`CONTACT_VERIFICATION_ENABLED`) | code parameters approval, SMS provider, operator authorization |
| 2 | 60-minute reminder | implemented, tested | approved reminder text |
| 3 | Recovery on three channels | implemented, tested | recipients, approved text, providers |
| 4 | Cancel obsolete alerts | implemented, tested, always on | — |
| 5 | Independent monitoring | probe and synthetic tests; not deployed or scheduled | placement, channel, recipients, thresholds, outage drill |
| 6 | Independent publication | implemented, tested | approved wording, operator authorization |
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

### Persian texts for approval (all drafts)

Same body on in-app, email and SMS; SMS has no subject.

| Key | Subject | Body |
|---|---|---|
| `config.sync_stale` | هشدار: همگام‌سازی پیکربندی متوقف شده است | همسو: سرویس {{service_name}} از {{since}} پیکربندی را همگام نکرده است. نسخهٔ فعال: {{version_no}}. |
| `config.sync_blocked` | بحرانی: انتشار و فعال‌سازی متوقف شد | همسو: سرویس {{service_name}} از {{since}} همگام نشده است. انتشار فرصت تازه و فعال‌سازی رقابت متوقف است. نسخهٔ فعال: {{version_no}}. |
| `config.sync_reminder` | یادآوری: اختلال همگام‌سازی پیکربندی ادامه دارد | همسو: اختلال همگام‌سازی سرویس {{service_name}} از {{since}} همچنان برقرار است. نسخهٔ فعال: {{version_no}}. |
| `config.sync_recovered` | رفع شد: همگام‌سازی پیکربندی برقرار است | همسو: همگام‌سازی سرویس {{service_name}} در {{since}} دوباره برقرار شد. نسخهٔ فعال: {{version_no}}. |
| verification code (in code, not a template) | کد تأیید همسو (email) | همسو: کد تأیید این نشانی … است و تا ۱۰ دقیقه اعتبار دارد. |

### Proposed matrices (not approved, nothing consumes them)

| Event | Recipient | Channel |
|---|---|---|
| `payment.confirmed` | paying party's authorized representative | in-app |
| `payment.confirmation_withdrawn` | paying party's authorized representative | in-app, email; no amount in the message |
| identity: application received, more information needed, approved, rejected | the applicant only | in-app, email; the text only asks to sign in |

### Still open

Alert wording; recipients, groups and routing; escalation; monitoring placement and channel; SMS provider priority, failover, limits, sender lines and reconciliation; support categories, priorities, remaining transitions (including when a resolved ticket closes), hours, SLA; who grants access to an organization ticket; who holds the 12 keys; financial and identity mappings; live chat.

## 3. Outages the alert path cannot report

`infra/scripts/notification-monitor.mjs` probes the broker, the service (`/internal/v1/ops/status`, no gateway route), its consumer and delivery worker, the backlog and the dead-letter queue, and reports new and recovered failures. It runs outside the service and needs no SSH login. A probe on the same host cannot report a host outage, and a stopped probe is noticed only by a receiver that expects its reports. Coordinated with Agent1: place it off the host with its own notification path. Nothing is deployed or scheduled.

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

