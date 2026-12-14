# Development host changes that require separate authorization

This isolated lab (`docker-compose.vault-smtp-lab.yml` + `run-e2e.sh`) does **not** modify `/opt/hamsu` or the live development VPS.

To verify **Admin browser** save / rotation / restart on the **target development host**, the following changes would be required. **Do not apply without separate owner authorization.**

| # | Change | Why |
|---|---|---|
| 1 | Deploy / pull `feature/vault-smtp` (or merged equivalent) on the host | Code for Vault write adapter + credential gate |
| 2 | Add Compose overlay: `-f docker-compose.vault.yml` (or promote lab patterns to non-dev Vault with TLS) | Run Vault beside the stack |
| 3 | Host files outside git: AppRole `role_id` / `secret_id` for Admin + Identity; recovery/unseal material offline | Workload auth |
| 4 | Env on `admin-panel`: `SMTP_SECRET_BACKEND=vault`, `VAULT_ADDR`, AppRole file paths | Admin writes to KV |
| 5 | Env on `identity-service`: `SMTP_SECRET_BACKEND=vault`, `SMTP_PASSWORD_FILE` from Agent volume; **unset** `SMTP_PASSWORD` | Fail-closed read path |
| 6 | Start/configure Vault Agent to render `smtp-password.ctmpl` → shared secret file | Identity consumption |
| 7 | Set **all** of: `SMTP_SECRET_BACKEND=vault`, `VAULT_ADDR`, `SMTP_SECURE_STORAGE_READY=1`, and `SMTP_SECURE_STORAGE_EVIDENCE=<lab/host evidence URL or path>` **only after** verification | Lifts Admin credential gate; a bare READY flag alone is rejected by code |
| 7b | Vault image must pass unchanged Trivy **or** a separate owner Vault exception (Keycloak SE-132 does **not** apply) | D-132 — see `Docs/proposals/B-vault-image-gate.md` |
| 8 | Provide a synthetic SMTP sink reachable from the host (Mailpit/lab relay) — not a real provider | Delivery proof |
| 9 | Pass Vault image Trivy (currently **FAIL** on `2.2.2@sha256:18c03dcc…`, 27 fixable) or owner D-132 exception | D-132 promotion gate |

**Out of scope without further approval:** production deploy, real SMTP credentials, merging PR #5 to `main`.
