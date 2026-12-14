# Security exceptions register

**Authority:** Decision **D-132** / `agent.md` §9.5.  
**Purpose:** Owner-approved, time-bounded exceptions to the latest-stable / fix-available promotion rules.

Agents must **not** grant exceptions. An empty **Active exceptions** section means **no** approved exceptions. Machine-readable Keycloak allowlist: `infra/security/keycloak-trivy-exception.json` (enforced by `dependency-security.yml`). Matching is **CVE + package + target class** from the raw scan — a CVE ID alone does not waive a new occurrence.

## Active exceptions

_None approved._ CI fails the Keycloak Trivy gate until the proposed exception is activated with a real owner name, approval date, and computed expiry.

## Proposed (awaiting owner name + approval date)

| Field | Value |
|---|---|
| Exception ID | `SE-132-KEYCLOAK-26.8.2-410dba71` |
| Component | Keycloak (main + admin IdP container images) |
| Exact digest covered | `quay.io/keycloak/keycloak:26.8.2@sha256:410dba713cf9941eb26caf66ab3e382d7a5600b478906f476345503432cfaa51` |
| Evidence (raw CI scan) | [dependency-security run 49154432304](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49154432304) / [keycloak job 151208547459](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49154432304/job/151208547459) (2026-12-13). Policy: Trivy `ignore-unfixed: true`. Unfiltered report remains visible in CI. |
| Remediation ticket | [Hamsu#4](https://github.com/Robin-Process-Co/Hamsu/issues/4) — track upstream fixed image, rescan replacement digest, remove exception when clean |
| Owner approval | **MISSING** — reply with authorized risk owner’s **full name and role** (bracket placeholders are not accepted) |
| Approved date | **MISSING** — reply with **YYYY-MM-DD** |
| Expiration | **30 calendar days after approval**, exact date recorded on activation; **no automatic renewal** |
| Status | **proposed** (not active; not binding) |

### Blocking findings from raw scan (fixable) — allowlist scope

OS target class — Trivy Total **6** (H3 / M3):

| Package | CVE | Severity | Installed | Fixed version (scanner) |
|---|---|---|---|---|
| `glibc` | CVE-2026-136270 | HIGH | 2.34-290.el9_9 | 2.34-290.el9_9.2 |
| `glibc` | CVE-2026-84243 | MEDIUM | 2.34-290.el9_9 | |
| `glibc-common` | CVE-2026-136270 | HIGH | | |
| `glibc-common` | CVE-2026-84243 | MEDIUM | | |
| `glibc-langpack-en` | CVE-2026-136270 | HIGH | | |
| `glibc-langpack-en` | CVE-2026-84243 | MEDIUM | | |

Java target class — Trivy Total **6**:

| Package | CVE | Severity | Installed | Fixed version (scanner) |
|---|---|---|---|---|
| `com.google.guava:guava` | CVE-2026-102554 | HIGH | 33.6.0-jre | 33.7.2-android |
| `io.opentelemetry:opentelemetry-api` | CVE-2026-118259 | MEDIUM | 1.62.0 | 1.67.0 |
| `org.mariadb.jdbc:mariadb-java-client` | CVE-2026-119210 | (blank in table) | 3.5.10 | 3.3.7, 3.4.5, 3.5.11 |
| `org.mariadb.jdbc:mariadb-java-client` | CVE-2026-119276 | (blank in table) | 3.5.10 | |
| `org.mariadb.jdbc:mariadb-java-client` | CVE-2026-119281 | (blank in table) | 3.5.10 | |
| `org.mariadb.jdbc:mariadb-java-client` | CVE-2026-119280 | LOW | 3.5.10 | |

**Eight distinct CVE IDs** as listed above. Upstream: [keycloak#54855](https://github.com/keycloak/keycloak/issues/54855), [keycloak#55644](https://github.com/keycloak/keycloak/issues/55644).

### Activation checklist (after owner name + date)

1. Set `owner_approval`, `approved_at`, `expires_at` (= approved_at + 30 calendar days), `status: approved` in this file and in `infra/security/keycloak-trivy-exception.json`.
2. Move row under **Active exceptions**.
3. Re-run `dependency-security`. Report result as **passed with a temporary D-132 exception**, not a clean scan.
4. When [#4](https://github.com/Robin-Process-Co/Hamsu/issues/4) lands a clean digest: update pin, remove exception, re-scan.

## Template (copy for each exception)

| Field | Value |
|---|---|
| Component | |
| Affected version / digest | |
| Advisory IDs | |
| Justification | |
| Compensating controls | |
| Owner approval | |
| Approved date | |
| Expiration / review date | |
| Remediation ticket | |
| Status | proposed / approved / expired |

## Expired / closed

_None._
