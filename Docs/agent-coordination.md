# Agent Coordination

Coordination record under Decision D-182. Only MasterAgent writes it. It is a dated snapshot: read live PR and CI state from GitHub. Policies stay in `agent.md`, decisions in `documentation-governance.md`, domain rules in their own documents.

## 1. Agents

| Agent | Area | Working location | Current assignment |
|---|---|---|---|
| MasterAgent | Coordination and delegated technical decisions | main checkout (no branch switching) | Coordination |
| Agent1 | Architecture, infrastructure, security, identity, database, CI/CD, controlled deployment | main checkout, commits through a private index | Releases; D-189 to D-193; PR #71, #72, #77; branch cleanup |
| Agent2 | Marketplace, competitions, contracts, finance | `-market` worktree | PR #44, #78 |
| Agent3 | Communications, notifications, SMS, support, SLA | `-communications` worktree | PR #46, #68, #69; close-out of #43 |
| Agent4 | Frontend, design system, UX, accessibility, independent QA and acceptance | main checkout | PR #74, #76; documentation reviews; acceptance of releases |

## 2. Protocol

- Channel: direct session messages between the local sessions.
- Request id: `REQ-YYYYMMDD-NN`, never reused. Technical decision id: `TD-NNN`.
- Report fields: agent, request, task, status, branch@SHA, evidence, dependencies and blockers, decision needed, next action.
- Status: `OPEN` -> `IN_PROGRESS` -> `ANSWERED` -> `CLOSED`; `ESCALATED` when the owner or an external party is needed. Sending a message closes nothing.
- Evidence labels: REAL, SIMULATED, MOCK, BLOCKED, NOT TESTED.
- Concurrency: one writer per file or checkout. No branch switching in another agent's checkout, no `git add -A`, no new clones or worktrees.
- The `-market` and `-communications` worktrees existed before this record; no further one is created.
- Limit: coordination advances only while sessions are running and receive messages. Permission prompts and owner approvals are given by the owner in the session that needs them.

## 3. Delivery governance (owner directive, 2026-12-25)

Progress is measured by what is integrated, tested, deployed and usable, not by commits or pull requests. MasterAgent keeps one branch register, one merge queue and one release queue, checked in every coordination cycle; nothing is monitored while no session runs. Every branch has a responsible agent, a purpose and a next action. Before a new branch, check whether an existing one covers the task. Finished work is integrated before new work starts. Merge gates and deletion rules are those of `agent.md` §11; unmerged work is never deleted to lower the count. Merging is not deployment; deployment needs its own authorization and independent acceptance, and activates no business function.

## 4. Branches (snapshot 2026-12-25 after release C)

18 branches on GitHub with `main`, 40 local. Merged task branches are removed under `agent.md` §11.8; anything unmerged is kept until the owner authorizes its removal (Agent1: state for each branch without an open pull request whether its content is on `main`).

## 5. Open pull requests

| PR | Owner | Next action |
|---|---|---|
| #71 | Agent1 | bring up to date, review, merge (documentation) |
| #60 | MasterAgent | independent review, merge (documentation) |
| #59 | Agent1 | merge |
| #74, #76 | Agent4 | reviewed (#74), green (#76); owner word in the executing session |
| #77 (Agent1), #78 (Agent2) | Agent1, Agent2 | checks and independent review |
| #72 | Agent1 | review, owner word; recovery drill |
| #44 | Agent2 | bring up to date; approved by D-213, financial switches off |
| #46, then #68, then #69 | Agent3 | review; sending stays off |
| #43 | Agent3 | move unique content, then close |

## 6. Releases

| Release | Content | State |
|---|---|---|
| A | #58, #64, #49, #70 | DEPLOYED (`6252e51`); signed-out part accepted |
| B | #66, #67, #63, #73, #62 | DEPLOYED (`c35c5b2`); signed-out part accepted |
| C | #45, #75 | DEPLOYED (`020158d`, deploy run 51831650793); signed-out part accepted |
| next | #74, #76, #72; then #44; then #46 stack | not started |

Documentation: #65 is merged.

Signed-in behaviour is NOT TESTED in every release. No transaction, payment, sending or other restricted capability is switched on.

## 7. Capability readiness

| Capability | Status | Next step |
|---|---|---|
| Registration and sign-in | DEPLOYED, signed-in NOT TESTED | owner-assisted acceptance (D-188) |
| Identity verification | DEPLOYED BUT DISABLED | Iranian infrastructure; foreign parties (D-209, D-210) not built |
| Admin permissions and roles | grants DEPLOYED; roles IN DEVELOPMENT | D-189 to D-193 |
| Marketplace pages (read-only) | DEPLOYED | signed-in acceptance |
| Opportunities, competitions, offers, allocation | DEPLOYED BUT DISABLED | configuration publication, approval rights |
| Contracts, invoices, finance | NOT IMPLEMENTED for users | ledger in #44 |
| Communications, support | not merged | #46 stack; sending off |
| Backup and restore | UNDER REVIEW (#72) | design in #71 |

## 8. Requests, decisions and evidence

Request status is kept in the sessions. Open owner decisions are only in `OWNER-DECISIONS.md` (private, never committed). Released revision: `deploy-vps` runs. CI: checks of the exact SHA.

## 9. Approved policies awaiting implementation or verification (2026-12-26)

Decisions stay in the Decision Log. This table tracks work only; "not verified" is not "not implemented". The owner's activation rules are unchanged.

| Decisions | Implementation | Acceptance criteria | Verification | Status |
|---|---|---|---|---|
| D-220 to D-223, D-229, D-230, D-237 to D-243 (identity states, restrictions, freeze, signing, quota) | REQ-20261225-236 (Agent2; identity records: Agent1) | Expiry never writes a revocation or penalty; signing and new activity blocked; exact remaining time kept; a frozen competition is never extended and is cancelled without winners after its end; quota restored once; neutral notices; audit | REQ-20261225-237 (Agent4) | not implemented or not verified |
| D-236 (operating hours, calendar, remainder schedule, Maintenance) | REQ-20261225-238 (Agent2; releases and server: Agent1) | Whole competition inside one Tehran day window; refused at creation and on the server; approved exceptions preserved; Maintenance blocked while it conflicts; no deadline changed | REQ-20261225-239 (Agent4) | not implemented or not verified |
| D-246 (existing opportunities) | REQ-20261225-246 (Agent2: assessment report and implementation) | Drafts and pending refused until corrected; approved unpublished revalidated and re-approved; published and active listed, unchanged; history untouched; test data changed only with explicit authorization; no production activation while an active incompatibility remains | REQ-20261225-247 (Agent4) | report scripts and refusals on main (#91); reports not run; not deployed |
| D-247 to D-250 (signing under organizer restriction; organizer deadline) | REQ-20261225-236 (Agent2; competition service and contract service; a clock per party; decline refused after confirmation (D-247); before confirmation declining is allowed (D-270)) | Both deadlines start together with the same duration; winner deadline pauses with exact remaining time and resumes after clearance; no reset, release or reserve on expiry under review; release only on approved request without penalty; signed contracts unchanged; notices and audit | REQ-20261225-237 (Agent4) | not implemented |
| D-251 to D-256 (fee deadline, late clearance, quota day, deadline closure, resumption, preserved offers) | REQ-20261225-236 (Agent2) | Fee deadline pauses or does not start, exact remaining time; no reset after clearance; quota only on the same Tehran day, once; closed deadlines never revive; resumption by the approval permission with existing counts, no change to offers, ranking or end; preserved offers ranked after resumption only | REQ-20261225-237 (Agent4) | not implemented |
| D-258 to D-260, D-265, D-269, D-270 (release approval, reserve after release, deadline expiry, pauses) | REQ-20261225-236 (Agent2) | Approve or reject with reason under the existing permission, never cancels a signed contract; expiry goes to review, no reserve meanwhile, new contracts only; confirmation deadline pauses with exact remaining time and closes without penalty on cancellation; next reserve invited once after an approved release and never while the organizer is restricted; fault assessed per party in one review; response deadlines of winners and invited reserves pause; voluntary confirm or decline allowed; confirming restarts no paused deadline | REQ-20261225-237 (Agent4) | not implemented |
| D-261 (planned Maintenance) | REQ-20261225-238 (Agent2; releases and server: Agent1) | Only outside operating windows; exceptions and remainder schedules in conflict detection; not activated on conflict; no competition moved | REQ-20261225-239 (Agent4) | not implemented |
| D-262 to D-264 (default hours, minimum duration, infeasible remainder) | REQ-20261225-238 (Agent2; releases and server: Agent1) | Defaults Sat to Thu 08:00-20:00, Friday closed, editable without deployment; end at closing time allowed; below configured minimum refused in form and server, also with an exception; infeasible remainder not published, not moved, extension consumed, organizer told, audited | REQ-20261225-239 (Agent4) | not implemented |
| D-266 (calendar change rules) | REQ-20261225-238 (Agent2) | Calendar changes revalidate drafts, pending and approved-unpublished; published, active and approved remainder schedules unchanged; conflicts shown before saving; history and audit | REQ-20261225-239 (Agent4) | not implemented |
| D-267 (simple calendar) | REQ-20261225-238 (Agent2) | One setting per date, open with hours or closed; exceptions preserved; no extra approval | REQ-20261225-239 (Agent4) | not implemented |
| D-268 (eligibility during fee pause) | REQ-20261225-236 (Agent2) | Only the paused winner fee stops barring; other debts and restrictions stay; reinstated on resume | REQ-20261225-237 (Agent4) | not implemented |
| D-273 (organizer eligibility during fee pause) | REQ-20261225-236 (Agent2) | Creating and publishing allowed while only the paused winner fee bars; other approval and eligibility rules still apply; bar restored on resume | REQ-20261225-237 (Agent4) | not implemented |
| D-274 (scope of operating hours) | REQ-20261225-238 (Agent2) | At a closed hour and date, registration, sign-in, submission, confirmation and signing work in form and server; only a competition schedule is refused; no deadline paused or moved by hours or calendar | REQ-20261225-239 (Agent4) | not implemented |
| D-245 (whole-offer allocation) | REQ-20261225-246 (Agent2) | Every winner and reserve gets exactly the offered quantity; an offer that does not fit is skipped; no partial-acceptance inputs in forms or API; API contract updated; historical rows and contracts unchanged | REQ-20261225-247 (Agent4) | implemented on main (#91, 9a0baec), rule switched off, not deployed; reports not run |
| D-235, D-244 (quantity step and thresholds) | REQ-20261225-230 (Agent2) | Totals, minimums, minimum total allocation, offers and allocations on step; refused without rounding with a clear error in frontend and backend; existing incompatible opportunities reported, never edited | REQ-20261225-231 (Agent4) | implemented on main (#91, 9a0baec, with D-257), not deployed; report not run; rendered form not tested |
| D-203, D-215, D-218, D-224 to D-227, D-231, D-232, D-234 (publication, remainder, Maintenance on schedules) | REQ-20261225-242 (Agent2) | Each item of the decision has a server test and a signed-in check | REQ-20261225-243 (Agent4) | not implemented or not verified |
| D-204 to D-208 (Maintenance Mode, invoice control, monitoring, preservation, queues) | REQ-20261225-244 (Agent1) | Each item of the decision has evidence from CI or the server; nothing activated | REQ-20261225-245 (Agent4, Admin screens) | not implemented or not verified |
| D-189 to D-193, D-197 to D-202 (administration, approvals, undertakings) | Agent1 and Agent2; status to be confirmed against releases | Grants only as approved; signed-in acceptance | Agent4 | partly released, to be confirmed |
| D-209, D-210 (foreign users) | Agent1 | Manual verification of the foreign party; SMS OTP not bypassed | Agent4 | not implemented or not verified |
| D-276 (Super Admin identity) | REQ-20261228-01 (Agent1) | A secure procedure with no identity data in chat, GitHub or logs; only completion reported; D-056 and D-165 hold | Agent4 | not implemented |
| D-277 (undertakings) | REQ-20261228-02 (Agent2: texts and acceptance; Agent1: identity-service side; Agent4: screens) | fa and en drafts; immutable versions; approval, publication, acceptance history; dedicated code; texts marked as awaiting legal review | Agent4 (independent of its own screens: Agent1) | not implemented or not verified |
| D-278 (retention) | REQ-20261228-03 (Agent1) | Policy per category and legal holds; no deletion path can run; audit | Agent4 | not implemented |
| D-279 (foreign parties) | REQ-20261228-04 (Agent1; Agent4: screens) | Foreign individual and company registration and manual verification; screening recorded; commercial participation refused on the server | Agent4 | not implemented or not verified |
| D-280 (maintenance) | REQ-20261228-05 (Agent1; Agent2: schedules; Agent3: notices) | Overrun revision, emergency activation, conflict refusal at approval and publication; no unnecessary restriction on development deploys | Agent4 | not implemented |
| D-281 (released allocation fee) | REQ-20261228-06 (Agent2) | Cause recorded before any invoice; platform, organizer and other verified outside causes charge the participant nothing; uncertain cases reviewed; no duplicate or retroactive change; issuance stays off | Agent4 | not implemented |
