# Operational configuration platform — plan, bootstrap, proposals and decision register

- **Status:** Sections 1–3 describe what Decisions D-153 and D-154 approved and how it is built. Sections 4–6 are **proposals and open items**: nothing in them is active until the owner approves it.
- **Owners:** `config-service`, Admin configuration management and the marketplace consumers — Agent2. Keycloak, service authentication, Vault and deployment — Agent1.
- **Governing decisions:** D-057, D-103, D-104, D-116, D-069, D-153, D-154.

## 1. Implementation plan

| Part | Where | State |
|---|---|---|
| Published versions, entries, outbox, consumer status, immutability triggers | `services/config-service/flyway/sql/V2__config_store.sql` | Implemented |
| Typed setting registry | `services/config-service/src/config/registry.ts` | Implemented |
| Publication, validation, history and retrieval APIs (`/internal/config`, not in Kong) | `services/config-service/src` | Implemented |
| Synchronization: start, event, reconciliation, atomic replacement, forward-only versions | `services/{opportunity,competition}-service/src/infra/config-sync.ts`, `V6__config_sync_state.sql` | Implemented |
| Drafts, approvals, publication, audit, four permission keys, screens in Persian and English | `admin/src/lib/config-*.ts`, `admin/src/pages/api/config`, `admin/src/pages/system/configuration` | Implemented |
| Runtime wiring: Compose service, databases, Admin IdP client `CONFIG_COMMAND_*`, Vault secret | Agent1 | Not deployed |
| Service credential for consumer retrieval | Owner decision, then Agent1 | OPEN (§6) |

### Runtime names

| Process | Variables |
|---|---|
| `config-service` | `DATABASE_URL`, `RABBITMQ_URL`, `ADMIN_OIDC_ISSUER`, `ADMIN_OIDC_JWKS_URL`, `CONFIG_COMMAND_CLIENT_ID`, `CONFIG_COMMAND_AUDIENCE`, `CONFIG_READ_OIDC_ISSUER`, `CONFIG_READ_JWKS_URL`, `CONFIG_READ_AUDIENCE`, `CONFIG_READ_CLIENTS` (`client=service` pairs) |
| Admin Panel | `CONFIG_COMMAND_BASE_URL`, `CONFIG_COMMAND_CLIENT_ID`, `CONFIG_COMMAND_CLIENT_SECRET_FILE`, optional `CONFIG_COMMAND_TOKEN_URL` |
| `opportunity-service`, `competition-service` | `CONFIG_SERVICE_URL`, `CONFIG_READ_TOKEN_URL`, `CONFIG_READ_CLIENT_ID`, `CONFIG_READ_CLIENT_SECRET_FILE`, `CONFIG_RECONCILE_SECONDS` |

With any of these missing the affected path refuses to work; there is no fallback credential and no default value.

## 2. Readiness and availability

| Question | Where it is answered |
|---|---|
| Is the process alive? | `/health` |
| Do its own dependencies answer? | `/ready` |
| Is a published version applied, and did the last synchronization succeed? | `/ready/config` (503 otherwise; lists required settings that are absent) |
| Can this business command run now? | The command itself: `CONFIGURATION_UNAVAILABLE` when a setting it needs is absent, `CONFIGURATION_INVALID` when it cannot be used |

## 3. Bootstrap approval and publication

The first publication uses the same workflow as every later one. Nothing is written to a database by hand.

1. Agent1 deploys `config-service`, creates the configuration command client and delivers its secret (owner authorization required).
2. The owner names at least two Admin operators other than the singleton Super Admin. The Super Admin cannot grant to itself and holds no `config:*` key.
3. The Super Admin grants, on `/security/permissions`: operator A — `config:view`, `config:manage`; operator B — `config:view`, `config:approve`, `config:publish`. Every grant is audited.
4. Operator A creates one draft per setting of §5.1 and sends each for approval.
5. Operator B reviews the comparison and approves. B cannot approve a draft B wrote or edited.
6. Operator B (or another holder of `config:publish`) publishes the approved drafts as version 1.
7. Consumers apply version 1 at the event or at the next reconciliation and report it; the Synchronization section shows each as synchronized.

Until step 6, every command that needs a setting is refused. Until the open settings of §5.2 are decided, the commands that need them stay refused: publishing an opportunity needs the platform time zone, the currency allowlist and the rules version.

## 4. Proposals for owner approval (not active)

| # | Topic | Proposal | Reason |
|---|---|---|---|
| P1 | Reconciliation interval | 60 seconds (`CONFIG_RECONCILE_SECONDS=60`) | Matches the D-116 cache TTL default; bounds a missed event to one minute. The code holds no default: unset, a service only retries until its first successful synchronization and then relies on events |
| P2 | Stale configuration | Keep serving the last applied version for as long as `config-service` is unreachable; report it at `/ready/config` and in the Admin Synchronization section; raise an operational alert after 5 minutes without a successful synchronization. No automatic cut-off of business commands | An applied version is still a published, approved version. Refusing all marketplace commands on a `config-service` outage would turn a read-side outage into a platform outage. A cut-off after a set age is a business choice and is not invented here |
| P3 | Failure recovery | Event handling fails and is redelivered until the announced version is applied; reconciliation repeats at the interval; a service that restarts keeps its applied version and synchronizes on start | Already implemented behaviour, stated for approval |
| P4 | Publisher separation | Leave as is: the publisher may be an author or the approver of a draft in the publication | D-154 requires author ≠ approver only. A stricter rule needs a third operator for every publication |
| P5 | Admin shell language | The configuration screen is bilingual; the Admin shell (navigation, header) stays Persian | The Admin Panel has no English mode today; adding one is a product decision for the whole panel |

## 5. Initial publication proposal

### 5.1 Values already approved (verified against the owning decision on 2026-12-23)

These are proposed for version 1. They are **not active**: they become values only through the workflow of §3.

| Setting | Value | Source |
|---|---|---|
| `publishing.min_start_lead_hours` | 4 | D-022, D-052 |
| `publishing.daily_limit` | 5 | D-020, D-051 — needs `publishing.platform_timezone` in the same snapshot (§5.2) |
| `publishing.required_approver_count` | 1 | `admin-panel.md` §2 ("one approver") |
| `cancellation.self_cancel_penalty_points` | −1 | D-050 |
| `allocation.response_deadline_hours` | 24 | D-038 |
| `allocation.signature_deadline_hours` | 24 | D-038 |
| `fees.tariff_model` | `fixed` | D-048 |
| `fees.fixed_percent` | 1.0 | D-042, D-046 |
| `documents.max_file_bytes` | 10 MB | D-148 |
| `documents.max_total_bytes` | 50 MB | D-148 |
| `documents.max_participant_total_bytes` | 50 MB | D-148 amendment |
| `documents.download_url_ttl_seconds` | 300 | D-148 |
| `autobid.default_interval_seconds` | 120 | `competition-rules.md` §6 ("default interval is 2 minutes") |

`publishing.daily_limit` cannot be published before the platform time zone is decided, because the registry requires both in one snapshot: the limit is counted per platform calendar day.

### 5.2 Decision register — OPEN

No value below is proposed as a fact. Each stays unpublished, and the registry refuses a draft for it, until the owner records a decision.

| # | Item | Setting | What is documented | What is needed |
|---|---|---|---|---|
| R1 | Enabled currencies | `publishing.currency_allowlist` | D-036: the allowlist must include `IRR` | The list. `IRR` alone is the smallest list consistent with D-036; any other currency also needs R9 |
| R2 | Platform business time zone | `publishing.platform_timezone` | D-020 counts per "platform calendar day"; Admin timestamps are shown in Asia/Tehran | The IANA zone that defines the platform day |
| R3 | Competition rules version identification | `competition.rule_version` | D-069 binds a rules version at Active | The identifier scheme and the first identifier |
| R4 | Minimum autobid interval | `autobid.min_interval_seconds` | Default interval 2 minutes; a participant may choose another | The smallest interval a participant may choose, or a decision that there is none |
| R5 | Competition duration limits | `policy.min_duration_minutes`, `policy.max_duration_minutes` | None | Both limits, or a decision that there are none |
| R6 | Remainder start delay | `remainder.start_delay_minutes` | D-009, D-010 create the remainder opportunity | Minutes between creation and scheduled start |
| R7 | Quantity tolerance | not in the registry | None found | Whether a tolerance exists, its meaning and value. No setting is defined until then |
| R8 | Tiered tariff | not in the registry | D-046: 30-day window and four IRR brackets; D-047 | The rate of each bracket and approval of the volume source. Until then selecting `tiered` holds invoices and never falls back to Fixed |
| R9 | FX inputs | not in the registry | D-036: provider integration, aggregation Average/Minimum/Maximum, per-currency fallback rate | Providers, aggregation choice and fallback rates. Until then non-IRR fee conversion holds |

R5 and R6: the consumer treats these settings as optional and applies no limit while they are absent. R1, R2 and R3 are required by `opportunity-service`; without them publication of an opportunity is refused.

## 6. Open integration items

1. **Service credential for consumer retrieval.** No main-plane service-to-service credential is approved. The check sits behind a port and refuses every caller until configured. Needed: the issuing identity provider, one client per consumer and the delivery of their secrets.
2. **Per-category overrides** of D-022 and D-038 are documented as possible and are not implemented: settings are global.
3. **Cache TTL (D-116).** Consumers read their local table on every use and hold no in-process cache, so no TTL setting exists.
