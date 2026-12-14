# IdP image gate round 2 — evidence (in progress)

**Status:** Spike evidence. Keycloak planes remain authoritative.  
**Branch:** `spike/authentik-admin-oidc`  
**Date:** 2026-12-14  
**Policy:** Unchanged Trivy from `.github/workflows/dependency-security.yml` (`ignore-unfixed: true`, `exit-code: 1`). No D-132 exception.

## Candidates selected (official upstream)

| Product | Tag | Why selected | linux/amd64 digest |
|---|---|---|---|
| authentik | `2026.11.0-distroless` | Current stable line; official distroless variant (smaller OS surface than full `2026.11.0`, which already **failed** this gate) | `sha256:e24c0de0d82f8f9c541069cf03ffabf81dfa64e98281fff7a18ff8f1483d293c` |
| authentik | `2026.5.10` | Latest patch on the maintained 2026.5 line | `sha256:3f75a43dd120fbe3445cb19761acd999723b4fdb6d394b59782775075e3e8619` |
| ZITADEL | `v4.22.0` | Latest stable (2026-12-09); scanned this round if authentik fails | `sha256:2fb7a51dae3234574acffd8c1d2aa8418712c0750ddb82e24248a7a58d60295d` |

Sources: authentik release/docs (2026.11 distroless); Docker Hub / GHCR tags; ZITADEL GitHub release v4.22.0.

**Prior FAIL (not re-run as candidate):** `ghcr.io/goauthentik/server:2026.11.0@sha256:8c0a4d243e1edd6ecb31b3147e9b799a3a85ce8c4d675d1ef1a2de450dec14b1` — 68 fixable findings (run 49166284901).

## Image gate results

_Filled after CI `idp-image-gate` completes._

| Image | PASS/FAIL | Distinct CVE notes | CI |
|---|---|---|---|
| authentik distroless | TBD | TBD | TBD |
| authentik 2026.5.10 | TBD | TBD | TBD |
| ZITADEL v4.22.0 | TBD | TBD | TBD |

## Verdict slots

| Area | Verdict |
|---|---|
| Image gate | TBD |
| Browser login | **NOT VERIFIED** this round until image gate PASS (per spike bounds) |
| Main-plane compatibility | See § token-exchange (documentation only; behavior unchanged) |

## Main-plane token-exchange (inspected; no behavior change)

### Who calls it

| Caller | File | When |
|---|---|---|
| Registration completion | `services/identity-service/src/registration.service.ts` | After password set + Keycloak user provision |
| Sign-in OTP completion | `services/identity-service/src/auth.service.ts` `loginComplete` | After purpose-bound `sign_in` OTP verifies |

Both call `KeycloakService.issueUserTokens`, which **prefers** `tokenExchange` and falls back to Resource Owner Password Grant only when a password is supplied (registration path).

### Why

Avoid re-collecting the user password after OTP. Identity-service already proved possession of the account via OTP (and registration password at provision time). Token-exchange mints user tokens as the confidential `identity-service` client for subject `keycloak_subject`.

### Guarantees that must be preserved

| Guarantee | Current encoding |
|---|---|
| Subject | Keycloak user id (`requested_subject` = `user_account.keycloak_subject`) |
| Audience / client | `audience` = `KEYCLOAK_PWA_CLIENT_ID` default `hamsu-pwa` |
| Token types | Access + refresh (`requested_token_type` refresh_token) |
| Lifetimes (D-126) | Access **15m**; refresh rotate ≤ **12h**; idle **30m** via realm client session settings (not per-request params) |
| Scope | Password-grant fallback uses `openid`; exchange relies on client/realm defaults for PWA audience |
| No password re-entry on sign-in | Sign-in path calls `issueUserTokens` **without** password → exchange required or hard fail |
| Fail closed | Missing tokens → `AUTH_SERVICE_UNAVAILABLE` / service error; do not invent local JWTs |

### Proposed alternatives (do **not** implement in this spike)

1. **Stay on Keycloak token-exchange** until a Decision names a replacement.
2. **authentik token exchange** (supported grant in OAuth2 provider docs) — would need equivalent `requested_subject` / audience mapping and D-126 lifetimes; unproven.
3. **One-time authorization code** minted server-side after OTP (if IdP supports a headless code issue API) — redesign; higher risk.
4. **Do not** re-enable password grant on every sign-in (weakens OTP-first flow and reintroduces password handling at login-complete).

**Main-plane compatibility verdict this round:** **NOT VERIFIED** for any replacement IdP (no alternate issuer wired). Compatibility **requirements** are documented; Keycloak behavior unchanged.

## Guardrails honored

- No merge to main, no deploy, no Trivy weaken, no D-132 exception request  
- Live VPS not used  
- PR #2 / homepage stash / Vault pilot untouched  
- Keycloak pins unchanged  
