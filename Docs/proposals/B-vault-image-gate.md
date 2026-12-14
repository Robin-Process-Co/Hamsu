# Vault image D-132 gate status (PR #5)

**Date:** 2026-12-14  
**Status:** Blocking for enabling `SMTP_SECURE_STORAGE_READY` / host promotion.  
**Not** covered by Keycloak exception `SE-132-KEYCLOAK`. Do **not** extend D-132 to Vault without a separate owner decision.

## Provenance

| Field | Value |
|---|---|
| Official product | HashiCorp Vault (Docker Hub verified publisher `hashicorp/vault`) |
| Latest stable checked | **2.2.2** (GitHub / Hub / releases.hashicorp.com, 2026-11-12). No newer stable tag than 2.2.2 as of 2026-12-14. |
| Configured pin | `hashicorp/vault:2.2.2@sha256:18c03dcc5589b1a67eb3c7bd74d6982747f0d835a285516b87e3992f085de5a4` (linux/amd64) |
| Manifest list | `sha256:dfa48c2fa2b0099ccb47681ec5c4804bf5aec9d6879ecfee07ad4b92a5427ad6` |
| Sources | [Docker Hub tags](https://hub.docker.com/r/hashicorp/vault/tags); [releases.hashicorp.com/vault](https://releases.hashicorp.com/vault/); [v2.2.2 notes](https://developer.hashicorp.com/vault/docs/updates/release-notes) |

## Trivy (unchanged policy)

Evidence: PR #5 `dependency-security` job failure on Vault matrix entry (e.g. run accompanying `feature/vault-smtp`; prior extract Total **27** fixable: L10 / M10 / H7 / C0).

Example HIGH / notable packages from the blocking table (not an exhaustive machine allowlist — full table remains in CI logs):

- `busybox` — CVE-2026-140044 (HIGH, fixed available)
- `libcrypto3` / OpenSSL family — CVE-2026-107494, CVE-2026-124709, CVE-2026-107496, CVE-2026-121482, CVE-2026-84786, CVE-2026-95691, CVE-2026-95692, and related LOW/MEDIUM rows

**Conclusion:** Latest official stable digest **fails** D-132. No cleaner official tag is available to pin today. Options:

1. **Wait** for a newer Quay/Hub rebuild or Vault patch that clears fixable OS/library findings; re-scan exact digest.  
2. **Owner-approved** time-bounded Vault-specific exception (separate from Keycloak SE-132) — **not** requested or created here.  
3. Keep Vault SMTP lab evidence for functional proof, but **do not** enable host credential gate / promote until (1) or (2).

## Lab vs host

| Item | Evidence | Status |
|---|---|---|
| Synthetic KV / Mailpit / rotation / no env fallback / sealed KV deny | [vault-smtp-lab run 49271483536](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49271483536) @ commit `83c34ce` (later commits fix CI capture; functional PASS lines present) | **Lab PASS** |
| Admin browser on development host | — | **NOT VERIFIED** |
| File-backend unseal/restore + AppRole Agent on VPS | — | **NOT VERIFIED** |
| Vault image Trivy | CI dependency-security Vault job | **FAIL** |
