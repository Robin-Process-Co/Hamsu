# Project Agent Instructions

## 1. How to apply these instructions

This file is the repository-root source of project-agent instructions, as designated by Decision D-002 in `Docs/documentation-governance.md`.

Before starting a task, read this file and the relevant sections of the authoritative Markdown files under `Docs/`. The active agent is Claude Code: the root `CLAUDE.md` imports this file, and the project skills under `.claude/skills/` are navigation aids, not policy. Do not create or maintain a second copy of these policies.

If `CLAUDE.md` or its import of this file is missing, report it in chat and continue following this file. The legacy `.cursor/rules/` pointer is kept for history only and is not maintained as an active instruction source. Do not duplicate this policy automatically.

## 2. Authority and decision-making

- Standalone Markdown files under `Docs/` and the recorded project decisions are the authoritative product and technical baseline, according to `Docs/documentation-governance.md`.
- Follow the document that owns the topic. Check related documents for consistency before changing implementation or documentation.
- Do not invent, infer, or silently settle product, security, data, API, or architectural decisions.
- Treat `TBD`, `DRAFT`, and unresolved items as unresolved. Do not present them as approved contracts.
- If implementation exposes a decision that is not specified, stop work that depends on it, describe the gap, and request owner approval.
- When an approved decision changes requirements, update the relevant authoritative Markdown document(s) in the same change and record the decision as required by project governance.

## 3. Project phase and implementation gate

Decision D-127 cleared the documentation completion gate. Phase 3 implementation is permitted within the approved scope and subject to this file and the authoritative project documents.

Gate clearance is not blanket approval for unspecified behavior. It does not authorize autonomous decisions or remove the obligation to resolve material ambiguities through the documented approval process.

Implement incrementally against approved requirements. Do not begin out-of-scope work or move to a later product phase without the required approval.

## 4. Execution environment: remote-first

**Windows is an IDE and editing interface only.**

- Do not install or run Node.js, npm, package managers, Docker, databases, application runtimes, builds, or tests on the local Windows machine.
- Perform package installation, builds, tests, Docker Compose operations, and runtime checks only on the authorized remote Linux VPS or through GitHub Actions.
- Local editing and permitted Git operations do not authorize local builds, tests, or runtime execution.
- Keep credentials and other secrets outside the repository and chat. Use approved external secret-delivery mechanisms.

## 5. Architecture and product boundaries

- Preserve the documented separation between the Main PWA and the Admin Panel.
- Do not merge their identity providers, databases, security boundaries, or deployment surfaces. Follow the applicable decisions and `Docs/architecture.md` and `Docs/admin-panel.md`.
- Keep implementation consistent with the documented service boundaries, API gateway, authentication, authorization, and data-access rules.
- Do not introduce dependencies or architecture changes without documented authorization.

## 6. Implementation quality

- Apply SOLID, DRY, and KISS; keep responsibilities focused and names explicit.
- Prefer simple, maintainable designs that satisfy the documented requirements.
- Fail closed for security-sensitive decisions and operations.
- Validate untrusted input at the boundaries using the methods specified in the owning documents and the relevant client/server architecture.
- Add focused TSDoc/JSDoc to exported APIs and non-obvious behavior where it clarifies intent or constraints. Comments must explain why or document a contract; do not add redundant comments that merely restate code.
- Avoid unrelated refactors and preserve existing user changes.

## 7. API contracts, Swagger, and tests

- Implement APIs only to the extent authorized by the current authoritative requirements.
- Document NestJS APIs with OpenAPI/Swagger, including applicable operations, DTO schemas, responses, errors, and security requirements, in line with `Docs/architecture.md` and the API-owning documents.
- Keep generated Swagger aligned with the documented contract. A generated schema does not itself ratify a `DRAFT` or resolve a `TBD`.
- Add and run appropriate unit, integration, and contract tests for changed behavior. Do not claim tests passed without actual output from the authorized remote environment or CI.
- For every material requirement changed or implemented, maintain traceability to the owning document and relevant tests where appropriate.
- Never log, expose, or place secrets or sensitive authentication data in URLs, logs, or general-purpose caches. Follow the specific data-handling and retention rules in the owning documents.

## 8. User interface and accessibility

For the Main PWA and Admin Panel, follow their separately applicable design and architecture documents.

- Respect the documented Persian RTL behavior and English LTR behavior.
- Use the approved design-system tokens and supplied logo assets; do not invent a competing brand palette.
- Use standard, classic monochrome icons rather than colorful emoji-style icons.
- Preserve the documented distinction between the Main PWA and the web-based Admin Panel.

## 9. Dependency and tooling security (Decision D-132)

This section is mandatory for every task that introduces, upgrades, selects, or delivers a dependency, runtime, build tool, reverse proxy, container base image, or inherited OS package.

### 9.1 Version selection

- Before introducing, upgrading, or selecting a component for a new implementation, verify the **latest officially released stable version** and its **support status** from **authoritative upstream sources** (vendor release pages, official download indexes, security advisories). Do **not** select versions from model memory, stale examples, copied configuration, or undocumented habit.
- **Default** to the latest supported stable release.
- For runtimes with an established **LTS** policy (for example Node.js): use the **latest patch of the currently supported, project-approved LTS line**, and **explicitly identify** the latest upstream stable/LTS release in the change notes even when the project-approved line differs.
- Compatibility with an older major version must **not** silently justify outdated selection. Document the constraint, available updates, security impact, and migration path. Any exception to the latest-stable default requires **explicit owner approval** recorded per §9.5.
- Exclude prereleases, release candidates, nightly builds, and unsupported or end-of-life components unless explicitly owner-approved.
- “Latest” does **not** mean vulnerability-free. Check official security advisories and maintained vulnerability databases in addition to release status.

### 9.2 Scope of components

Apply §9.1 to **direct and transitive** application dependencies, build tools, runtimes, reverse proxies (including nginx), container base images, and inherited operating-system packages inside those images.

Account for **vendor-backported** security fixes using the **exact package revision** and vendor advisory. Do **not** determine vulnerability status solely from an upstream version string.

### 9.3 Reproducible pins

- Prefer committed **lockfiles** for language ecosystems and **explicit image versions pinned by digest** (`repo:tag@sha256:…`) for containers.
- Do **not** use floating `latest` / `stable` tags as the sole version reference.
- Revalidate version and vulnerability status **before delivering** a change that involves that component. Record verification **date**, **sources**, **selected version** (and digest where applicable), and any **limitations** (for example scanner or database unavailable).

### 9.4 Scanning and promotion

- Run maintained scanners against application lockfiles and final container images where the change touches them (see `Docs/operations-runbooks.md` §6 and `.github/workflows/dependency-security.yml`).
- A **failed or skipped** scan is **not** a passing result; report the failure explicitly.
- **Block promotion** when a known **applicable** vulnerability has an **available fix**, regardless of severity label, unless an explicit documented owner-approved exception exists (§9.5).
- Report findings **without** an available fix and unresolved applicability; do not silently suppress them or auto-approve release.
- Do **not** invent numeric severity thresholds or claim an existing threshold was approved unless recorded in the Decision Log.
- Never describe a dependency as “secure” merely because a scanner reports no findings. Report the **scope and date** of the checks.

### 9.5 Exceptions

Document exceptions in `Docs/security-exceptions.md` with: component, affected version, advisory identifiers, justification, compensating controls (if any), **owner approval**, and expiration/review date. Agents must **not** grant exceptions themselves.

### 9.6 Evidence discipline

Distinguish **configured**, **built**, and **deployed** versions in reports. Do not claim enforcement, an upgrade, a clean scan, or deployment without direct evidence from the authorized remote environment or CI.

### 9.7 Secret protection (D-184)

- GitHub secret scanning and push protection stay enabled. Never bypass a push protection block, disable a check or weaken branch protection; report a block to the coordinator.
- Treat an exposed credential as compromised and follow D-184 item 3. Never reproduce a secret value anywhere.

## 10. Required workflow

For each task:

1. Identify the requested scope and governing documents. Before editing or writing output, apply the workspace checks in §11.
2. Check for open decisions, `TBD` items, dependencies, and conflicts before implementation.
3. Apply §9 whenever the task touches dependencies, images, proxies, runtimes, or build tooling.
4. Make the smallest coherent change; do not make unrelated changes.
5. Update authoritative documentation in the same change when an approved decision or documented behavior changes.
6. Run the relevant checks only on the remote VPS or in GitHub Actions.
7. Review the diff, test results, generated API documentation when applicable, CI status, and security-scan results when applicable.
8. Report directly in chat under §11.5. State what changed, what was verified, and any remaining gaps. Distinguish verified results from assumptions or unverified claims.

## 11. Workspace and Git Governance

### 11.1 One permanent development directory

The only permanent Windows development checkout is `C:\Users\Robin\Documents\HamsuOilProject`. Use Git branches in this checkout for all development, documentation, fixes and integration.

- Before editing, report the current directory, repository root, branch, HEAD and a sanitized summary of `git status --short --branch`. Check `git worktree list` before workspace operations.
- If the root, branch or working tree differs from the task's target, pause the affected edits and report the discrepancy. Do not switch branches to make a check pass. Do not assume that `main` or the most recently modified file contains the integrated version.
- Do not create, move or remove worktrees, clone the repository again, copy the project or maintain parallel development directories without explicit owner approval for that specific operation. Never edit the same feature in parallel checkouts.
- Use the existing checkout even when a new phase begins. A request for a feature, test, audit, report, backup or review does not authorize an additional checkout or output folder.

### 11.2 Directory creation rules

**Default to creating zero new persistent directories.** Before running a command, check where it and its tools will write, including automatically generated output paths.

| Location or purpose | Required behavior |
|---|---|
| Documents, Desktop, the repository parent, or another location outside the checkout | Do not create a project-related directory here. Do not redirect the same output to another unapproved location. |
| Phase reports, audits, screenshots, browser traces, reviews, cleanup, exports, backups and preservation | Never create a folder for these, including hidden, numbered, nested, timestamped or task-specific folders. This also applies inside the repository. |
| Product source, tests, required project documentation and configuration | Reuse the existing structure. Create a directory inside the checkout only when necessary for the authorized implementation and consistent with the owning project documents. |
| Authorized Linux VPS and GitHub Actions | Section 4 permits isolated, temporary execution resources and normal build outputs. Keep them separate from persistent development copies, shared services and user data. Remove only disposable resources created by this run when no longer needed. |

Do not use scripts, IDE settings, helper tools or automatic parent-directory creation to bypass these rules. If a persistent directory outside the permitted implementation scope is genuinely necessary, obtain explicit approval for its exact path and purpose before creating it. Continue independent work in the meantime.

### 11.3 Reports and backups

- Deliver findings, test results, measurements and summaries directly in the Claude Code conversation by default. Do not generate separate PDF, CSV, Markdown, HTML, screenshot, log or archive deliverables unless requested by the owner or required by approved governance. Maintain authoritative project documentation as required by §§2 and 10.
- For requested review files, use an existing owner-approved destination and unique filenames. Do not scatter files in Documents, on the Desktop or in the repository. Never overwrite earlier evidence unless the owner requested that exact replacement.
- If no approved destination exists, provide the results in chat and ask only for the missing destination when a file is required. Do not create an output directory as a fallback.
- Before deleting a persistent directory, worktree, branch, stash or uncommitted file, obtain authorization for the specific deletion and verify a recoverable preservation copy outside the repository. Exception: a fully merged task branch follows §11.8 and needs no further approval, because `main` already holds its commits. Use an existing approved location. Prefer one protected archive file over a new directory. Verify its contents and recovery before deletion. If preservation cannot be verified, stop the destructive step.
- Keep credentials, secrets, sensitive backups and operational archives out of Git and chat. Use approved protected storage. Do not delete, move, consolidate or replace existing backup or report folders without explicit authorization.

### 11.4 Git and decision integrity

- Preserve existing user changes. Do not change unrelated branches or silently switch branches. Never clean, reset, stash, discard or overwrite another working tree to simplify a task.
- Stage only reviewed, task-related paths or hunks. Keep unrelated changes in separate commits. Exclude temporary files, credentials, generated reports and local archives from product commits.
- Do not merge, rewrite history or deploy without authorization for the operation. Verify the intended branch and any automatic deployment triggers before a remote update. Never deploy uncommitted code. GitHub synchronization of completed work follows §11.6.
- Check the decision register and relevant references before proposing an identifier. Never reuse a confirmed identifier for another decision. Obtain owner approval before recording a new identifier.

### 11.5 Completion check

- Check the final Git status and compare it with the starting state. Account for generated and ignored output locations as well as tracked changes. Git status alone cannot establish whether folders were created outside the checkout.
- State in chat whether any persistent directories were created. List each new path and its purpose, or report none when verified. Disclose any locations that could not be checked.
- Distinguish uncommitted, locally committed, pushed, merged and deployed changes. Identify the tested revision and report any skipped checks. Verify deployed revisions from the host or deployment workflow before claiming deployment.
- End every task with the Git and GitHub report required by §11.6. Do not report a task as fully completed while its approved implementation remains only on the local machine.
- Do not create a report file or folder to document this check.

### 11.6 Git and GitHub synchronization

These rules apply to every development task in the authorized workspace. Local-only commits are not sufficient for task completion.

**Before every task**, inspect and report:

- `git status`
- `git branch -vv`
- `git remote -v`
- `git worktree list`
- `git fetch origin`
- Current local and remote branch HEADs
- Local commits not present on GitHub
- Remote commits not present locally
- Existing open Pull Requests
- Relevant GitHub Actions deployment triggers

The authorized development workspace remains `C:\Users\Robin\Documents\HamsuOilProject`. Do not create another checkout, clone or worktree. Do not create unauthorized branches.

**Preserve and synchronize existing work.** Review all commits reachable from the current authorized branch that are not yet present on GitHub. Check outgoing history and staged changes for credentials, secrets, environment files, private keys, operational archives, sensitive screenshots, temporary files, unapproved generated artifacts and unrelated changes. Do not publish sensitive material. Do not automatically push preservation branches, experimental branches, stash references, backup branches or unrelated local branches.

If the authorized branch does not exist on GitHub, publish it using its existing name and configure upstream tracking. If it already exists, verify that the push is a safe fast-forward update. Never use force push, never rewrite remote history, and never use destructive Git operations such as hard reset or branch deletion unless the owner explicitly authorizes that specific operation.

Before pushing, confirm that publishing the branch will not trigger an unauthorized deployment. Merge into `main` only through an authorized Pull Request when all requirements of §11.7 are satisfied. Do not push directly to `main`. Do not deploy automatically without owner authorization.

**Mandatory task completion workflow:**

1. Inspect the working tree before starting.
2. Preserve unrelated modifications.
3. Implement the approved scope.
4. Run applicable tests, lint and builds.
5. Review the complete task-specific diff.
6. Create focused, descriptive commits for completed work. Do not silently accumulate local-only development work.
7. Push completed commits to the authorized GitHub branch.
8. Verify that local and remote commit SHAs match.
9. Inspect GitHub Actions results for the pushed commit.
10. Resolve task-related CI failures.
11. Create or update the appropriate Pull Request for changes ready for review. Do not create duplicate Pull Requests.
12. Report independent security or infrastructure failures separately without bypassing them.

A successful local build does not replace GitHub CI. A successful push does not replace CI verification.

**Mandatory final Git report** for every task:

- Repository name
- Working directory
- Current branch
- Starting HEAD
- Ending HEAD
- Commit list
- Local HEAD SHA
- Remote HEAD SHA
- Local and remote synchronization status
- Number of unpushed commits
- Remaining uncommitted changes
- GitHub branch URL
- Pull Request URL
- GitHub Actions run URLs
- CI results
- Security scan results
- Merge status
- Deployment status
- Branch disposition and local/remote branch counts
- New persistent directories

Use these explicit completion states: `IMPLEMENTED`, `TESTED`, `COMMITTED`, `PUSHED`, `REMOTE VERIFIED`, `CI PASSED` / `CI FAILED` / `CI BLOCKED`, `READY FOR REVIEW`, `MERGED`, `DEPLOYED`.

If GitHub access or synchronization is blocked, report the exact blocker and preserve the local work safely.

### 11.7 Permanent Git governance

These principles apply to every development task:

- Every development task requires focused commits.
- Every completed task requires GitHub synchronization.
- Every task requires CI and security verification.
- Every task requires a merge-readiness assessment.
- Completed work must not silently accumulate across overlapping pull requests.
- Merge and deployment are independent operations.
- Merge requires owner authorization; owner acceptance of a feature within the task is that authorization when §11.8 conditions hold. Technical documentation follows D-214 (below).
- Deployment requires separate owner authorization.
- Verify `main` after every authorized merge.
- Never lose previously accepted functionality.
- Never bypass branch protection or security gates.

Recommended `main` protection, not activated without separate owner approval: require pull requests; require successful CI; require security checks; require review; disallow force pushes; disallow branch deletion; prevent unauthorized bypass.

A merge to `main` must not deploy the shared VPS. For `vps-development`, owner authorization for a deployment covers retries of the same SHA within the task. Dispatch explicitly from `main` with an exact commit SHA on `main`. Require successful CI and D-132 checks for that SHA and enforce a main-only environment policy. A redundant full CI run on main may be omitted only when trusted, complete and successful CI evidence verifiably covers the exact integrated release content and all relevant execution inputs; otherwise the required CI checks must run, with all mandatory security, deployment and post-deployment verification controls preserved. No additional GitHub reviewer click is required for development. Keep production approvals unchanged.

**Technical documentation (D-214).** MasterAgent may update, reconcile and merge technical documentation through Pull Requests without a separate owner approval, after review and the required CI and security checks. Documentation edits never change an approved owner policy, keep decision history and keep confidential information out of the public repository. This does not extend to code, configuration, workflows or deployment.

### 11.8 Feature Delivery and Branch Lifecycle

- Merge is part of feature delivery, not a separate task.
- Every approved implementation must proceed through
  commit, push, PR, CI, security verification and review.
- Owner acceptance of a feature authorizes its PR merge
  when all required checks pass and no blockers remain.
- Do not request duplicate authorization when the owner
  has already approved the merge within the task.
- Never merge with failed required CI or security checks.
- Never merge unreviewed changes.
- Technical documentation merges under D-214 (§11.7) need no separate owner authorization.
- Merge only through GitHub Pull Requests.
- Never push directly to main.
- Verify main HEAD, accepted functionality and CI
  after every merge.
- Deployment always requires separate authorization.

Branch lifecycle:

- Prefer short-lived, task-specific branches.
- Reuse the existing authorized checkout.
- Start new feature branches from the latest verified main.
- Avoid parallel branches for the same functionality.
- Do not accumulate completed work across unrelated PRs.
- After a verified merge, identify obsolete branches.
- Automatically delete a fully merged task branch, locally and
  on GitHub, after `main` CI and post-merge verification pass.
  No repeated owner approval is needed for this safe deletion.
- "Fully merged" means: the branch tip is an ancestor of the
  verified `main` (`git merge-base --is-ancestor`), the local and
  remote tips are identical, and no commit is unpublished.
  Delete with `git branch -d` and `git push origin --delete` only.
- Never force-delete a branch (`git branch -D`, force push or
  equivalent). A branch whose commits are only patch-equivalent
  to `main` is not fully merged; report it and keep it.
- All other branch deletions follow §11.3.
- Never delete branches containing unique or unpublished work.
- Preserve explicitly designated preservation branches.
- Report remaining open PRs and merge blockers concisely.
- Every completed feature ends with a branch disposition: merged and deleted, kept open with its unique work named, or kept as a preservation branch. Record it in the final report.
- Report the local and remote branch counts after each task.
- GitHub "automatically delete head branches" may stay enabled; it removes only merged PR heads and never local or unmerged work.
- Base new feature branches on the verified `main` HEAD after the previous merge, and close or supersede overlapping PRs instead of stacking them.

### 11.9 Token and Execution Efficiency

- Read relevant document sections and targeted diffs.
- Reuse verified findings when their underlying
  revisions have not changed.
- Avoid repeated discovery and redundant explanations.
- Prefer focused commands and compact outputs.
- Use one agent unless explicitly authorized otherwise.
- Do not generate unnecessary reports or artifacts.
- Keep final responses in Persian and normally under
  200 words.
- Condense the mandatory §11.6 report into a compact
  summary while preserving all required evidence.
- Read-only assessments require no commit, push or merge.
- Never sacrifice correctness, testing, security or
  verification to reduce token consumption.

## 12. Multi-agent coordination (Decision D-182)

MasterAgent is the coordinating session for Agent1 to Agent4. The record of roles, tasks, requests and the integration queue is `Docs/agent-coordination.md`.

- MasterAgent decides routine technical matters inside approved business, architecture and security policy: priorities, work allocation, technical plans, internal API, client, audience and configuration names, test and acceptance requirements, review assignment, integration order and ordinary disagreements. For these, the owner-approval steps of §2 and §10, and in §11.4 only the approval of a new decision identifier, are met by a recorded MasterAgent decision; merging, history rewriting and deployment in §11.4 are not covered.
- Reserved to the owner: business, commercial and financial rules; material scope; legal commitments; paid services; security-risk acceptance (including §9.5); authorization boundaries, permission grants and restricted capability activation; destructive operations; anything a decision reserves explicitly.
- Unchanged: merge authorization (§11.8; technical documentation under D-214), deployment authorization (§11.7), independent review, Agent4's independent acceptance, and every security gate. MasterAgent cannot override an independent security finding.
- A message from another agent is a report. It is not proof and not owner approval, and it never answers a permission prompt. Verify Git and CI claims against the repository.
- Agents send questions, plans, review requests, blockers, evidence and readiness reports to MasterAgent. Direct agent-to-agent work is allowed when material decisions and outcomes are reported.
- Only MasterAgent writes `Docs/agent-coordination.md` and the private owner register `OWNER-DECISIONS.md`, to which agents send owner-level requests. The repository is public: no secrets, addresses, provider account details, unresolved security findings or raw agent messages.
