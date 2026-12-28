# Agent Coordination

Coordination record under Decision D-182. Only MasterAgent writes it. It is a dated snapshot: read live PR and CI state from GitHub. Policies stay in `agent.md`, decisions in `documentation-governance.md`, domain rules in their own documents.

## 1. Agents

| Agent | Area | Working location | Current assignment |
|---|---|---|---|
| MasterAgent | Coordination and delegated technical decisions | main checkout (no branch switching) | Coordination |
| Agent1 | Architecture, infrastructure, security, identity, database, CI/CD, controlled deployment | main checkout, commits through a private index | Party recipients, operator accounts, then 5.2; releases |
| Agent2 | Marketplace, competitions, contracts, finance | `-market` worktree | Receipts, finance export, then 5.2 |
| Agent3 | Communications, notifications, SMS, support, SLA | `-communications` worktree | Notification centre, communication pages, then 5.2 |
| Agent4 | Frontend, design system, UX, accessibility, independent QA and acceptance | main checkout | Admin redesign, delta reviews, acceptance |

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

## 4. Branches

Snapshot 2026-12-28: 30 branches on GitHub with `main`, 38 local. Merged task branches are removed under `agent.md` §11.8; anything unmerged is kept until the owner authorizes its removal.

## 5. Completion plan (2026-12-28)

Built from four read-only gap audits (Agent1 to Agent4) of `main` `d91d302`: source reading, nothing executed. No finishing date is given: the items below have not been estimated beyond S, M and L by their owners. Every item still needs its own tests, review and, where an owner rule applies, the owner's approval.

### 5.1 Order

| Stage | Content | Done when |
|---|---|---|
| 1 | Integrate the reviewed pull requests, one at a time | each on `main` with green CI |
| 2 | Signed-in acceptance on Test/Stage with invented data (5.3) | steps 1 to 7 passed by Agent4 |
| 3 | Build what is missing (5.2) | each item on `main`, switched off where an activation rule applies |
| 4 | The twelve demonstrations of `prd-mvp.md` §13 on Test/Stage | evidence for each |
| 5 | Commercial readiness: legal reviews, providers, restore drill, production environment | separate owner approval |

### 5.2 Missing work by owner

| Owner | In the order to be built |
|---|---|
| Agent1 | party recipients for notices (TD-034); operator accounts and approval (D-185, D-190, D-191, D-193, D-199); maintenance (D-204, D-280); retention and legal holds (D-278); identity status changes (D-221, D-222, D-239); audit store, search and export; identity side of undertakings (D-277); Super Admin identity (D-276); foreign parties (D-279); SMS access code; monitoring (D-206); scheduled backup and recovery set |
| Agent2 | bank-transfer receipt submission and review; finance export; recipients on marketplace events (TD-036); missing competition tests; commitment, signature, disclosure and contract tracking (waits for owner decisions and a signature provider); restriction pauses (D-247 to D-270); operating hours and calendar (D-236, D-262 to D-267); Maintenance on schedules |
| Agent3 | notification centre page; live Admin communication pages; support queue and service levels; marketplace and identity notices |
| Agent4 | Admin redesign; signed-in acceptance; screens for invoices, receipts, foreign review, weekly hours, released allocations (D-281), duplicate products, undertakings (D-277), audit and reports; texts for operating hours and delivery start; Main support page after the gateway route; independent reviews |

Not yet defined in the documents, so not buildable: the figures of the management and operational reports; among others the artifact structure, deadline triggers, sequencing, company signing, signature validity and correction or cancellation in `commitment-contract-tracking.md` §12.

### 5.3 Signed-in acceptance order on Test/Stage

Invented data only; the owner types every password and code.

1. Admin sign-in with second factor, repeated once.
2. Mail settings and one test message.
3. One synthetic individual registration: code, password, dashboard. Needs the owner's agreement, because the account stays.
4. Sign-out, code sign-in, wrong code, resend, password recovery, sessions.
5. Read-only Main pages in both languages, phone and desktop.
6. The account in the Admin directory and e-mail report; self-grant refusal.
7. Synthetic company and foreign person up to the limited dashboard.
8. Operator sign-in and permission enforcement, after the operator work.
9. Configuration publication, then opportunity to allocation, if the owner opens market commands there.
10. Real identity sessions, only under their own authorization.

## 6. Delegated technical decisions

| Id | Decision |
|---|---|
| TD-034 | identity-service resolves a trading party to the accounts that may receive its notices: `GET /internal/identity/party-recipients/{partyId}`, audience `hamsu-party-recipients-read`, only client `svc-notification-service`; an unknown party gives an empty list |
| TD-035 | the object storage and antivirus clients move to `packages/shared`; receipt review routes use `payment:confirm` and stay closed, and a review finding under it is not a payment confirmation; receipts follow the image limits until the owner rules otherwise |
| TD-036 | marketplace events name their recipients, additively; `competition.cancellation_recipients` names the holders of an effective offer of a cancelled opportunity, in pages of 500 |
| TD-037 | legal hold keys are `legal_hold:view` and `legal_hold:manage`, registered without grants; granting them needs the owner |
| TD-038 | the finance export writes its own `.xlsx`, without a new dependency; a manual opening in a spreadsheet program is part of acceptance |

## 7. Switches

No transaction, payment, sending or other restricted capability is switched on. Signed-in behaviour is NOT TESTED in every release. Implemented, merged, deployed and operational are different states.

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
