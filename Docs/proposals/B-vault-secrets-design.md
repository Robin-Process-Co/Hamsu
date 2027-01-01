# Proposal B — HashiCorp Vault for application and infrastructure secrets

**Status:** DRAFT linked from architecture §8.4 / D-122. **Not** itself a Decision Log entry until a Decision records adoption.  
**Date:** 2026-12-13 (restored 2026-12-14 onto `feature/vault-smtp`)  
**Scope:** Design + SMTP-only Vault-backed path. Vault **does not** remediate Keycloak Trivy findings (D-132 / [Hamsu#4](https://github.com/Robin-Process-Co/Hamsu/issues/4)).

Release blocker: [Hamsu#3](https://github.com/Robin-Process-Co/Hamsu/issues/3).

---

## 1. Recommendation

Architecture §8.4 already **allows** Vault as a secret-delivery product (D-122 / D-127). The **configured** bring-up path today remains Docker Secrets + host `.env` until Vault-backed SMTP is **implemented and verified** in the named development environment with synthetic credentials.

Adoption constraints for SMTP:

1. **SMTP-only** first; synthetic credentials in development.
2. Preserve Identity password consumption via **Vault Agent–rendered file** (`SMTP_PASSWORD_FILE`). Admin password field remains **write-only** (`smtp:manage`, D-128/D-129).
3. **Fail closed** when Vault is sealed or unavailable. **Disable** legacy `SMTP_PASSWORD` env fallback on the Vault-backed path.
4. Scan the pinned image with unchanged Trivy **before** promotion.
5. Bootstrap material (unseal/recovery keys, initial root token, AppRole `secret_id`) stays **out-of-band**.

**Same-VPS Vault is a SPOF** for apps and secret availability. Document shared-host failure risk in operations.

---

## 2–12

See implementation docs in `Docs/architecture.md` §8.4 (Vault SMTP subsection), `Docs/operations-runbooks.md` (Vault ops), and `Docs/admin-panel.md` Communications for the live contracts. Historical inventory and pilot sketch from 2026-12-13 remain design guidance; label **implemented / tested / planned** explicitly in those owning documents.

**Official image (verification 2026-12-14):** `hashicorp/vault:2.2.2` linux/amd64 digest `sha256:18c03dcc5589b1a67eb3c7bd74d6982747f0d835a285516b87e3992f085de5a4` (manifest list `sha256:dfa48c2fa2b0099ccb47681ec5c4804bf5aec9d6879ecfee07ad4b92a5427ad6`). Trivy of this digest: record in CI before claiming promotion readiness. The current pin is in `infra/security/IMAGE_PINS.md`.
