# TASK 15 — Communication and support contracts (TASK 17 input)

**Status:** inventory of what the code does, on the unmerged branch of TASK 15. §1–§7 and §9 list implemented contracts only, whether or not switched on; §8 lists what is not built. Proposals (`T15-communications.md` §2A, §3E, §3F, §3A.6 and every value marked proposed) are **not** contracts. It approves nothing, and nothing here is deployed. Standards and published API documentation belong to Agent1. Owning behavior: `notifications.md` §10a, `proposals/T15-communications.md`.

**Test evidence:** REAL = run in CI against PostgreSQL and RabbitMQ; SIMULATED = synthetic providers, identity, storage, scanner or preview screens; NOT TESTED = no live run.

## 1. Rules for all endpoints

- Errors: `{ "code", "message" }`. 400 `VALIDATION_FAILED`, 401, 403, 404 `NOT_FOUND` (also for another account's object), 409, 503.
- A write whose answer is lost has an **unknown outcome**; it is never reported as not executed. Read the state before repeating it.
- Times are ISO 8601 UTC. Identifiers are UUIDs. Lists return masked contact values only.

## 2. Main (signed-in user), routed by nothing until activation

Session cookie; a write also needs `X-Hamsu-CSRF`. Kong routes `/api/v1/notifications` to the service, which answers 404 while the switch is off; `/api/v1/support-tickets` has no route.

| Method and path | Request | Response | Errors beyond §1 | Idempotency | State |
|---|---|---|---|---|---|
| GET `/api/v1/notifications` | `unread`, `limit` 1–50, `cursor` | `{items:[{id,subject,body,eventType,createdAt,readAt}],nextCursor}` | — | read | disabled `NOTIFICATION_CENTER_ENABLED` |
| GET `/api/v1/notifications/unread-count` | — | `{unread}` | — | read | disabled |
| POST `/api/v1/notifications/read-all`, `/:id/read` | — | 204 | `CSRF_TOKEN_INVALID` | keeps the first read time | disabled |
| GET `/api/v1/support-tickets` | — | `[{id,reference,subject,status,organizationRef,unread,createdAt,updatedAt}]`, at most 100 | — | read | disabled `CUSTOMER_SUPPORT_ENABLED` |
| POST `/api/v1/support-tickets` | `{subject≤200,body≤4000,clientKey,organizationRef?}` | `{id}` | `ORGANIZATION_NOT_REPRESENTED` | `clientKey` per account | disabled |
| GET `/api/v1/support-tickets/:id` | `after` (sequence) | `{id,reference,subject,status,canReopen,messages:[{seq,from,body,createdAt}]}` | — | read | disabled |
| POST `…/:id/messages` | `{body≤4000,clientKey}` | `{id}` | `TICKET_NOT_OPEN` | `clientKey` per ticket and author | disabled |
| POST `…/:id/reopen` | `{reason≤500}` | 201 | `TICKET_NOT_RESOLVED`, `REOPEN_WINDOW_EXPIRED` | a second call is refused | disabled |
| POST `…/:id/read` | `{seq}` | 201 | — | only moves forward | disabled |

Evidence: REAL for data rules; SIMULATED for identity, representation and screens. No customer answer carries targets, internal notes or operator identities.

## 3. Admin (`/internal/v1/admin`, not in Kong)

**Single use:** the operator token is accepted once on the writes of recipients, groups, addresses, verification and routes, on template publication and on support-policy publication (D-161; the decision lists no command of this service, so these are engineering classifications).

**Authentication:** service token of `NOTIFICATION_COMMAND_CLIENT_ID` for audience `NOTIFICATION_COMMAND_AUDIENCE`, operator token in `x-admin-operator-token`, and the verified key in `x-admin-permission` (D-161). The browser reaches them only through the Admin Panel at `/api/communications/service/<path>`: active session, same origin for writes, the key granted now. Extra errors: `ADMIN_COMMAND_UNCONFIGURED`, `COMMAND_AUTH_REQUIRED`, `COMMAND_CLIENT_REJECTED`, `OPERATOR_TOKEN_INVALID`, `OPERATOR_TOKEN_REPLAYED`, `OPERATOR_MISMATCH`, `PERMISSION_KEY_NOT_APPROVED`; from the Panel `COMMAND_OUTCOME_UNKNOWN` (504) and `COMMUNICATIONS_COMMAND_UNAVAILABLE` (503, nothing sent). **State of every row: not usable until the command client, keys and grants exist.** The preview screens do not call these routes.

| Method and path (after the prefix) | Key | Request → response | Errors | Idempotency and side effects |
|---|---|---|---|---|
| GET `sms-providers` | `communications:view` | → `{providers:[{key,enabled,isDefault,sender,version,available,credentialsDelivered,sendingSwitch}]}` | — | read; no credential value |
| POST `sms-providers/:key` | `…channels_manage` | `{enabled,isDefault,sender,version}` | `PROVIDER_NOT_AVAILABLE`, `SENDER_REQUIRED`, `DEFAULT_REQUIRED`, `VERSION_CONFLICT` | operator token used once; audited |
| GET `sms-providers/magfa/balance` | `…channels_manage` | → `{balance}` | `SMS_PROVIDER_NOT_CONFIGURED`, `MAGFA_*` | asks the provider, sends nothing; audited |
| GET `sms-tests` | `communications:view` | → `{tests:[{testId,recipient,outcome,errorCode,delivery,createdAt}]}` (last 10, number masked) | — | read |
| POST `sms-tests` | `…channels_manage` | `{recipient}` (Iranian mobile) → one test; fixed text, sent once, 3 per hour. Needs the deployment switch, credentials and sender line, not the provider enable; releases no queued record | `VALIDATION_FAILED`, `SMS_SENDING_DISABLED`, `SMS_PROVIDER_NOT_CONFIGURED`, `TEST_LIMIT_REACHED` | operator token used once; audited |
| POST `sms-tests/:id/check` | `…channels_manage` | → the test with its delivery state and `answered` | `REPORT_NOT_AVAILABLE` | reads the provider, sends nothing |

Magfa credentials are written only by the Super Admin, through the panel route `POST /api/communications/magfa-credentials`; no value is read back.
| GET `incidents` | `communications:view` | `limit`≤100, `before`, `openOnly` → incidents with `restricted` true/false/null (unknown), `restrictedOperations`, `undelivered`, `pending` | — | read |
| GET `deliveries` | `communications:delivery_view` | `status`, `incidentId`, paging → status, `failureCode`, attempts, template version, masked recipient | — | read |
| POST `deliveries/:id/retry` | `communications:delivery_retry` | — | always `RETRY_POLICY_UNRESOLVED` | none |
| GET `contacts` | `communications:view` | → `{contacts,groups}` | — | read |
| POST `contacts` | `…recipients_manage` | `{label≤120,phone?,email?}` → `{id}` | `DUPLICATE`, `CONTACT_KEYS_UNAVAILABLE`, `INTERNATIONAL_SMS_DISABLED` | a repeat is `DUPLICATE`; audited |
| POST `contacts/:id/active`, `/address` | same | `{active\|phone\|email,version}` | `VERSION_CONFLICT` | version check; a new address voids verification; audited |
| POST `contacts/:id/verification` | same | `{channel}` → `{verificationId,outcome}` | `VERIFICATION_DISABLED`, `VERIFICATION_TEXT_NOT_APPROVED`, `VERIFICATION_RATE_LIMITED`, `CHANNEL_DISABLED` | sends a message; `outcome` may be `unknown`; disabled `CONTACT_VERIFICATION_ENABLED` |
| POST `contacts/:id/verification/:verificationId` | same | `{code}` | `VALIDATION_FAILED`, `NOT_FOUND` | single use; requester only |
| POST `groups`, `groups/:id/members`, `groups/:id/active` | same | `{name}` / `{contactId,member}` / `{active}` | `DUPLICATE`, `NOT_FOUND` | membership repeats are harmless; audited; grants no permission |
| GET, POST `routes` | `…view`, `…channels_manage` | `{eventType,groupId,channel,enabled}`; event types are `config.sync_stale` and `config.sync_blocked`; a recovery has no route | `VALIDATION_FAILED` | repeat harmless; audited |
| GET `templates` | `…view` | → key, channel, locale, version, status, subject, body | — | read |
| POST `templates/:key/:channel/draft` | `…templates_manage` | `{locale?,subject?,body,expectedVersion}` → `{version}`; `locale` `fa-IR` (default) or `en-US` | `VERSION_CONFLICT`, `TEMPLATE_VARIABLE_NOT_ALLOWED` | new revision |
| GET `templates/:key/:channel/history` | `…view` | `locale` → all revisions, newest first; no operator identities | — | read |
| POST `templates/:key/:channel/preview` | `…view` | `{locale?,subject?,body}` → `{subject,body,sms}`; `sms` = `{characters,encoding,segments}` | `TEMPLATE_VARIABLE_NOT_ALLOWED` | synthetic values; nothing stored or sent |
| POST `templates/:key/:channel/restore` | `…templates_manage` | `{locale?,version,expectedVersion}` → `{version}` | `NOT_FOUND`, `VERSION_CONFLICT` | new draft; writers of the old text stay editors; publication is separate |
| POST `templates/:key/:channel/publish` | `…templates_publish` | `{version}` | `SELF_PUBLICATION`, `PUBLICATION_DISABLED`, `VERSION_CONFLICT` | operator token used once; disabled `TEMPLATE_PUBLICATION_ENABLED` |
| GET `templates/publication` | `…view` | — | — | whether publication is switched on |
| GET `support/tickets`, `/:id` | `support:view` | assigned tickets only; conversation with notes, history, targets, `escalations` | `NOT_FOUND` | read |
| GET `support/unassigned` | `support:assign` | reference, status, targets; no subject or text | — | read |
| POST `support/tickets/:id/messages`, `/status` | `support:handle` | `{body,clientKey,internal?}` / `{status,version}` | `TICKET_NOT_OPEN`, `INVALID_TRANSITION`, `REOPEN_WINDOW_EXPIRED` | assignee only; first visible reply sets the first response |
| POST `…/read` | `support:view` | `{seq}` | — | forward only |
| POST `…/assignee` | `support:assign` | `{assigneeId,version}` | `VERSION_CONFLICT` | history and audit; the assignee is not yet checked to be an operator |
| POST `…/classification` | `support:manage` | `{priority,category?,version}` | `VERSION_CONFLICT`, `VALIDATION_FAILED` | recounts targets under the ticket's policy version |
| GET `support/policy` | `support:manage` | → `{active,draft,defaults}` | — | read |
| POST `support/policy/draft` | `support:manage` | `{document,expectedVersion}` → `{version}` | `VALIDATION_FAILED`, `VERSION_CONFLICT` | new version |
| POST `support/policy/publish` | `support:manage` | `{version}` | `SELF_PUBLICATION`, `ESCALATION_GROUP_UNAVAILABLE`, `VERSION_CONFLICT` | operator token used once; new tickets only |
| GET `support/reports` | `support:reports_view` | counts by status, small counts as `<5` | — | read |
| GET `support/reports/figures` | `support:reports_view` | `from`, `to`, `priority`, `category`, `status` → aggregate figures, small counts as `<5` | — | read |
| GET `reports/messages` | `communications:delivery_view` | `from`, `to`, `channel` → message and code counts, small counts as `<5` | — | read |
| GET `disruptions` | `confirmation_disruption:report` | → `{disruptions}`, newest first, at most 100 | — | read |
| GET `disruptions/pending` | `confirmation_disruption:validate` | → `{disruptions}` not yet decided | — | read |
| POST `disruptions` | `confirmation_disruption:report` | `{scope,startedAt,endedAt,reason,evidence,clientKey}` → `{disruptionId}` | `VALIDATION_FAILED`, `CLIENT_KEY_REUSED` | per operator and `clientKey`; operator token used once |
| POST `disruptions/:id/validate` | `confirmation_disruption:validate` | `{reason}` | `VALIDATION_FAILED`, `NOT_FOUND`, `DISRUPTION_ALREADY_DECIDED`, `SECOND_OPERATOR_REQUIRED` | final; publishes once; operator token used once |
| POST `disruptions/:id/reject` | `confirmation_disruption:validate` | `{reason}` | `VALIDATION_FAILED`, `NOT_FOUND`, `DISRUPTION_ALREADY_DECIDED` | final; operator token used once |

Evidence: REAL for service rules and refusal without tokens; NOT TESTED with a real operator, identity provider or delivered keys.

`document` (support policy): `{timezone, week:{"0".."6":[["HH:MM","HH:MM"]]}, holidays:["YYYY-MM-DD"], targets:{critical|high|normal|low:{firstResponseMinutes, resolutionMinutes|null, clock:"business"|"elapsed"}}, categories:[{key,nameFa,nameEn,active}], escalation:{atPercent, groupId|null}}`.

Template `registration.access_code` (D-287, SMS, fa-IR): the text of the mobile access code. A draft takes `{{code}}` exactly once, no link and at most 134 characters after the code; the send uses the published version.

## 4. Internal operations

| Path | Audience | Response | State |
|---|---|---|---|
| GET `/health`, `/ready` | internal | liveness; database readiness | active |
| GET `/internal/v1/ops/status` | internal, no gateway route, no credential yet | consumer and worker state, backlog counts | active |
| POST `/internal/v1/sms/access-code` | internal, no gateway route; identity-service client only (below) | `{outcome, errorCode?, providerMessageId?}` | switch off |

**Access-code send.** For identity-service, which generates and checks the code itself. Service token of the `hamsu-services` realm (the service identity pattern of D-163): client `svc-identity-service` with the optional scope `hamsu-notification-sms`, audience `hamsu-notification-sms`, service account only, no other caller; with any `NOTIFICATION_ACCESS_CODE_*` setting missing every call is refused (`503`). Body: `message_key` (UUID, one per generated code), `recipient` (`09` and nine digits), `code` (4 to 8 digits). The message text is fixed in the service and its Persian wording needs the owner's approval before any send. Answer `200`: `accepted` (the provider took it, not delivered), `refused`, `unavailable` (nothing sent; the same key may be used later while nothing was recorded) or `unknown` (never send that code again). A repeated key returns the stored outcome and sends nothing; another recipient for it is `409 MESSAGE_KEY_REUSED` (compared by the stored masked form, since the number is not kept; nothing is sent either way). A repeat while the first request is running answers `unknown`. A call that ends in a server error is `unknown` too. The provider call may take 20 s: the caller waits 45 s and treats a lost answer as `unknown`. Kept: key, masked number, outcome, error code, provider id; never the code or the text. Gates: `NOTIFICATION_ACCESS_CODE_SMS_ENABLED`, `MAGFA_SMS_ENABLED`, credentials and sender line; the Panel enable is not needed, so no queued message is released. Request limits per person stay with identity-service.

## 5. Attachments (no endpoint)

Functions only, no upload or download route: PDF/JPG/JPEG/PNG, 5 per ticket, 5 MiB each, 2 concurrent uploads per account, quarantine until a clean scan, rescan after 30 days, 300-second signed download re-checked on use. Type, content and size are decided by the shared file check (`support_attachment`), which also refuses a PDF with active content or protection. Storage and scanner are unbound (`ATTACHMENTS_NOT_CONFIGURED`). SIMULATED. Errors: the `DOCUMENT_*` refusals of the shared check, `FILE_CHECK_UNAVAILABLE`, `FILE_NAME_TOO_LONG`, `FILE_COUNT_LIMIT`, `UPLOAD_LIMIT_REACHED`, `ATTACHMENT_STORAGE_UNAVAILABLE`, `RESCAN_PENDING`, `DOWNLOAD_LINK_INVALID`, `DOWNLOAD_LINK_EXPIRED`.

## 6. Events

| Item | Value |
|---|---|
| Consumer | `notification-service`; it publishes no event. It runs whenever the service has its database and broker: with every switch off it **records, sends nothing** |
| Producers | `opportunity-service`, `competition-service` |
| Exchange, routing keys | `hamsu.domain` (topic): `config.sync_stale`, `config.sync_blocked`, `config.sync_recovered` |
| Payload | version 2, CFG §14; unknown fields ignored |
| Queue | `notification.config-sync` (quorum, durable), dead letters in `notification.config-sync.dlq`, no TTL |
| Duplicates | `event_inbox` (event id) in the same transaction as the effect; never deleted |
| Order | the incident keeps state; an older event does not reopen or notify |
| Retry | prefetch 1; transient failure requeued after 10 s, delivery limit 1000; a contract violation goes to the dead-letter queue at once |
| Restriction | a valid list is exact; empty means none; missing, invalid or contradictory means unknown |
| Evidence | REAL (RabbitMQ and PostgreSQL in CI) |

## 7. Delivery and escalation states

Delivery: `pending` → `sending` → `accepted`, `failed`, `unknown`; or `expired`, `cancelled`. Five attempts within 24 hours; `unknown` is never resent; SMS: Magfa adapter off by default, no Finnotech adapter (provider contracts: `T15-communications.md` §3A), email is off (`NOTIFICATION_EMAIL_ENABLED`). Escalation: a record per ticket, target, level (`approaching`, `breached`) and due instant; message state `not_enabled`, nothing is sent. The message states `pending`, `delivered` and `failed` are reserved names, not implemented.

## 8. Not built

Live Admin screens of support (inbox, service levels; the operations screens are in pull request #183), upload and download routes, escalation messages, identity and financial notifications, held-allocation messages, the Finnotech operational SMS adapter, the SMS delivery-report poller (a delivery state is read only when someone asks), Vault delivery of the Magfa settings.

## 9. Database access of the service (input for least privilege)

Derived from the code; not yet enforced or tested with a restricted account. `UPDATE` lists the columns written. Every table with `DELETE` also needs `SELECT`.

| Table | Access |
|---|---|
| `incident` | S, I, U(`failure_started_at`, `reminder_sent_at`, `restricted_operations`, `restriction_unclear`, `updated_at`, `stale_at`, `blocked_at`, `recovered_at`) |
| `notification_record` | S, I, U(`attempt_count`, `claimed_at`, `failure_code`, `status`, `updated_at`), D (retention) |
| `delivery_attempt` | I, S(`notification_id`), D (retention) |
| `in_app_inbox_item` | I, D (retention), S, U(`read_at`) |
| `event_inbox` | I, S(`event_id`) (`ON CONFLICT DO NOTHING RETURNING` needs it) |
| `communication_audit`, `retention_run` | I only (append only; audit rows are immutable by trigger) |
| `operational_contact` | S, I, U(`active`, `row_version`, `updated_at`, address and verification columns) |
| `recipient_group` | S, I, U(`active`) |
| `recipient_group_member`, `alert_route` | S, I, D |
| `contact_verification` | S, I, U(`consumed_at`, `failed_attempts`, `invalidated_at`, `send_outcome`) |
| `notification_template`, `support_policy_version` | S, I, U(`status`, `published_at`, `published_by`); immutable once published |
| `customer_ticket` | S, I, U (status, assignment, classification, target and timestamp columns, `row_version`), D (retention) |
| `customer_ticket_message`, `customer_ticket_history`, `support_escalation` | S, I, D (retention); never updated |
| `support_ticket_read` | S, I, U(`seq`), D |
| `support_ticket_access` | S, I, U(`granted_at`, `granted_by`, `revoked_at`), D |
| `support_attachment` | S, I, U(`status`, `scanned_at`, `signature_version`, `rescan_claimed_at`), D |
| `support_attachment_scan`, `support_upload_slot` | S, I, D |
| `retention_hold` | S, I, U(`released_at`) |
| `worker_heartbeat` | S, I, U(`beat_at`) |
| `operator_token_use` | S, I, D |

- Sequences: `customer_ticket_number`, and the identity column of `customer_ticket_message`.
- Row locks (`FOR UPDATE`, `SKIP LOCKED`): incidents, delivery, contacts, verification, tickets, attachments, retention. Advisory transaction locks: templates, verification, support policy, upload slots. A row lock needs `UPDATE` on at least one column of the locked table.
