# Development host Vault SMTP changes

**Authorization:** Owner authorized 2026-12-14 for bounded development-host Vault SMTP bring-up (not production).

## Scripts (Git-based deploy)

| Script | Purpose |
|---|---|
| `infra/scripts/vault-smtp-dev-bootstrap.sh` | Start Vault overlay, init/unseal file backend, AppRole, Agent, synthetic KV seed |
| `infra/scripts/vault-smtp-dev-verify.sh` | Synthetic checks: KV render, no `SMTP_PASSWORD` fallback, empty-file fail-closed |
| `infra/scripts/vault-smtp-dev-enable-ready.sh` | After verification: write non-secret readiness env tied to deployed revision + evidence path |
| `infra/scripts/vault-smtp-dev-rollback.sh` | Disable credential gate; stop Vault services; retain keys/volume by default |

Deploy workflow (`deploy-vps.yml`) syncs `docker-compose.vault.yml`, runs bootstrap + verify, and **keeps** `SMTP_SECURE_STORAGE_READY` closed until `enable-ready` after browser checks.

**Admin access:** development `edge-proxy` publishes Admin as `127.0.0.1:3100` only. Operators reach the panel through an SSH local-forward (`scripts/admin-ssh-tunnel.ps1` / `operations-runbooks.md` §1.6). Do not enable the credential gate until a full Super Admin session is completed in that browser path.

## Rollback

1. `bash infra/scripts/vault-smtp-dev-rollback.sh`
2. Recreate `admin-panel` / `identity-service` without Vault env as needed
3. Recovery keys remain under `/opt/hamsu/var/vault/keys` (offline backup)

## Out of scope

Production deploy, real SMTP passwords in chat/CI, automatic exception renewal.
