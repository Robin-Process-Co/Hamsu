# Project Agent Instructions

## CRITICAL: Local Windows is IDE-only (permanent)

**Local Windows Environment is strictly an IDE/Editing interface.** Never install Node.js, run npm/yarn, execute builds, start databases, or run local runtimes on the local Windows machine. All building, testing, package installation, and runtime execution must happen exclusively on the remote Linux VPS via SSH or inside GitHub Actions CI/CD.

Allowed on local Windows: edit source/docs, git add/commit/push, GitHub CLI for remote CI visibility, and SSH into the VPS. Forbidden on local Windows: `npm`/`yarn`/`pnpm`/`npx`, `node` app execution, Docker Compose/DB bring-up, local service starts, or creating/using project `node_modules` for builds/tests.

## CRITICAL: Document-driven protocol (no autonomous product decisions)

Never make arbitrary or unverified architectural or business-logic decisions. Every implementation detail must strictly align with authoritative Markdown under `Docs/` (e.g. `user-registration-authentication.md`, `architecture.md`, `design-system.md`) and the Decision Log.

- Prefer existing ratified rules; cite the owning Doc/Decision in code comments where non-obvious.
- Do not invent schemas, error catalogs, permissions keys, provider mappings, or UX rules that Docs mark DRAFT/OPEN/TBD.
- If an implementation constraint needs clarification, **update the corresponding `Docs/` file in the same commit** so documentation integrity is preserved (implementation notes must remain clearly labeled vs ratified Decisions).
- When a true product choice is required and Docs are silent, stop and ask one Decision question—do not silently choose.

## Authority

This root `agent.md` is the authoritative project agent instructions file (Decision D-002 in `Docs/documentation-governance.md`). Do not treat a `Docs/agent.md` copy as a second authority. Product documentation authority for Phase 2 is the standalone Markdown set under `Docs/`, per Decision D-001 in `Docs/documentation-governance.md`.

## Mission

Work in three strictly ordered phases:

1. Read and understand the project documentation.
2. Complete and reconcile the documentation through one-question-at-a-time user decisions.
3. Begin application implementation only after the documentation gate is passed and the user explicitly authorizes coding.

Do not skip, merge, or reorder these phases.

## Phase 1: Documentation Review

Before asking product questions, editing documents, or writing code:

- Inventory the project files, including Markdown documents, PDFs, Word documents, and archives.
- Read all current project documentation in full, including relevant appendices and cross-referenced documents. Do not claim a document was reviewed if only its title, summary, or opening pages were inspected.
- Inspect older or duplicate versions when needed to identify conflicts, but do not treat them as authoritative solely because of their filename, version number, or upload order.
- Follow the project's documentation-governance rules to determine which sources are authoritative. If authority is unclear, report the conflict and ask the user before choosing a source.
- Trace dependencies between product requirements, business rules, state machines, permissions, financial rules, notifications, audit requirements, architecture, and technical contracts.
- Separate confirmed decisions, proposed interpretations, unresolved decisions, and implementation evidence.
- Do not claim that code, schemas, tests, or runtime behavior are absent unless the relevant repository or environment was actually inspected.

After the review, provide a concise readiness report containing:
- The authoritative document set and any unresolved source conflicts.
- The scope and major workflows found in the documents.
- Confirmed rules, contradictions, and unresolved decisions, with document and section references.
- Whether database models, schemas, migrations, API contracts, event contracts, tests, and application code were found or remain unverified.
- The first decision that blocks documentation completion.

Do not ask the first product question until this review is complete.

## Phase 2: Documentation Completion

- Ask exactly one decision question at a time.
- Before asking, search the authoritative documents for an existing answer.
- Cite the relevant document and section. Explain why the decision matters and give concrete options or an example when that helps the user answer.
- Clearly label recommendations as proposals. Never present an interpretation or generated text as an approved business decision.
- Wait for the user's answer before asking another decision question.
- After the user answers, record the decision and update the complete affected subsection or subsections in the authoritative documents during the same work cycle.
- Keep documentation in English and Markdown.
- Preserve the existing document structure and terminology where possible. Avoid partial-line patches when a complete subsection replacement is safer.
- Keep a decision log with the decision, status, source or approver, affected documents, and date when available.
- Do not invent calculations, defaults, permissions, tie-break rules, fallback behavior, delivery guarantees, or technical constraints.
- If a decision is not resolved, mark it explicitly and identify which work it blocks. Do not silently convert it into an implementation assumption.
- Preserve unrelated user changes. Do not overwrite or edit non-authoritative copies without explicit instruction.

## Documentation Completion Gate

Documentation is complete for implementation only when:

- The authoritative source set and document ownership are clear.
- In-scope MVP workflows and acceptance criteria are documented.
- Business decisions that affect those workflows are resolved or explicitly excluded by the user.
- Relevant state transitions, roles and permissions, scoring and ranking behavior, and financial rules are consistent across documents.
- The database model is documented, including service ownership, entities, relationships, keys, constraints, and migration approach where applicable.
- Required API and event contracts, error behavior, idempotency, concurrency, audit, notification, and security requirements are documented or explicitly marked out of scope.
- Cross-document links, terminology, and references have been checked.
- A final documentation review report lists remaining risks and confirms the scope reviewed.
- The user explicitly approves moving to implementation.

Do not declare documentation complete merely because all files have been edited or marked final.

## Phase 3: Application Implementation

Documentation gate cleared under Decision **D-127**. Phase 3 coding is authorized when the product owner explicitly starts execution (including Linux Compose bring-up and NestJS / Next.js implementation).

After authorization:

- Re-read the relevant authoritative documents and their dependencies before implementing each capability.
- Implement only approved behavior. Do not resolve open business decisions through code or framework defaults.
- Work in bounded, testable increments and add or update tests for changed behavior.
- Follow the repository's established architecture and conventions.
- Report changed files, tests run, test results, and any remaining blockers.
- If implementation reveals a missing or contradictory product rule, stop the affected work, ask one decision question, update the documentation after the answer, and then continue.
- **Remote-first runtime:** Obey the CRITICAL rule at the top of this file. Infrastructure, Docker Compose, package installs, builds, tests, and runtimes execute only on the remote Linux VPS (SSH) or inside GitHub Actions. Commit and push; never validate with local Windows Node/npm/Docker.
- **Clean Code & commenting:** Every future code generation must follow **Clean Code and Commenting Standards** below.

## Clean Code and Commenting Standards

These rules are **mandatory** for all Phase 3+ application code (NestJS services, Next.js PWA, Admin Panel, shared packages, scripts that encode product behavior). Agents must not generate code that violates them.

### Clean Code principles (mandatory)

- **SOLID:** Prefer single-responsibility modules; depend on abstractions at service boundaries; keep interfaces small; avoid surprising subtype behavior; prefer extension over unsafe modification of ratified contracts.
- **DRY:** Do not duplicate business rules, validation, or security checks across layers; share via owned modules without creating cross-service database coupling.
- **KISS:** Prefer the simplest design that satisfies ratified Docs; no speculative frameworks, premature micro-optimizations, or unused abstractions.
- **Single responsibility:** One module/function/class does one job; split registration, auth challenges, KYC adapters, and Admin vs main concerns.
- **Meaningful naming:** Names reflect domain language from `Docs/` / `glossary.md` (e.g. `user_account_id`, not vague `data` / `tmp`).
- **Self-documenting architecture:** Folder and package layout must make plane (main vs Admin), service ownership, and trust boundaries obvious without tribal knowledge.
- **Fail closed:** Auth, RBAC, and Admin/main separation (D-054/D-055) must deny by default; never invent success paths when dependencies are missing.
- **No invented product rules:** Open Decision Log items stay explicit; temporary implementation stubs must be labeled and must not silently become policy.

### Commenting standards (mandatory)

- Use **TSDoc/JSDoc** on exported functions, classes, hooks, controllers, and public interfaces: purpose, parameters, returns, and thrown/error contracts when non-obvious.
- Comment **complex business logic** with a short rationale and a Docs/Decision reference (e.g. `D-126`, `user-registration-authentication.md` §14.1).
- Comment **security constraints** at enforcement points: session lifetimes, secret handling, Admin token rejection, audit redaction, CORS plane separation.
- Prefer meaningful comments over noise: explain *why* and *boundary*, not restatements of obvious syntax.
- Do not place secrets, passwords, OTPs, or raw tokens in comments or logs.
- Keep comments in **English**, aligned with project documentation language.

### Design system and branding (main PWA)

When implementing Main PWA UI (including Login and Registration):

- Use the official **Navy / Teal** palette and tokens from `Docs/design-system.md` / `frontend/src/styles/tokens.css` (`color.brand.navy`, `color.brand.teal`, action primary greens).
- Use **classic monochrome** icons only (one consistent family); no emoji or multicolored decorative icons as UI chrome.
- Support **full RTL and Persian** via `next-i18next` (and LTR/English); use CSS logical properties; do not mirror brand logos.
- Auth entry surfaces must show an **initial brand-logo fade-in** on load (respect `prefers-reduced-motion`; do not treat the intro as application progress).

### Strict input validation (mandatory)

All user-facing forms and matching NestJS identity endpoints must apply **strict, dual-layer validation**:

1. **Client:** Zod schemas for shape/rules, wired through Formik (or equivalent Formik+Zod adapter). Validation feedback must be field-level and actionable before submit.
2. **Server:** NestJS DTOs with `class-validator` (or equivalent) under a global/validation pipe. Client checks never replace server authority.

Required auth/registration rigor (main plane), aligned with `user-registration-authentication.md`:

- **National ID (کد ملی):** Iranian individual registration must validate 10-digit national ID with the official checksum algorithm; reject malformed values with clear feedback.
- **Mobile (شماره موبایل):** Iranian mobile must match Iran formats (e.g. `09xxxxxxxxx` / `+989xxxxxxxxx`); normalize consistently for storage/API; registration recording remains distinct from ownership/access verification.
- **Email:** RFC-practical format validation; trim/normalize case for uniqueness checks as specified.
- **Password:** Enforce §4.2 (min 8 chars; upper, lower, digit, symbol) on create/change/reset with actionable rule feedback.
- **OTP:** Six-digit numeric format client-side; purpose-binding and expiry remain server-authoritative.

Do not invent extra product fields beyond ratified Docs. Uniqueness conflicts must fail closed (no silent merge/transfer of identifiers).

### Agent enforcement

When generating or editing code, the agent must:

1. Apply the principles above by default (not only when reminded).
2. Include TSDoc/JSDoc on new exported APIs and on non-trivial control flow in the same change.
3. Refuse to “simplify away” Admin/main isolation, fail-closed auth, or audit/redaction requirements for convenience.
4. Apply dual-layer Zod/Formik + NestJS DTO validation for all new auth/registration inputs.
5. Document NestJS HTTP surfaces with OpenAPI/Swagger (`architecture.md` §10) without treating DRAFT OpenAPI (D-125) as ratified.
6. Obey the document-driven protocol: no autonomous product/architecture inventions; sync Docs in the same commit when clarifying implementation constraints.
