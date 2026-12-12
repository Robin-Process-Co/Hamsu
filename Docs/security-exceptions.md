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
| Candidate pin under evaluation | Prefer newest Quay rebuild on the 26.8.2 line: `quay.io/keycloak/keycloak:26.8.2-3` (manifest list `sha256:7e66a96e4739239070aeaf72e4c5decf0f7f682cfc725b9f7ea2b336eaba38b3`, Quay last_modified 2026-11-19). Prior compose pin `26.8.2@sha256:410dba713cf9941eb26caf66ab3e382d7a5600b478906f476345503432cfaa51` remains the configured tag until a clean Trivy result or an approved exception. |
| Advisory IDs | Trivy fixable on scanned `26.8.2` image: Guava **CVE-2026-102554**; OpenTelemetry **CVE-2026-118259**; MariaDB Connector/J CVEs; glibc fixable **CVE-2026-136270** / **CVE-2026-84243** (see `dependency-security` run [48966781988](https://github.com/Robin-Process-Co/Hamsu/actions/runs/48966781988)). |
| Upstream status (2026-12-12) | Quay rebuilds `26.8.2-1`…`26.8.2-3` exist for base-package fixes ([keycloak#55644](https://github.com/keycloak/keycloak/issues/55644)). Guava tracking [keycloak#54855](https://github.com/keycloak/keycloak/issues/54855) is labeled `status/not-vulnerable` by maintainers (deserialization path not used by Keycloak core), but **D-132 still blocks on scanner “fixable” findings** until Trivy is clean or an owner exception is recorded. No project-owned Keycloak source rebuild is authorized. |
| Justification | Official distribution still reports fixable transitive findings; clearing the gate requires either a clean official image digest verified by Trivy or an explicit owner waiver. |
| Compensating controls | Admin/Main IdP isolation retained; Admin not exposed via Kong JWT routes; edge isolation on :3100; deploy-vps remains blocked while the security job fails. |
| Owner approval | **pending** — agents must not treat this row as approved |
| Approved date | — |
| Expiration / review date | — |
| Status | proposed |

### Owner review instructions (required before promotion)

1. Re-scan the candidate digest on CI (`dependency-security` → Keycloak Trivy job) after any pin change. Do **not** manually push unvetted production images and do **not** skip the gate.
2. If Trivy still reports **fixable** CVEs on the newest official tag/rebuild: either wait for a newer Quay rebuild that clears them, or **approve this exception** by filling Owner approval / Approved date / Expiration and moving the row under **Active exceptions**.
3. If approving: cite the exact image tag+digest, advisory IDs covered, compensating controls, and a review date. Agents cannot approve.
4. Until approval or a clean scan: `deploy-vps` must remain blocked; development hosts may continue on the previously running IdP image without claiming D-132 promotion.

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
