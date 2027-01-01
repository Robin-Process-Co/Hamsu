# Vault image D-132 gate status

**Date:** 2026-12-14  
**Status:** Closed 2026-12-31. The pin is now `hashicorp/vault:2.2.3` on the strict scan path, without an exception (`infra/security/IMAGE_PINS.md`). The text below is the record of the former exception `SE-132-VAULT-2.2.2-18c03dcc`.  
**Not** covered by Keycloak exception `SE-132-KEYCLOAK`. Do **not** merge the two allowlists.

## Provenance

| Field | Value |
|---|---|
| Official product | HashiCorp Vault (Docker Hub verified publisher `hashicorp/vault`) |
| Latest stable checked (2026-12-14) | **2.2.2** ([releases.hashicorp.com/vault](https://releases.hashicorp.com/vault/), [GitHub releases](https://github.com/hashicorp/vault/releases/tag/v2.2.2), [release notes](https://developer.hashicorp.com/vault/docs/updates/release-notes)) |
| Configured pin | `hashicorp/vault:2.2.2@sha256:18c03dcc5589b1a67eb3c7bd74d6982747f0d835a285516b87e3992f085de5a4` (linux/amd64) |
| Manifest list | `sha256:dfa48c2fa2b0099ccb47681ec5c4804bf5aec9d6879ecfee07ad4b92a5427ad6` |

## Exception

| Field | Value |
|---|---|
| Exception ID | `SE-132-VAULT-2.2.2-18c03dcc` |
| Machine allowlist | `infra/security/vault-trivy-exception.json` |
| Enforcer | `infra/security/enforce-vault-trivy-exception.mjs` |
| Activation evidence | [run 49293026610](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49293026610) / [job 151665102720](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49293026610/job/151665102720) |
| Activated at | `2026-12-14T18:22:16Z` |
| Expires at | `2027-01-13T18:22:16Z` (exactly +30d; no auto-renewal) |
| Remediation | [Hamsu#6](https://github.com/Robin-Process-Co/Hamsu/issues/6) |
| Daily monitor | `.github/workflows/vault-d132-monitor.yml` |

Allowlist is the exact OS + gobinary package/target occurrences in the exception JSON (38 matched package-level rows across 21 CVE/advisory groupings). Do not treat “~27 fixable” as the allowlist.

A green Vault CI job under this exception is **passed with a temporary Vault D-132 exception**, never a clean scan.

## Lab vs host

| Item | Evidence | Status |
|---|---|---|
| Synthetic KV / Mailpit / rotation / no env fallback / sealed KV deny | [vault-smtp-lab run 49271483536](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49271483536) @ commit `83c34ce` | **Lab PASS** |
| Development-host bootstrap / verify scripts | `infra/scripts/vault-smtp-dev-*.sh` | Implemented; host run recorded in deploy logs when executed |
| Admin browser on development host | — | Record after deploy |
| Real SMTP credential entry | gated by readiness | Disabled until enable-ready after verification |
