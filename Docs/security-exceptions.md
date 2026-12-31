# Security exceptions register

**Authority:** Decision **D-132** / `agent.md` §9.5.  
**Purpose:** Owner-approved, time-bounded exceptions to the latest-stable / fix-available promotion rules.

Machine-readable allowlists:

- Keycloak: `infra/security/keycloak-trivy-exception.json` (enforced by `dependency-security.yml`)
- Vault: `infra/security/vault-trivy-exception.json` (enforced by `dependency-security.yml`; **separate** from Keycloak)

Matching is **vulnerability ID + package + target class** (plus installed version and file path when a row records them) from the raw scan — an ID alone does not waive a new occurrence.

## Active exceptions

### SE-132-KEYCLOAK-26.8.4-2-OTEL-118259

| Field | Value |
|---|---|
| Exception ID | `SE-132-KEYCLOAK-26.8.4-2-OTEL-118259` |
| Status | **approved** (product owner: D-331, 2026-12-30; go-ahead for this change 2026-12-31; development host: D-360, 2027-01-01), active |
| Component | Keycloak 26.8.4 image from the vendor rebuild 26.8.4-2 (main + admin IdP), private `ghcr.io/robin-process-co/hamsu-keycloak` |
| Exact digest | `ghcr.io/robin-process-co/hamsu-keycloak@sha256:66b52ec295186bd75da79ceb597365a4a74dc4ec947f067610712ef1793f00e3` (published by `keycloak-image.yml` run 52732641015) |
| Advisory and severity | `CVE-2026-118259` (GHSA-ccrj-gw8r-854m), **MEDIUM**, CVSS 5.3 |
| Scope | Only this finding in `io.opentelemetry:opentelemetry-api` **1.62.0** at `opt/keycloak/lib/lib/main/io.opentelemetry.opentelemetry-api-1.62.0.jar` (Java), only this digest, only Test/Stage and, by D-360, the development host. No commercial use. Another version, path, CVE or image fails CI. |
| Evidence | [Scan of this digest](https://github.com/Robin-Process-Co/Hamsu/actions/runs/52737273709/job/163221410883): the only fixable finding. |
| Justification | The jar ships inside Keycloak's Quarkus distribution; replacing it is not vendor-supported. The parsing concerned is reachable only with tracing on. 26.8.4 is the latest release on 2026-12-31; none carries the fix (1.67.0). |
| Compensating controls | `KC_TRACING_ENABLED=false` on both services; `infra/security/check-keycloak-tracing.py` fails CI if tracing could be on; the publish job checks that the image reports `kc.tracing-enabled = false`. |
| Remediation | [keycloak/keycloak#54856](https://github.com/keycloak/keycloak/issues/54856). Remove this exception and return the image to the strict scan once a supported Keycloak release ships `opentelemetry-api` ≥ 1.67.0. |
| Review | Weekly: advisory, upstream issue, newest release, scan. A change of any of them stops the use of this exception until it is assessed. |
| Activated / expires | 2026-12-31 / **2027-04-15T00:00:00Z**, the latest date D-331 allows. No automatic renewal. |

| Review date | Result |
|---|---|
| 2026-12-31 | Advisory unchanged (medium, fixed in 1.67.0); upstream issue open; latest release 26.8.4; one fixable finding on this digest; tracing off on both services |
| 2027-01-01 | For the development host (D-360): advisory unchanged (medium, fixed in 1.67.0); upstream issue open; latest release 26.8.4; the [scan of this digest](https://github.com/Robin-Process-Co/Hamsu/actions/runs/53045352040/job/164254516924) of 2026-12-31 passed with this one exception; both environments use the same digest and `KC_TRACING_ENABLED=false` from `docker-compose.dev.yml`. Read from the repository and upstream, not on the host, which still runs an older release |

### SE-132-REDIS-7.4-LINE

An exception to the default of the latest stable release (`agent.md` §9.1). It waives no finding: the image stays in the strict scan.

| Field | Value |
|---|---|
| Exception ID | `SE-132-REDIS-7.4-LINE` |
| Status | **approved** (product owner, 2026-12-31, recorded through the coordinating session), active |
| Component | Redis, image `hamsu/redis:7.4.12` built from `redis:7.4.12-alpine@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe` (`infra/docker/redis`) |
| Affected version | The 7.4 line, at its newest patch: 7.4.12 on 2026-12-31. Latest upstream stable release that day: 8.12.2 |
| Advisory IDs | None. Any finding with an available fix still fails CI |
| Justification | 7.4 still receives patches (supported to 2029-12-01 per endoflife.date). A change of the major version needs its own test of the persisted data, of the clients of the services and of the way back |
| Compensating controls | Strict image scan in `dependency-security.yml`; Redis is reachable only on the internal Docker network and holds no authoritative session |
| Remediation | Move to 8.x as a separate, tested change |
| Expiration / review | Ends when that change is released. The owner gave no review date. It does not cover a 7.4 patch that is no longer the newest, or a line without support |

## Superseded exceptions

The two records below name the former image digest. It stays in use on a server until that server gets the new image; neither record is extended.

### SE-132-KEYCLOAK-26.8.4-OTEL-118259

| Field | Value |
|---|---|
| Exception ID | `SE-132-KEYCLOAK-26.8.4-OTEL-118259` |
| Status | **superseded** 2026-12-31 (was approved, owner instruction, 2026-12-22) |
| Component | Hardened Keycloak 26.8.4 image (main + admin IdP), private `ghcr.io/robin-process-co/hamsu-keycloak` |
| Exact digest | `ghcr.io/robin-process-co/hamsu-keycloak@sha256:80d251320f8390072b586a5ebc933c3af476662cc02264b0330c1b1c9ae6e90f` (private package; published 2026-12-22 by `keycloak-image.yml` run 51065271561) |
| Scope | Only `CVE-2026-118259` in `io.opentelemetry:opentelemetry-api` **1.62.0** at `opt/keycloak/lib/lib/main/io.opentelemetry.opentelemetry-api-1.62.0.jar` (Java). Another version, path, CVE or image fails CI. |
| Justification | The jar ships inside Keycloak's Quarkus distribution; replacing it in an augmented build is not vendor-supported. The flaw (W3C tracestate parsing) is reachable only with tracing enabled. No supported release carries the fix (1.67.0). |
| Compensating controls | `KC_TRACING_ENABLED=false` on both services; `infra/security/check-keycloak-tracing.py` fails CI if tracing could be enabled; the publish job checks the image reports `kc.tracing-enabled = false`. |
| Remediation | [keycloak/keycloak#54856](https://github.com/keycloak/keycloak/issues/54856). Remove this exception and return the image to the strict scan once a supported Keycloak release ships `opentelemetry-api` ≥ 1.67.0. |
| Activated / expires | 2026-12-22 / **2027-01-13T00:00:00Z**, no automatic renewal |

### SE-132-KEYCLOAK-26.8.4-NSS-149235

**Owner-accepted temporary risk, not remediated.** The finding stays visible in every scan report.

| Field | Value |
|---|---|
| Exception ID | `SE-132-KEYCLOAK-26.8.4-NSS-149235` |
| Status | **superseded** 2026-12-31 (was approved, owner instruction in the TASK 13F session, 2026-12-23) |
| Component | Hardened Keycloak 26.8.4 image (main + admin IdP), private `ghcr.io/robin-process-co/hamsu-keycloak` |
| Exact digest | `ghcr.io/robin-process-co/hamsu-keycloak@sha256:80d251320f8390072b586a5ebc933c3af476662cc02264b0330c1b1c9ae6e90f`, the same digest as the exception above |
| Advisory and severity | `CVE-2026-149235`, **HIGH** (Trivy 0.77.0, database of 2026-12-23) |
| Scope | Only the RHEL 9 OS packages `nspr` **4.39.0-7.el9_8** and `nss`, `nss-softokn`, `nss-softokn-freebl`, `nss-sysinit`, `nss-util` **3.124.0-7.el9_8**, target class `os`. Another package, version, CVE or image fails CI. |
| Evidence | Found on 2026-12-23 by Trivy 0.77.0 on the VPS against the upstream base `quay.io/keycloak/keycloak:26.8.4@sha256:7cc5baee…`. The hardened image replaces only `sqlite-libs`, so it carries the same packages. The CI scan of the hardened digest is the binding evidence. |
| Available remediation | Vendor-fixed packages exist: `nspr` 4.39.0-8.el9_8 and `nss*` 3.124.0-8.el9_8. A hardened image carrying them would remove the finding. The owner chose not to rebuild or publish the image in TASK 13F. |
| Justification | Owner-accepted temporary risk while the shared image is not rebuilt. Not a false positive, and not fixed. |
| Residual risk | Whether the flaw is reachable from Keycloak's runtime has not been established; it is treated as applicable. |
| Compensating controls | None specific. Trivy stays mandatory. These rows carry their own expiry; any other fixable finding, version, path, digest change or expiry fails CI. |
| Removal | Remove these rows when a corrected hardened image is published and pinned. |
| Activated / expires | 2026-12-23 / **2027-01-13T00:00:00Z**, the maximum expiry confirmed by the owner on 2026-12-23. Remove earlier when a corrected image is available. No automatic extension is authorized. |

### SE-132-KEYCLOAK-26.8.2-410dba71

**2026-12-22 — superseded.** PR #32 retires the 26.8.2 image this exception bound. Its allowlist file was replaced by `SE-132-KEYCLOAK-26.8.4-OTEL-118259`, which keeps only the OpenTelemetry row. The record below is kept for history.

| Field | Value |
|---|---|
| Exception ID | `SE-132-KEYCLOAK-26.8.2-410dba71` |
| Status | **superseded** 2026-12-22 (was approved) |
| Component | Keycloak (main + admin IdP container images) |
| Exact digest | `quay.io/keycloak/keycloak:26.8.2@sha256:410dba713cf9941eb26caf66ab3e382d7a5600b478906f476345503432cfaa51` |
| Evidence (raw CI scan) | [dependency-security run 49154432304](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49154432304) / [keycloak job 151208547459](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49154432304/job/151208547459) (2026-12-13). Policy: Trivy `ignore-unfixed: true`. Unfiltered report remains visible in CI. |
| Remediation ticket | [Hamsu#4](https://github.com/Robin-Process-Co/Hamsu/issues/4) |
| Activated at (technical) | `2026-12-14T12:59:46Z` |
| Expires at | `2027-01-13T12:59:46Z` (exactly 30 calendar days after activation; **no automatic renewal**) |
| Approver metadata | **Not collected** for this exception — project owner instruction 2026-12-14. Unrelated exceptions still use the template fields below unless similarly waived. |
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

**Gate behavior:** Trivy remains mandatory. Digest mismatch, expiry, scanner failure, or any fixable finding outside this package+CVE+target allowlist **fails** CI. A green Keycloak job under this exception is **passed with a temporary D-132 exception**, not a clean scan.

**2026-12-22 note:** superseded by `SE-132-KEYCLOAK-26.8.4-OTEL-118259` on owner instruction (see above).

---

### SE-132-VAULT-2.2.2-18c03dcc

| Field | Value |
|---|---|
| Exception ID | `SE-132-VAULT-2.2.2-18c03dcc` |
| Status | **approved** (active) |
| Component | HashiCorp Vault (SMTP overlay container image) |
| Exact digest | `hashicorp/vault:2.2.2@sha256:18c03dcc5589b1a67eb3c7bd74d6982747f0d835a285516b87e3992f085de5a4` |
| Evidence (raw CI scan) | [dependency-security run 49293026610](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49293026610) / [vault job 151665102720](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49293026610/job/151665102720) (2026-12-14). Policy: Trivy `ignore-unfixed: true`. |
| Remediation ticket | [Hamsu#6](https://github.com/Robin-Process-Co/Hamsu/issues/6) |
| Activated at (technical) | `2026-12-14T18:22:16Z` |
| Expires at | `2027-01-13T18:22:16Z` (exactly 30 calendar days after activation; **no automatic renewal**) |
| Approver metadata | **Not collected** at activation — project owner instruction 2026-12-14 (same waiver as Keycloak for this exception only). **Amendment 2026-12-20:** product owner explicit chat decision (TASK 08J) accepting the temporary residual risk of the five BusyBox findings below; recorded as `owner_approval` / `approved_at` in the manifest. |
| Upstream check | Re-checked **2026-12-20**: Docker Hub `hashicorp/vault` `2.2.2`, `2.2` and `latest` still resolve to manifest list `sha256:dfa48c2f…`, and GitHub has no release after v2.2.2. No compliant patched official image exists. Original check: latest supported stable **2.2.2** as of 2026-12-14 ([releases.hashicorp.com/vault](https://releases.hashicorp.com/vault/), [GitHub v2.2.2](https://github.com/hashicorp/vault/releases/tag/v2.2.2)). |
| Scope | Exact OS + gobinary package/target occurrences for the vulnerability IDs listed below. Does **not** cover Keycloak or any other image. |

#### Allowlist — OS target class (Alpine, fixable)

| Packages | Vulnerability | Severity | Installed | Fixed version (scanner) |
|---|---|---|---|---|
| `busybox`, `busybox-binsh`, `ssl_client` | CVE-2026-140044 | HIGH | 1.37.0-r31 | 1.37.0-r32 |
| `libcrypto3`, `libssl3` | CVE-2026-107494 | HIGH | 3.5.9-r0 | 3.5.10-r0 |
| `libcrypto3`, `libssl3` | CVE-2026-124709 | HIGH | 3.5.9-r0 | 3.5.9-r2 |
| `libcrypto3`, `libssl3` | CVE-2026-107496 | MEDIUM | 3.5.9-r0 | 3.5.9-r1 |
| `libcrypto3`, `libssl3` | CVE-2026-121482 | MEDIUM | 3.5.9-r0 | 3.5.10-r0 |
| `libcrypto3`, `libssl3` | CVE-2026-84786 | MEDIUM | 3.5.9-r0 | (blank in table) |
| `libcrypto3`, `libssl3` | CVE-2026-95691 | MEDIUM | 3.5.9-r0 | 3.5.9-r1 |
| `libcrypto3`, `libssl3` | CVE-2026-95692 | MEDIUM | 3.5.9-r0 | (blank in table) |
| `libcrypto3`, `libssl3` | CVE-2026-107493 | LOW | 3.5.9-r0 | 3.5.9-r2 |
| `libcrypto3`, `libssl3` | CVE-2026-120666 | LOW | 3.5.9-r0 | 3.5.10-r0 |
| `libcrypto3`, `libssl3` | CVE-2026-84785 | LOW | 3.5.9-r0 | (blank in table) |
| `libcrypto3`, `libssl3` | CVE-2026-88822 | LOW | 3.5.9-r0 | 3.5.9-r1 |
| `libcrypto3`, `libssl3` | CVE-2026-88823 | LOW | 3.5.9-r0 | (blank in table) |

#### Allowlist — gobinary target class (fixable)

| Packages | Vulnerability | Severity | Installed | Fixed version (scanner) |
|---|---|---|---|---|
| `go.opentelemetry.io/otel/sdk`, `go.opentelemetry.io/otel/trace` | CVE-2026-128085 | MEDIUM | v1.45.0 / v1.46.0 | 1.47.0 |
| `golang.org/x/crypto` | GO-2026-5932 | UNKNOWN | v0.58.0 | 0.58.1-0.20261009181718-2f1f834330b2 |
| `golang.org/x/net`, `stdlib` | CVE-2026-97044 | UNKNOWN | v0.62.0 / v1.27.4 | 0.64.0 / 1.26.12, 1.27.5 |
| `golang.org/x/net`, `stdlib` | CVE-2026-97047 | UNKNOWN | v0.62.0 / v1.27.4 | |
| `stdlib` | CVE-2026-97048 | UNKNOWN | v1.27.4 | |
| `stdlib` | CVE-2026-97049 | UNKNOWN | v1.27.4 | |
| `stdlib` | CVE-2026-97050 | UNKNOWN | v1.27.4 | 1.27.5 |
| `stdlib` | CVE-2026-97053 | UNKNOWN | v1.27.4 | 1.26.12, 1.27.5 |

#### Amendment 2026-12-20 — BusyBox (OS target class, fixable)

The pinned digest did not change. Trivy v0.70.0 (the CI version, DB 2026-12-20) reported 15 new package/target keys, all for BusyBox, so [dependency-security run 50662180622](https://github.com/Robin-Process-Co/Hamsu/actions/runs/50662180622) failed closed. The owner accepted them on 2026-12-20 under this exception's existing lifecycle. They supersede the seven-day proposal in PR #15.

| Packages | Vulnerability | Severity | Installed | Fixed version (scanner) |
|---|---|---|---|---|
| `busybox`, `busybox-binsh`, `ssl_client` | CVE-2026-124747 | HIGH | 1.37.0-r31 | 1.37.0-r35 |
| `busybox`, `busybox-binsh`, `ssl_client` | CVE-2026-38754 | HIGH | 1.37.0-r31 | 1.37.0-r33 |
| `busybox`, `busybox-binsh`, `ssl_client` | CVE-2026-38753 | MEDIUM | 1.37.0-r31 | 1.37.0-r34 |
| `busybox`, `busybox-binsh`, `ssl_client` | CVE-2026-38755 | MEDIUM | 1.37.0-r31 | 1.37.0-r35 |
| `busybox`, `busybox-binsh`, `ssl_client` | CVE-2025-60876 | LOW | 1.37.0-r31 | 1.37.0-r35 |

- **Justification:** no patched official image exists, and rebuilding or modifying the vendor Vault image is out of scope. Vault runs only in the development SMTP overlay. BusyBox is the image's shell and utility layer, not the Vault server binary.
- **Compensating controls:** the six controls in the manifest still apply. Vault is reachable only on the Docker network (no host publish). The lab Vault binds to `127.0.0.1` only. The overlay is development-only.
- **Expiry:** unchanged, `2027-01-13T18:22:16Z`. No automatic extension.
- **Gate:** Trivy stays mandatory. New unmatched findings, a digest change, scanner failure, or expiry still fail CI. On 2026-12-20 the enforcer passed the amended manifest against the same scan, and still failed for an added CVE, a changed digest, and an expired date.
- **Periodic verification:** `vault-d132-monitor.yml` checks upstream daily and re-scans without renewing.
- **Removal:** remove this exception and its manifest when a compliant patched official image replaces the pin ([Hamsu#6](https://github.com/Robin-Process-Co/Hamsu/issues/6)).

**Occurrence counts from activation evidence:** Alpine OS **27** package-level fixable rows + gobinary **11** = **38** matched occurrences (not an allowlist of “27”). Machine allowlist rows are the CVE+package+target entries in `infra/security/vault-trivy-exception.json`.

**Gate behavior:** Trivy remains mandatory. Digest mismatch, expiry, scanner failure, or any fixable finding outside this allowlist **fails** CI. A green Vault job under this exception is **passed with a temporary Vault D-132 exception**, not a clean scan. Daily monitoring (`vault-d132-monitor.yml`) must not renew this exception or auto-deploy an untested image.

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
