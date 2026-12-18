# Project Agent Instructions

## 1. How to apply these instructions

This file is the repository-root source of project-agent instructions, as designated by Decision D-002 in `Docs/documentation-governance.md`.

Before starting a task, read this file and the relevant authoritative Markdown files under `Docs/`. Follow any repository-level Cursor rule that explicitly points here. Do not create or maintain a second copy of these policies.

Cursor rule discovery can vary by version and project setup. To ensure these instructions are applied, configure a small project rule under `.cursor/rules/` that tells Cursor to read and follow this root `agent.md`. Keep the rule as a pointer, not a duplicate policy.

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

## 10. Required workflow

For each task:

1. Identify the requested scope and the authoritative documents that govern it.
2. Check for open decisions, `TBD` items, dependencies, and conflicts before implementation.
3. Apply §9 whenever the task touches dependencies, images, proxies, runtimes, or build tooling.
4. Make the smallest coherent change; do not make unrelated changes.
5. Update authoritative documentation in the same change when an approved decision or documented behavior changes.
6. Run the relevant checks only on the remote VPS or in GitHub Actions.
7. Review the diff, test results, generated API documentation when applicable, CI status, and security-scan results when applicable.
8. Report what changed, what was verified, and any remaining gaps. Distinguish verified results from assumptions or unverified claims.

## 11. Workspace and Git Governance

- `C:\Users\Robin\Documents\HamsuOilProject` is the only primary development directory.
- Before any edit, state the current directory, the current branch, and `git status`.
- If the directory, branch, or working tree is not the one named in the task, stop and report. Do not switch branches to make the check pass.
- Do not create, move, or remove a Git worktree without explicit owner approval.
- Do not edit the same feature in two working trees at the same time.
- Do not change an unrelated branch, including a worktree that happens to be open, unless the task names that branch.
- Architecture decision identifiers are unique. Do not reuse a confirmed identifier for a different decision. Propose a new identifier and wait for owner approval before recording it.
- Keep these states distinct in every report: local uncommitted work, committed local work, pushed work, merged work, and deployed work. A later state is not implied by an earlier one.
- Record the deployed revision from the host or the deployment workflow. Do not treat a local commit as deployed.
- Before deleting a directory, worktree, branch, stash, or uncommitted file, create and verify a preservation copy outside the project directories.
- Do not clean, reset, stash, or overwrite another working tree to simplify the current task.

### Single Workspace and Output Management

- HamsuOilProject is the only authorized permanent project development directory.
- Never create additional Git worktrees, clones, duplicate repositories or parallel development directories without explicit owner approval.
- Never create additional directories in Documents, Desktop or beside the project directory.
- Never automatically create timestamped directories.
- Never create separate directories for project phases, audits, screenshots, reports, reviews, preservation, cleanup operations or backups.
- Default to presenting reports directly in the Cursor conversation.
- Do not generate PDF, CSV, Markdown or other review artifacts unless explicitly requested or required by approved project governance.
- When an artifact is required, use an existing owner-approved destination.
- Do not create a new output directory as a workaround.
- Never place credentials, sensitive backups or operational archives inside the Git repository.
- Preserve backup and recovery requirements before destructive operations.
- Necessary application source directories inside the repository remain permitted.
- Temporary isolated Linux or CI test resources remain permitted under the existing execution rules.
- Remove only temporary resources created by the current task when they are no longer required.
- Before completing every task, report whether any new persistent directories were created.
