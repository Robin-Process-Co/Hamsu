# Security exceptions register

**Authority:** Decision **D-132** / `agent.md` §9.5.  
**Purpose:** Owner-approved, time-bounded exceptions to the latest-stable / fix-available promotion rules.

Agents must **not** grant exceptions. An empty **Active exceptions** section means **no** approved exceptions. Machine-readable Keycloak allowlist: `infra/security/keycloak-trivy-exception.json` (enforced by `dependency-security.yml`).

## Active exceptions

_None approved._ CI will fail the Keycloak Trivy gate until the proposed exception below is owner-approved and `status` is set to `approved` in both this register and `infra/security/keycloak-trivy-exception.json`.

## Proposed (awaiting owner confirmation — not binding)

| Field | Value |
|---|---|
| Exception ID | `SE-132-KEYCLOAK-26.8.2-410dba71` |
| Component | Keycloak (main + admin IdP container images) |
| Exact digest covered | `quay.io/keycloak/keycloak:26.8.2@sha256:410dba713cf9941eb26caf66ab3e382d7a5600b478906f476345503432cfaa51` |
| Evidence (raw CI scan) | [dependency-security run 49154432304](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49154432304) / [keycloak job 151208547459](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49154432304/job/151208547459) (2026-12-13). Policy: Trivy `ignore-unfixed: true` (fixable only). Report remains visible in CI. |
| Gate-blocking findings (exact from that scan) | See table below. **Only these CVE IDs** are candidates for waiver. Any new CVE ID fails the job. |
| Upstream tracking | Guava: [keycloak/keycloak#54855](https://github.com/keycloak/keycloak/issues/54855) (`status/not-vulnerable`). Rebuild policy: [keycloak/keycloak#55644](https://github.com/keycloak/keycloak/issues/55644). |
| Why not fixed in-repo | Vendor-managed Quay image; project does not rebuild Keycloak or patch nested JARs/RPMs. Clearing findings requires a newer official Quay rebuild/release. |
| Compensating controls | Separate Admin vs Main IdP/realms/DBs; Admin not on Kong JWT routes; Admin edge `:3100`; Trivy job mandatory (no skip / no `continue-on-error`); digest + allowlist + expiry enforced in CI. |
| Owner approval | **MISSING — confirm** (do not invent) |
| Approved date | **MISSING — confirm** |
| Expiration / review date | **MISSING — confirm** (recommend ≤90 days from approval) |
| Remediation ticket | **MISSING — confirm** (no GitHub issue exists yet in `Robin-Process-Co/Hamsu`) |
| Status | **proposed** (not active; not binding) |

### Blocking findings from raw scan (fixable)

OS package target — Trivy Total **6** (H3 / M3):

| Package | CVE | Severity | Installed | Fixed version (scanner) |
|---|---|---|---|---|
| `glibc` | CVE-2026-136270 | HIGH | 2.34-290.el9_9 | 2.34-290.el9_9.2 |
| `glibc` | CVE-2026-84243 | MEDIUM | 2.34-290.el9_9 | (listed without fixed version in row) |
| `glibc-common` | CVE-2026-136270 | HIGH | (same family) | |
| `glibc-common` | CVE-2026-84243 | MEDIUM | | |
| `glibc-langpack-en` | CVE-2026-136270 | HIGH | | |
| `glibc-langpack-en` | CVE-2026-84243 | MEDIUM | | |

Java library target — Trivy Total **6** (H1 / M4 / L1; some MariaDB severities blank in table):

| Package | CVE | Severity | Installed | Fixed version (scanner) |
|---|---|---|---|---|
| `com.google.guava:guava` | CVE-2026-102554 | HIGH | 33.6.0-jre | 33.7.2-android |
| `io.opentelemetry:opentelemetry-api` | CVE-2026-118259 | MEDIUM | 1.62.0 | 1.67.0 |
| `org.mariadb.jdbc:mariadb-java-client` | CVE-2026-119210 | (blank in table) | 3.5.10 | 3.3.7, 3.4.5, 3.5.11 |
| `org.mariadb.jdbc:mariadb-java-client` | CVE-2026-119276 | (blank in table) | 3.5.10 | |
| `org.mariadb.jdbc:mariadb-java-client` | CVE-2026-119281 | (blank in table) | 3.5.10 | |
| `org.mariadb.jdbc:mariadb-java-client` | CVE-2026-119280 | LOW | 3.5.10 | |

**Distinct CVE IDs (8):** `CVE-2026-136270`, `CVE-2026-84243`, `CVE-2026-102554`, `CVE-2026-118259`, `CVE-2026-119210`, `CVE-2026-119276`, `CVE-2026-119281`, `CVE-2026-119280`.

Repeated package rows (e.g. glibc ×3 packages for the same CVE) inflate Trivy Total counts; the allowlist is **CVE-ID based**.

### Owner confirmation required before activation

Reply with all of the following (agents will not invent them):

1. **Owner approval** identity (e.g. product owner name / handle).
2. **Approved date** (ISO date).
3. **Expiration / review date** (ISO date; exception fails CI after this instant).
4. **Remediation ticket** URL or ID (create a tracking issue if none exists).
5. Explicit confirmation that the **8 CVE IDs** above are the only findings waived for digest `sha256:410dba713cf9941eb26caf66ab3e382d7a5600b478906f476345503432cfaa51`.

After confirmation, set `status: approved` in `Docs/security-exceptions.md` **and** `infra/security/keycloak-trivy-exception.json`, move the row under **Active exceptions**, and re-run `dependency-security`.

### Operator instructions (agents)

1. Re-scan on every PR/push; keep the Trivy table in the job log.
2. Do **not** skip the security job or add blanket `continue-on-error`.
3. New CVE, changed digest, expired exception, unapproved status, or scan/tool failure → job fails.
4. Prefer a cleaner Quay rebuild over extending the waiver.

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
