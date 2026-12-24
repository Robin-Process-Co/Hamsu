# TASK 15 — Communications and support: permission matrix and owner decisions

**Status:** DRAFT. Nothing here is approved by being written. Approved architecture: Decision D-173.

## 1. Proposed permission matrix

No role holds any of these by default, `super_admin` included; each needs an explicit audited grant (the D-154 pattern). Until approved, the keys do not exist in the catalog and no route or screen uses them.

No existing catalog key covers these operations. `smtp:manage` (SMTP settings) and `registration_email_delivery:view` (the D-133 report) stay as they are and imply nothing here.

| Key | Allows | Does not allow |
|---|---|---|
| `communications:view` | Read incidents, the Admin alert feed, templates, channel routes; masked contacts | Any change |
| `communications:recipients_manage` | Contacts, groups, membership, contact activation | Routes, templates, reading full contact values |
| `communications:templates_manage` | Create and edit draft templates | Activation |
| `communications:templates_publish` | Activate a draft written by another operator | Editing it |
| `communications:channels_manage` | Event-to-group-and-channel routes | Provider credentials |
| `communications:delivery_view` | Delivery records and attempts | Retry |
| `communications:delivery_retry` | Audited manual retry under the approved retry policy | Retry of `unknown` until the policy allows it |
| `support:view` | Read tickets the operator is assigned to or whose queue the operator serves | All tickets, identity documents, marketplace attachments |
| `support:handle` | Reply, internal notes, status of those tickets | Assignment of others, any business decision |
| `support:assign` | Assign and reassign tickets | Replying |
| `support:manage` | Categories, priorities, queues | Ticket content outside `support:view` |
| `support:reports_view` | Aggregate reports without message content | Ticket content |

Ticket and organization access is checked on every request, independently of the key. A shared trading party (D-172) does not give one representative access to another's tickets, messages or notifications.

## 2. Owner decisions

"Now" is what the code does while the decision is open.

| Topic | Approved already | Recommended | Alternative | Consequence / security | Docs to amend | Now |
|---|---|---|---|---|---|---|
| Permission keys | none | the matrix in §1 | fewer, coarser keys | coarser keys join editing with activation | `rbac.md` §15 | no routes or screens |
| Contact verification | D-173 requires one | one-time code to the channel, confirmed in Admin | attestation by a second operator | attestation cannot prove the number receives | `notifications.md` | unverified channels are not sent to |
| Repeat and escalation | once per level (D-157) | one repeat after 60 min while blocked | none; periodic | repeats cost SMS and cause fatigue | `notifications.md` | no repeat |
| Recovery notice | announce once (D-157) | SMS and email to the same group | email only | SMS cost | `notifications.md` | routed like the alerts |
| Unsent failure alert after recovery | none | cancel it, keep the recovery | send both | late alerts confuse | `notifications.md` | still sent |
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
