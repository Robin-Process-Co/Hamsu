# Security exceptions register

**Authority:** Decision **D-132** / `agent.md` §9.5.  
**Purpose:** Owner-approved, time-bounded exceptions to the latest-stable / fix-available promotion rules.

Agents must **not** grant exceptions. An empty register means **no** approved exceptions.

## Active exceptions

_None approved._

## Proposed (awaiting owner approval — not binding)

| Field | Value |
|---|---|
| Component | Keycloak (main + admin IdP images) |
| Affected version / digest | `quay.io/keycloak/keycloak:26.8.2@sha256:410dba713cf9941eb26caf66ab3e382d7a5600b478906f476345503432cfaa51` |
| Advisory IDs | Trivy fixable: Guava CVE-2026-102554; OpenTelemetry / MariaDB Connector/J advisories reported on the same image (see latest `dependency-security` Trivy keycloak job) |
| Justification | Latest Quay 26.x image still ships transitive Java libraries with fixes that require a Keycloak distribution rebuild. Project does not rebuild Keycloak from source in this task. |
| Compensating controls | Admin/Main IdP isolation retained; Admin not exposed via Kong JWT routes; edge isolation on :3100 |
| Owner approval | **pending** — agents must not treat this row as approved |
| Approved date | — |
| Expiration / review date | — |
| Status | proposed |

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
| Status | proposed / approved / expired |

## Expired / closed

_None._
