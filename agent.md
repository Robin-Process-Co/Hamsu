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

## 9. Required workflow

For each task:

1. Identify the requested scope and the authoritative documents that govern it.
2. Check for open decisions, `TBD` items, dependencies, and conflicts before implementation.
3. Make the smallest coherent change; do not make unrelated changes.
4. Update authoritative documentation in the same change when an approved decision or documented behavior changes.
5. Run the relevant checks only on the remote VPS or in GitHub Actions.
6. Review the diff, test results, generated API documentation when applicable, and CI status.
7. Report what changed, what was verified, and any remaining gaps. Distinguish verified results from assumptions or unverified claims.
