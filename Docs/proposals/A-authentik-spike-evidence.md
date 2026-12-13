# Authentik Admin OIDC spike — evidence and go/no-go

**Status:** Spike evidence. **Not** a Decision Log entry. **Does not** authorize cutover.  
**Branch:** `spike/authentik-admin-oidc` (from `origin/main` @ `27865a5`)  
**Date:** 2026-12-13  
**Vault SMTP pilot:** separate; untouched.

---

## Recommendation

**NO-GO for replacing either Keycloak plane.**

authentik remains the preferred **candidate** if work continues: it supports two independent instances (D-055), Authorization Code + PKCE, and synthetic lab isolation on GitHub Actions. It is **not** ready to replace Keycloak.

**ZITADEL was not evaluated as a migration candidate.** authentik did not fail a mandatory product requirement that would force a vendor change (isolation model, Auth Code + PKCE, separate admin boundaries). Remaining failures are scanner (D-132), OAuth authorize bootstrap (`invalid_request`), and unfinished browser E2E. Switching vendors would re-open those same gates.

---

## Inventory (code + compose; Keycloak remains authoritative)

| Area | Integration | Notes |
|---|---|---|
| Main IdP | `keycloak` + `KeycloakService` | User provision, password set, **token-exchange**, password-grant fallback |
| Admin IdP | `keycloak-admin` + `admin-idp.ts` | Password grant login, Admin API enablement/OTP/password/session revoke |
| Admin product gates | `admin-auth-service.ts` | Singleton Super Admin, password + TOTP setup, session idle/absolute, revoke |
| Main-token reject | `token-guard.ts` | Realm/`hamsu-pwa`; spike adds `MAIN_OIDC_ISSUER` / `MAIN_OIDC_CLIENT_ID` |
| Bootstrap | `infra/scripts/admin-idp-bootstrap.sh` | Keycloak-only; not switched |

### Existing accounts / enrollments

| Source | Result |
|---|---|
| Live VPS Keycloak/Admin DB counts | **Not collected.** Auto-review blocked SSH inventory against the live host. User required an approved isolated environment; the live VPS must not be used as a substitute. |
| Synthetic lab (GitHub Actions) | Created only: `spike-participant` (main), `spike-superadmin` (admin). No real accounts migrated. |

---

## What the spike implemented (opt-in only)

- Flag `ADMIN_OIDC_FLOW=authorization_code_pkce` + `ADMIN_IDP_VENDOR=authentik`
- Default path remains Keycloak password grant
- OIDC start/callback, DB-backed PKCE (`admin_oidc_pkce`), token audience/issuer checks, disablement probe
- Lab compose: **two** authentik instances, separate Postgres, separate secret keys, no Docker socket, not wired into `deploy-vps`
- Workflow: `.github/workflows/idp-spike.yml` (spike branch / workflow_dispatch only)

Keycloak pins and production compose services were **not** removed or switched.

---

## Evidence (tested)

| Check | Result | Evidence |
|---|---|---|
| Two instances + issuers + JWKS | **Pass** | Run [49166284901](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49166284901): `isolation_ok`; distinct issuers on `:9100` / `:9101`; distinct signing key ids |
| Synthetic OAuth clients | **Pass** | Same run: providers/apps created; Admin redirect URIs include `http://127.0.0.1:3100/api/auth/oidc/callback` |
| Admin unit tests + production build | **Pass** | `npm test` + `npm run build` on spike workflow |
| Main-plane token reject probe | **Pass** | Playwright request test passed in multiple runs |
| Admin Auth Code + PKCE browser login | **Fail** | Authentik returns `error=invalid_request` / `The request is otherwise malformed` **before** the login UI completes. Latest: run [49166284901](https://github.com/Robin-Process-Co/Hamsu/actions/runs/49166284901) |
| Trivy on pinned digest | **Fail (gate holds)** | `ghcr.io/goauthentik/server:2026.11.0@sha256:8c0a4d243e1edd6ecb31b3147e9b799a3a85ce8c4d675d1ef1a2de450dec14b1` — **68** findings with fixes (policy identical to `dependency-security.yml`: `ignore-unfixed: true`, `exit-code: 1`). Example HIGH: glibc CVE-2026-136270, openssl CVE-2026-107494, setuptools CVE-2025-47273. **No exception requested or applied.** |
| Live VPS / Keycloak planes switched | **Not done** (correct) | |
| Real account/secret migration | **Not done** (correct) | |

---

## Main-plane compatibility gaps (blocking before any cutover)

1. **Token-exchange** after OTP (`KeycloakService.tokenExchange`) — no authentik equivalent implemented.
2. Keycloak Admin API surface used by identity-service (create user, reset password, master `admin-cli`).
3. Kong JWT validation against main issuer/JWKS must be re-pointed and re-proven.
4. D-126 session lifetime mapping must be re-expressed in authentik token validity.
5. Admin password-grant + residual OTP heal paths must stay until Auth Code E2E + setup gates are proven.
6. Image must pass D-132 Trivy or receive an **owner** exception in `security-exceptions.md`.

---

## Operational risks

- authentik image currently **fails the same Trivy gate** that blocks Keycloak; swapping vendors does not clear D-132.
- OAuth authorize still malformed in lab — root cause not closed (PKCE/client metadata/host URL still under investigation).
- Same-host lab still shares CI runner resources; production would still need two IdP processes/DBs.
- Interactive authentik `akadmin` UI login was **not** enabled as an Admin Panel operator path; bootstrap API token is machine-only for lab setup.

---

## Rollback

1. Leave `ADMIN_OIDC_FLOW` unset (default Keycloak password grant).
2. Do not deploy `infra/idp-spike` or spike workflow to the VPS.
3. Delete spike lab containers if any were started elsewhere.
4. Branch can remain unmerged; Keycloak compose pins unchanged.

---

## Acceptance criteria for a future GO

1. Browser Admin Auth Code + PKCE reaches `setup_password` / `setup_totp` / `active` with singleton gates intact.
2. Main-token rejection proven with real tokens from both planes.
3. Account disablement and session revoke proven against authentik Admin API.
4. Exact pinned digest passes existing Trivy policy **or** owner exception recorded.
5. Main-plane token issuance design Decision recorded (token-exchange replacement).
6. Explicit cutover Decision; dual-run Keycloak until proven.

---

## Changed files (spike branch)

- `.github/workflows/idp-spike.yml`
- `admin/src/lib/oidc-pkce.ts`, `oidc-pkce.test.ts`, `authentik-admin-api.ts`, `token-guard.ts`, `admin-auth-service.ts`, `admin-idp.ts`, `admin-db.ts`
- `admin/src/pages/api/auth/oidc/*`, `admin/src/pages/login/index.tsx`, `admin/package.json`, `admin/tsconfig.json`
- `infra/idp-spike/*`
- This evidence document

**Not changed:** Keycloak image pins, `deploy-vps.yml` IdP services, PR #2 branch contents, homepage, Vault pilot.
