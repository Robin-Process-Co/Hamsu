# Agent Coordination

Coordination record under Decision D-182. Only MasterAgent writes it. It is a dated snapshot: read live PR and CI state from GitHub. Policies stay in `agent.md`, decisions in `documentation-governance.md`, domain rules in their own documents.

## 1. Agents

| Agent | Area | Working location | Current assignment |
|---|---|---|---|
| MasterAgent | Coordination and delegated technical decisions | main checkout (no branch switching) | Coordination |
| Agent1 | Architecture, infrastructure, security, identity, database, CI/CD, controlled deployment | main checkout, commits through a private index | Releases; PR #45, #66, #70-#72; branch cleanup |
| Agent2 | Marketplace, competitions, contracts, finance | `-market` worktree | PR #44, #62, #63, #67, #73 |
| Agent3 | Communications, notifications, SMS, support, SLA | `-communications` worktree | PR #46, #68, #69; close-out of #43 |
| Agent4 | Frontend, design system, UX, accessibility, independent QA and acceptance | main checkout | PR #49, #64; acceptance of releases |

## 2. Protocol

- Channel: direct session messages between the local sessions.
- Request id: `REQ-YYYYMMDD-NN`, never reused. Technical decision id: `TD-NNN`.
- Report fields: agent, request, task, status, branch@SHA, evidence, dependencies and blockers, decision needed, next action.
- Status: `OPEN` -> `IN_PROGRESS` -> `ANSWERED` -> `CLOSED`; `ESCALATED` when the owner or an external party is needed. Sending a message closes nothing.
- Evidence labels: REAL, SIMULATED, MOCK, BLOCKED, NOT TESTED.
- Concurrency: one writer per file or checkout. No branch switching in another agent's checkout, no `git add -A`, no new clones or worktrees.
- Limit: coordination advances only while sessions are running and receive messages. Permission prompts and owner approvals are given by the owner in the session that needs them.

## 3. Delivery governance (owner directive, 2026-12-25)

Progress is measured by what is integrated, tested, deployed and usable, not by commits or pull requests. MasterAgent keeps one branch register, one merge queue and one release queue, checked in every coordination cycle; nothing is monitored while no session runs. Every branch has a responsible agent, a purpose and a next action. Before a new branch, check whether an existing one covers the task. Finished work is integrated before new work starts. Merge gates and deletion rules are those of `agent.md` §11; unmerged work is never deleted to lower the count. Merging is not deployment; deployment needs its own authorization and independent acceptance, and activates no business function.

## 4. Branch register (snapshot 2026-12-25, `main` 76a0db2)

25 branches on GitHub (with `main`), 41 local after the deletion of 7 fully merged local branches (§11.8), 43 distinct names besides `main`.

| Group | Branches | Count | Owner and next action |
|---|---|---|---|
| Open pull request | see §5 | 20 | as in §5 |
| Preservation (designated) | `preservation/*` | 8 | Agent1: keep |
| Superseded | `test/event-order-and-repeat` (in #62), `docs/reconciliation-20261218` (same patches on `main`) | 2 | Agent1: delete after preservation is confirmed |
| Old, with commits `main` does not have; no open pull request | `docs/vault-busybox-exception-proposal`, `feature/admin-dashboard-shell`, `feature/admin-kyc-kyb`, `feature/d134-main-login`, `feature/kyc-kyb-integration`, `feature/kyc-kyb-main-platform`, `feature/main-domain-https`, `fix/infrastructure-network-hardening`, `fix/registration-email-dispatch`, `fix/registration-otp`, `homepage/product-tour`, `spike/authentik-admin-oidc`, `verify/smtp-ui-598fb95` | 13 | Agent1: state for each whether its content is on `main`; owner authorizes any deletion |

## 5. Merge queue

No open pull request conflicts with `main`. `main` requires an up-to-date branch, so merges are serial.

| Wave | PR | Owner | State | Why not merged; next action |
|---|---|---|---|---|
| 0 docs | #59 | Agent1 | READY TO MERGE | owner authorization |
| 0 docs | #65 | MasterAgent | UNDER REVIEW | review, checks, authorization |
| 0 docs | #71 | Agent1 | UNDER REVIEW | after #65 |
| 0 docs | #60 | MasterAgent | UNDER REVIEW | authorization; decision log conflicts resolved at merge |
| 0 docs | #43 | Agent3 | BLOCKED | old failing check, far behind; move unique content, then close |
| 1 | #58 | Agent1 | READY TO MERGE | owner word in the executing session |
| 1 | #64 | Agent4 | READY TO MERGE | owner word |
| 1 | #49 | Agent4 | UNDER REVIEW | independent review and owner word |
| 1 | #70 | Agent1 | UNDER REVIEW | review, owner word |
| 3 | #66 | Agent1 | READY TO MERGE | owner word |
| 3 | #73 | Agent2 | UNDER REVIEW | Agent1 review |
| 3 | #62 | Agent2 | IN DEVELOPMENT | after #66; real-broker tests |
| 3 | #67, #63 | Agent2 | CI PASSED | tests only; after #62 |
| 2 | #45 | Agent1 | IN DEVELOPMENT | one release check to add, then owner word |
| 4 | #72 | Agent1 | UNDER REVIEW | checks, review, owner word |
| 5 | #44 | Agent2 | CI PASSED | owner authorization; financial switches stay off |
| 6 | #46, then #68, then #69 | Agent3 | UNDER REVIEW | stacked; #69 screen missing; sending stays off |

## 6. Release queue

| Release | Content | Also needed |
|---|---|---|
| A | #58, #64, #49, #70 | backup taken by the release, independent acceptance |
| B | #66, #73, #62, #67, #63 | event delivery verified on the server |
| C | #45, then the view-only marketplace pages switch (D-195) | owner word still needed |
| D | #72 | recovery drill |
| E | #44 | financial switches off |
| F | #46, #68, #69 | sending off |

Deployed: `76a0db2` (deploy-vps run of 2026-12-25). Public home and verification pages answer 200; marketplace pages answer 404 while their build switch is off. Signed-in behaviour is NOT TESTED.

**Release A (2026-12-25):** #58, #64, #70, #49 merged (main 6252e51), main CI and dependency scan green, deployed by run 51815695400 and runtime-checked; feature switches off, no migration. Signed-in live acceptance not yet complete.

### Releases A and B (approved, D-196; snapshot 2026-12-25)

| PR | Release | State |
|---|---|---|
| #58 | A | MERGED (d9873f1), not yet deployed |
| #64 | A | latest main brought in, checks running |
| #49 | A | last commits in independent review |
| #70 | A | last commits in independent review |
| #66, #67, #63 | B | release A is deployed; in preparation |
| #73 | B | in review |
| #62 | B | change after #66 |

## 7. Capability readiness

| Capability | Status | Blocker or next step |
|---|---|---|
| Registration and sign-in | DEPLOYED, signed-in NOT TESTED | owner-assisted acceptance (D-188) |
| Identity verification | DEPLOYED BUT DISABLED | Iranian infrastructure |
| Admin permissions and roles | grants DEPLOYED; roles IN DEVELOPMENT | #70, then D-189/D-190 work |
| Product catalog and document review (Admin) | DEPLOYED BUT DISABLED | no one holds the keys until D-189 is released |
| Opportunities, competitions, offers, allocation | DEPLOYED BUT DISABLED | #45, page switch, first configuration publication, approval rights |
| Platform configuration | DEPLOYED BUT DISABLED | permissions and a second approver |
| Contracts, invoices, finance screens | NOT IMPLEMENTED for users | ledger in #44 |
| Communications and notifications | CI PASSED, not merged | release F |
| Support and tickets | IN DEVELOPMENT | Agent3 |
| Backup and restore | UNDER REVIEW (#72); Admin screens NOT IMPLEMENTED | design in #71 |
| Infrastructure management screens | NOT IMPLEMENTED | none planned yet |

## 8. Requests, decisions and evidence

Request status is kept in the sessions. Open owner decisions are only in `OWNER-DECISIONS.md` (private, never committed). Released revision: `deploy-vps` runs. CI: checks of the exact SHA.
