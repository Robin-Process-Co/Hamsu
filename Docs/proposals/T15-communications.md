# TASK 15 — Communications and support: permission matrix and owner decisions

**Status:** DRAFT. Nothing here is approved by being written. Approved architecture: Decision D-173.

## 1. Permission matrix

Approved on 2026-12-24 (D-173 amendment). The catalog is `rbac.md` §15; it is not repeated here.

## 2. Owner decisions

"Now" is what the code does while the decision is open.

| Topic | Approved already | Recommended | Alternative | Consequence / security | Docs to amend | Now |
|---|---|---|---|---|---|---|
| Who holds the 12 keys | the keys; no default for any role | separate operator accounts after operator management | a Super Admin default | without either, the Admin screens have no user | `rbac.md` §15 | nobody can hold them |
| Contact verification | D-173 requires one | one-time code to the channel, confirmed in Admin | attestation by a second operator | attestation cannot prove the number receives | `notifications.md` | unverified channels are not sent to |
| Repeat and escalation | once per level (D-157) | one repeat after 60 min while blocked | none; periodic | repeats cost SMS and cause fatigue | `notifications.md` | no repeat |
| Recovery notice | announce once (D-157) | SMS and email to the same group | email only | SMS cost | `notifications.md` | routed like the alerts |
| Unsent failure alert after recovery | none | cancel it, keep the recovery | send both | late alerts confuse | `notifications.md` | still sent; cancellation built, off (`ALERT_CANCEL_OBSOLETE_ENABLED`) |
| Alert texts | D-097 Persian | approve the version 1 texts | owner's texts | — | template version 2 | version 1 active |
| Recipient list | owner configures | — | — | without it SMS and email fail as `NO_RECIPIENT` | none | empty |
| Monitor outside the alert path | none | external probe of broker and service | none | a broker outage sends no alert | runbooks | none |
| Primary / secondary SMS provider | D-171 both | decide after both documents | — | — | decision log | no provider |
| Provider failover | no channel failover (D-077) | only after `refused` or `unavailable`, never `unknown` | manual only | blind failover sends twice | decision log | off |
| SMS rate and cost limits | none | daily cap per contact and in total | none | runaway cost | `notifications.md` | none; no provider |
| Sender lines and message routing | none | from provider documents | — | — | decision log | — |
| Magfa for authentication codes | D-139 names Finnotech | keep Finnotech | Magfa as second | second party sees codes | decision log | not used |
| International SMS | not activated | keep off until a provider documents it | activate | unknown delivery and cost | decision log | refused |
| Event and recipient matrix | partial (`notifications.md`) | add events one by one | all at once | wrong recipient leaks data | `notifications.md` | only sync alerts |
| M08 activation | deferred | after browser acceptance | — | — | `main-menu.md` | preview only |
| Template publication authority | none | a second operator publishes | same operator | single-person changes to alerts | `rbac.md` | no publication |
| Delivery record retention | D-133 covers registration mail only | 180 days | 365 days | personal data kept longer | `data-models.md` | nothing deleted |
| Ticket lifecycle | none | new, in progress, waiting for customer, resolved, closed; reopen within 7 days | add assigned and internal review | more states, more rules | `state-machines.md` | candidate states built, routes closed (`CUSTOMER_SUPPORT_ENABLED` unset, no gateway route); no reopening |
| Ticket categories and priorities | none | account, verification question, marketplace question, technical; normal and urgent | owner's list | — | `admin-panel.md` | not built |
| Assignment | none | manual from an unassigned queue | round robin | — | `admin-panel.md` | manual assignment in the service layer; no Admin route |
| Operating hours, SLA, escalation | none | show none until decided | — | a shown promise binds | `user-journeys.md` | not shown |
| Chat availability | not a live-chat product (`prd-mvp.md`) | asynchronous conversation first | live chat | staffing commitment | `prd-mvp.md` | closed |
| Ticket and chat retention | none | 2 years after closure | 5 years | personal data | `data-models.md` | no deletion |
| Organization ticket visibility | membership is not access | creator plus named representatives | whole organization | confidentiality | `rbac.md` | creator only |
| Support attachment limits and types | marketplace limits do not apply | PDF, JPG, PNG; 5 MB; 5 files | owner's values | storage and scan load | `data-models.md` | uploads closed |
| Storage retention and rescanning | none | rescan on scanner signature update for 30 days | none | late detection | runbooks | — |
| Upload resource protection | D-156 route limit | per-account concurrency 2 | — | exhaustion | gateway | — |
| Identity verification notices (Agent1, proposed on PR #45; not emitted yet) | none | to the applicant's own account: received, more information needed, approved, rejected; the message only asks to sign in; nothing for a duplicate investigation | more recipients | the applicant must not learn of an investigation | `notifications.md` | not built |

## 3. Outages the alert path cannot report (engineering proposal, not approved)

An alert travels through RabbitMQ and `notification-service`, so neither can report its own failure. A monitor outside that path has to cover:

| Failure | Signal |
|---|---|
| Host down | heartbeat missing |
| Broker down | heartbeat reports the broker unreachable |
| `notification-service` down | heartbeat reports readiness failed |
| `notification.config-sync` backlog | queue depth |
| Any message in `notification.config-sync.dlq` | queue depth |
| The heartbeat sender fails | heartbeat missing |

Coordinated with Agent1: prefer an outbound heartbeat from the host to an off-host runner with its own notification path, carrying only status and queue counts; publish neither `/health/ready` nor the broker to the internet. A probe on the same host fails with the host. **Owner decisions needed:** where it runs, its channel, its recipients and its thresholds. Nothing is built or activated.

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
| `TEMPLATE_PUBLICATION_ENABLED` | activation switch | publication is refused |
| `ALERT_CANCEL_OBSOLETE_ENABLED` | unapproved policy switch | queued failure alerts are still sent after recovery |
| `ADMIN_SIGNING_KEYS_FILE` (planned, after PR #42) | operator command verification; not read yet | every Admin operation is refused (the case today) |
| `PORT`, `DB_POOL_MAX` | runtime | defaults |

No SMS provider setting is read: no adapter exists, so SMS fails as not configured.

**`CONTACT_KEYS_FILE` format:** JSON `{"active":"<key id>","keys":{"<key id>":"<base64 of 32 random bytes>"},"index":"<base64 of 32 random bytes>"}`. Rotation: add a key and move `active`. Nothing re-encrypts old values, so earlier keys stay in the file. `index` does not rotate; changing it breaks duplicate detection. A rotation period is an open owner item.

