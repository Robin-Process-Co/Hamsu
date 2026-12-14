# Security exceptions register

**Authority:** Decision **D-132** / `agent.md` §9.5.  
**Purpose:** Owner-approved, time-bounded exceptions to the latest-stable / fix-available promotion rules.

Machine-readable Keycloak allowlist: `infra/security/keycloak-trivy-exception.json` (enforced by `dependency-security.yml`). Matching is **CVE + package + target class** from the raw scan — a CVE ID alone does not waive a new occurrence.

## Active exceptions

### SE-132-KEYCLOAK-26.8.2-410dba71

| Field | Value |
|---|---|
| Exception ID | `SE-132-KEYCLOAK-26.8.2-410dba71` |
| Status | **approved** (active) |
| Component | Keycloak (main + admin IdP container images) |
| Exact digest | `quay.io/keycloak/keycloak:26.8.2@sha256:410dba713cf9941eb26caf66ab3e382d7a5600b478906f476345503432cfaa51` |
| Evidence (raw CI scan) | [dependency-security run 49154432304](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49154432304) / [keycloak job 151208547459](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49154432304/job/151208547459) (2026-12-13). Policy: Trivy `ignore-unfixed: true`. Unfiltered report remains visible in CI. |
| Remediation ticket | [Hamsu#4](https://github.com/Robin-Process-Co/Hamsu/issues/4) |
| Activated at (technical) | `2026-12-14T12:59:46Z` |
| Expires at | `2027-01-13T23:59:59Z` (30 calendar days after activation; **no automatic renewal**) |
| Approver metadata | **Not collected** for this exception — project owner instruction 2026-12-14 superseded prior metadata requirement for SE-132-KEYCLOAK only. Unrelated exceptions still use the template fields below unless similarly waived. |
| Scope | Eight distinct CVE IDs; all documented package/target rows (see tables). Does **not** cover Vault or any other image. |

#### Allowlist — OS target class (fixable)

| Package | CVE | Severity | Installed | Fixed version (scanner) |
|---|---|---|---|---|
| `glibc` | CVE-2026-136270 | HIGH | 2.34-290.el9_9 | 2.34-290.el9_9.2 |
| `glibc` | CVE-2026-84243 | MEDIUM | 2.34-290.el9_9 | |
| `glibc-common` | CVE-2026-136270 | HIGH | | |
| `glibc-common` | CVE-2026-84243 | MEDIUM | | |
| `glibc-langpack-en` | CVE-2026-136270 | HIGH | | |
| `glibc-langpack-en` | CVE-2026-84243 | MEDIUM | | |

#### Allowlist — Java target class (fixable)

| Package | CVE | Severity | Installed | Fixed version (scanner) |
|---|---|---|---|---|
| `com.google.guava:guava` | CVE-2026-102554 | HIGH | 33.6.0-jre | 33.7.2-android |
| `io.opentelemetry:opentelemetry-api` | CVE-2026-118259 | MEDIUM | 1.62.0 | 1.67.0 |
| `org.mariadb.jdbc:mariadb-java-client` | CVE-2026-119210 | (blank in table) | 3.5.10 | 3.3.7, 3.4.5, 3.5.11 |
| `org.mariadb.jdbc:mariadb-java-client` | CVE-2026-119276 | (blank in table) | 3.5.10 | |
| `org.mariadb.jdbc:mariadb-java-client` | CVE-2026-119281 | (blank in table) | 3.5.10 | |
| `org.mariadb.jdbc:mariadb-java-client` | CVE-2026-119280 | LOW | 3.5.10 | |

**Eight distinct CVE IDs:** `CVE-2026-136270`, `CVE-2026-84243`, `CVE-2026-102554`, `CVE-2026-118259`, `CVE-2026-119210`, `CVE-2026-119276`, `CVE-2026-119281`, `CVE-2026-119280`.

Upstream: [keycloak#54855](https://github.com/keycloak/keycloak/issues/54855), [keycloak#55644](https://github.com/keycloak/keycloak/issues/55644).

**Gate behavior:** Trivy remains mandatory. Digest mismatch, expiry, scanner failure, or any fixable finding outside this package+CVE+target allowlist **fails** CI. A green Keycloak job under this exception is **passed with a temporary D-132 exception**, not a clean scan.

## Proposed

_None._

## Template (copy for each exception)

| Field | Value |
|---|---|
| Component | |
| Affected version / digest | |
| Advisory IDs | |
| Justification | |
| Compensating controls | |
| Owner approval | (default required unless `approval_metadata_required: false` is explicitly recorded) |
| Approved date | |
| Activated at | |
| Expiration / review date | |
| Remediation ticket | |
| Status | proposed / approved / expired |

## Expired / closed

_None._
