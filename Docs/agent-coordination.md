# Agent Coordination

Coordination record under Decision D-182. Only MasterAgent writes it. It is a dated snapshot: read live PR and CI state from GitHub. Policies stay in `agent.md`, decisions in `documentation-governance.md`, domain rules in their own documents.

## 1. Agents

| Agent | Area | Working location | Current assignment |
|---|---|---|---|
| MasterAgent | Coordination and delegated technical decisions | main checkout (no branch switching) | Coordination |
| Agent1 | Architecture, infrastructure, security, identity, database, CI/CD, controlled deployment | main checkout, commits through a private index | Release of PR #56 then #57; PR #45 |
| Agent2 | Marketplace, competitions, contracts, finance | `-market` worktree | PR #44 (frozen candidate), activation gates, TASK 17 |
| Agent3 | Communications, notifications, SMS, support, SLA | `-communications` worktree | TASK 15, TASK 17, PR #46 |
| Agent4 | Frontend, design system, UX, accessibility, independent QA and acceptance | main checkout | Live acceptance of `1f7c11b`; TASK 16, PR #49 |

## 2. Protocol

- Channel: direct session messages between the local sessions.
- Request id: `REQ-YYYYMMDD-NN`, never reused. Technical decision id: `TD-NNN`.
- Report fields: agent, request, task, status, branch@SHA, evidence, dependencies and blockers, decision needed, next action.
- Status: `OPEN` -> `IN_PROGRESS` -> `ANSWERED` -> `CLOSED`; `ESCALATED` when the owner or an external party is needed. Sending a message closes nothing.
- Evidence labels: REAL, SIMULATED, MOCK, BLOCKED, NOT TESTED.
- Concurrency: one writer per file or checkout. No branch switching in another agent's checkout, no `git add -A`, no new clones or worktrees.
- Limit: coordination advances only while sessions are running and receive messages. Permission prompts and owner approvals are given by the owner in the session that needs them.

## 3. Tasks

| Task | Owner | State on 2026-12-25 |
|---|---|---|
| TASK 15 communications and support | Agent3 | PR #46 draft, CI passed, not merged |
| TASK 16 UI and UX | Agent4 | PR #49 draft, one CI job failing |
| TASK 17 API, OpenAPI and event documentation | Agent2, Agent3 (contributions from all) | In progress |

Earlier TASK numbers have no register entry; they are recorded only where their documents mention them.

## 4. Integration and deployment queue

| Order | PR | Owner | Condition |
|---|---|---|---|
| 1 | #56 | Agent1 | Independent review, live acceptance, release gates |
| 2 | #57 | Agent1 | Revalidated on the new main |
| 3 | #44 | Agent2 | One integration commit after the last earlier merge; owner merge authorization |
| 4 | #46 | Agent3 | Main merged, independent review, UX review |
| separate | #45 | Agent1 | Not a merge prerequisite of #44; needed for operational integration and Tiered activation |
| separate | #58 | Agent1 | After #56 and #57; owner merge authorization |
| separate | #49 | Agent4 | CI fix |
| separate | #43 | Agent3 | Stays open until its unique content is preserved |

Deployment needs its own authorization (`agent.md` §11.7). `main` requires a pull request, an up-to-date branch and the required checks, also for administrators.

## 5. Open requests

| Request | Owner | Status |
|---|---|---|
| REQ-20261225-01 acknowledgement and release priorities | Agent1 | IN_PROGRESS |
| REQ-20261225-02 acknowledgement and PR #45 dependency | Agent2 | CLOSED |
| REQ-20261225-03 acknowledgement, SLA, names, providers | Agent3 | IN_PROGRESS |
| REQ-20261225-04 acknowledgement and live acceptance | Agent4 | CLOSED |
| REQ-20261225-05 event consumer setting (decided as TD-004; server facts pending) | Agent1 | IN_PROGRESS |
| REQ-20261225-06 repeat-safety of non-financial event handlers | Agent2 | CLOSED |
| REQ-20261225-07 event ordering and repeat tests on main | Agent2 | OPEN |
| REQ-20261225-08 preserve the acceptance matrix of PR #43 | Agent1 | OPEN |
| REQ-20261225-09 controlled merge and release of PR #58 | Agent1 | ESCALATED |
| REQ-20261225-10 independent review of PR #59 and #60 | Agent1 | OPEN |
| REQ-20261225-11 one stable aggregate check for image scans | Agent1 | OPEN |
| REQ-20261225-12 TASK 15 reconciliation with approved decisions | Agent3 | CLOSED |
| REQ-20261225-13 provider action checklist | Agent3 | ANSWERED |
| REQ-20261225-14 live acceptance of PR #58 | Agent4 | OPEN |
| REQ-20261225-15 declaration release for TD-004 | Agent1 | OPEN |

## 6. Owner decisions

| # | Decision | Recommendation |
|---|---|---|
| O-1 | Alert subjects and texts, recipient groups and routes, ticket closure and organization access, 24/7 for critical tickets (`proposals/T15-communications.md` §3C) | Approve the proposed texts, groups and routes |
| O-2 | SMS provider priority and failover | No automatic failover |
| O-3 | Provider account actions for Finnotech and Magfa | List delivered to the owner directly |
| O-4 | Create the notification command client, keys and grants (TD-002) | Approve when the Admin path is ready |
| O-5 | Repository visibility | Private, together with a plan that keeps branch protection |

## 7. Risks and blockers

| Risk | Handling |
|---|---|
| Several open PRs change `ci.yml`, the Decision Log and runbooks | Merge one at a time, revalidate each |
| Decision ids allocated on parallel branches | MasterAgent reserves ids |
| Image scan checks named by digest cannot be required on `main` | Add one stable aggregate check (Agent1) |
| Shared main checkout used by several sessions | One writer; private-index commits |

## 8. Evidence index

| Claim | Where to verify |
|---|---|
| Released revision | `deploy-vps` workflow runs |
| CI and dependency security | GitHub checks of the exact SHA |
| Branch protection | Repository settings for `main` |
| Task evidence | The pull request of the task |
