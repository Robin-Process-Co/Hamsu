# Security exceptions register

**Authority:** Decision **D-132** / `agent.md` §9.5.  
**Purpose:** Owner-approved, time-bounded exceptions to the latest-stable / fix-available promotion rules.

Agents must **not** grant exceptions. An empty register means **no** approved exceptions.

## Active exceptions

_None approved._

## Proposed (awaiting owner approval — not binding)

| Field | Value |
|---|---|
| Component | Keycloak (main + admin IdP container images) |
| Affected / candidate versions | **Configured compose pin:** `quay.io/keycloak/keycloak:26.8.2@sha256:410dba713cf9941eb26caf66ab3e382d7a5600b478906f476345503432cfaa51`. **Evaluated rebuild (not promoted):** `quay.io/keycloak/keycloak:26.8.2-3` manifest list `sha256:7e66a96e4739239070aeaf72e4c5decf0f7f682cfc725b9f7ea2b336eaba38b3` (Quay last_modified 2026-11-19). Both digests still fail Trivy `--ignore-unfixed` with fixable Java findings. |
| Advisory IDs (fixable / gate-blocking) | Guava **CVE-2026-102554** (installed `33.6.0-jre`, scanner fixed version `33.7.2-android`); OpenTelemetry API **CVE-2026-118259** (installed `1.62.0`, fixed `1.67.0`); MariaDB Connector/J **CVE-2026-119210**, **CVE-2026-119276**, **CVE-2026-119281**, **CVE-2026-119280**; plus OS-layer fixables reported on the same Quay image (e.g. glibc **CVE-2026-136270** / **CVE-2026-84243** on earlier `26.8.2` CI scan). Evidence: CI `dependency-security` [48966781988](https://github.com/Robin-Process-Co/Hamsu/actions/runs/48966781988) and VPS Trivy of `26.8.2-3` (2026-12-12). |
| Upstream tracking | Guava: [keycloak/keycloak#54855](https://github.com/keycloak/keycloak/issues/54855) (`status/not-vulnerable` — maintainers state Keycloak does not use the Guava deserialization path). Rebuild policy: [keycloak/keycloak#55644](https://github.com/keycloak/keycloak/issues/55644) (Quay `26.8.2` is a moving tag with `-1`…`-3` package rebuilds). |
| Why dependencies cannot be upgraded in-repo | Keycloak is a **vendor-managed Quay distribution**. Transitive JARs (Guava, OTEL, MariaDB driver) are shipped inside the official image/Quarkus BOM. The project does **not** rebuild Keycloak from source, does **not** patch nested JARs inside the image, and must not invent an unsupported “fat-jar overwrite” pipeline. Independent `guava`/`opentelemetry` bumps in application lockfiles do **not** change the IdP image contents. Clearing findings requires a newer official Quay rebuild/release that updates those libraries, or an owner-approved time-bounded exception. |
| Risk assessment (Admin / Main IdP planes) | **Guava CVE-2026-102554:** Upstream Keycloak assessment is not-vulnerable for core product use (no Guava CompactHashMap/Set deserialization attack surface in normal IdP operation); residual risk is limited to hypothetical custom extensions performing that deserialization — none are deployed in this stack. **OTEL / MariaDB driver CVEs:** Admin and Main IdPs are isolated (D-054–D-060); Admin Panel is not on Kong JWT routes; Admin edge is dedicated (`:3100`); IdP management ports are not product-facing APIs. MariaDB driver code is present in the distribution but this deployment uses **PostgreSQL** for Keycloak DB URLs — the driver is not the configured runtime datastore client. Findings remain **scanner-fixable** and therefore gate-blocking under D-132 even when exploitability in this topology is low. |
| Compensating controls | Separate Admin vs Main IdP/realms/DBs; Admin not exposed via Kong JWT routes; edge isolation on Admin `:3100`; `deploy-vps` remains blocked while `dependency-security` fails; no CI gate skip; no manual production image push of unvetted digests. |
| Justification (summary) | Latest evaluated official 26.8.2 / 26.8.2-3 images still report fixable transitive CVEs that cannot be remediated inside this repository without an unauthorized Keycloak rebuild. Promotion of the full stack is blocked until Trivy is clean **or** this exception is explicitly owner-approved. |
| Owner approval | **pending** — agents must not treat this row as approved |
| Approved date | — |
| Expiration / review date | — (owner sets on approval; recommend ≤90 days) |
| Status | **proposed** (not active; not binding) |

### Owner review packet checklist

Before changing Status to `approved` and moving the row under **Active exceptions**, the owner must confirm:

1. Exact image tag + digest covered by the waiver (compose pin and/or `26.8.2-3`).
2. Advisory ID list above is accepted for the waiver window.
3. Upstream references `#54855` / `#55644` reviewed; vendor rebuild still preferred over permanent waiver.
4. Compensating controls remain in force; review/expiration date set.
5. CI `dependency-security` may then allow promotion **only** via the documented exception mechanism — do **not** delete or skip the Trivy job.

### Operator instructions (agents)

1. Re-scan any candidate digest on CI after a pin change. Do **not** manually push unvetted production images and do **not** skip the gate.
2. If Trivy still reports **fixable** CVEs on the newest official tag/rebuild: wait for a cleaner Quay rebuild **or** obtain owner approval of this proposed row.
3. Until approval or a clean scan: `deploy-vps` must remain blocked; development hosts may run a previously present IdP image without claiming D-132 promotion.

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
