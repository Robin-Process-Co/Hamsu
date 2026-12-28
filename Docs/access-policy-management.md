# Dynamic User Access Policy Management and Capability Enforcement

- **Canonical location:** `Docs/access-policy-management.md` (Decision D-138).
- **Status:** Owner-approved design baseline. Not activated. Not a published policy, not an API contract, and not evidence that any capability is implemented. Section 10 records proposed amendments only. Those proposals are not part of the D-138 approval and do not change the matrix.
- **Scope:** Configurable composition of Main-user access ceilings. [Main navigation and dashboard composition](main-menu.md) remain Decision D-137. [RBAC](rbac.md) remains the owner of roles and permission keys. Domain documents remain the owners of eligibility, money, competition, commitments, and authentication. Admin authorization stays on the Admin plane (D-054–D-060). Session lifetimes stay Decision D-126.

## 1. What this document owns

It owns the design of:

- The capability matrix and its legend.
- How one lifecycle baseline and concurrent ceilings combine.
- Profile evaluation, simulation, and the draft-to-activation lifecycle.
- Acceptance cases for a future publication.

It does not own fact definitions, numeric thresholds, permission-key strings, routes, or schemas. Those predicates stay unresolved until their owners record them. A cell is a design label, not an identifier, route, API field, or proof of implementation.

## 2. Legend and canonical matrix

Legend:

- F = 🟢 FULL_ACCESS. The defined operations of that capability may proceed, still subject to role, organization, delegation, ownership, resource, state, and domain checks. F on a read capability does not create a write permission.
- R = 🟡 READ_ONLY. Scoped reads only. R is invalid for a write-only capability until a distinct safe read meaning is defined.
- H = 🔴 HIDDEN. That capability is denied in the UI, on direct entry, and on the API.

Product UI must not use these emoji as the only status signal. Text and a monochrome icon are required ([design system](design-system.md)).

Column order is fixed: Registered only, Verified, Agreement signed, Debtor, Negative score, Fully eligible. There are 17 capabilities and 102 cells. This fenced block is the only canonical matrix.

```text
Capability                    | Registered only | Verified | Agreement signed | Debtor | Negative score | Fully eligible
Dashboard                     | F | F | F | F | F | F
View marketplace              | H | R | F | R | R | F
Opportunity details           | H | R | F | R | R | F
Create opportunity            | H | H | F | H | H | F
My opportunities              | H | H | F | R | R | F
Submit offer                  | H | H | F | H | H | F
My offers                     | H | H | F | R | R | F
My transactions               | H | H | F | R | R | F
Contracts                     | H | H | F | R | R | F
Fulfil existing obligations   | H | H | F | F | F | F
View financial status         | H | R | F | F | F | F
Pay debt                      | H | H | F | F | F | F
Notifications                 | F | F | F | F | F | F
Account                       | F | F | F | F | F | F
Identity verification         | F | R | R | R | R | R
Agreement                     | H | F | R | R | R | R
Support                       | F | F | F | F | F | F
```

Do not replace a cell with an inferred default. A later change requires an explicit decision and a new immutable version. Do not silently edit a cell to remove a publication conflict.

## 3. Facts stay separate

Evaluation combines RBAC grants, independently sourced attributes, and configurable rules. These facts are not one user status:

- Identity and account category.
- Verification cases and their outcomes.
- Agreement validity, which is not the same fact as opportunity-rule acceptance or commitment signature.
- Financial restrictions, including outstanding platform-fee debt.
- Score or penalty records.
- Administrative restrictions.
- Roles.
- Organization and delegation.

Conditions in a future registry are typed AND/OR groups over approved facts. Arbitrary expressions and embedded code are not allowed.

Unresolved, and therefore not invented here:

- The predicate, freshness limit, and threshold for "Verified", "Agreement signed", "Debtor", "Negative score", and "Fully eligible".
- Whether "Agreement" is terms acceptance, a platform agreement, opportunity-rule acceptance, or commitment signature. Owners remain [registration and authentication](user-registration-authentication.md), [eligibility §4](kyc-eligibility.md), and [commitment and contract tracking](commitment-contract-tracking.md).
- The negative-score predicate. Decision D-053 keeps automated score-band tiers out of MVP. A ledger point is not by itself this column ([eligibility §7](kyc-eligibility.md)).
- Transition rules between baselines. [State machines](state-machines.md) still own entity transitions.

Missing, stale, and contradictory facts are not negative answers.

## 4. Deterministic combination

Select exactly one lifecycle baseline: Registered only, Verified before signing, Agreement signed, or confirmed Fully eligible. Passing an earlier milestone does not keep that milestone as a simultaneous ceiling. Debtor and Negative score are independent concurrent ceilings. They never grant access.

If no unique baseline can be selected, or a material fact is missing, deny unproven access. Keep only recovery and mandatory journeys that another owner already authorizes independently.

For each capability, intersect the baseline cell with every applicable ceiling and with binding role, organization, delegation, ownership, resource, state, and domain constraints. The most restrictive mode wins: H before R before F.

- H denies that capability in the interface, on a direct URL, and on the API.
- R allows scoped reads only.
- F allows only the operations defined for that capability. It does not bypass deadlines, ownership, legal duties, or domain checks.

Separate checks for menu, page, widget, data, and action. Dashboard F does not reveal every widget. Hide an empty group. Do not leak restricted data through a parent. An independently permitted child operation stays reachable without granting the parent data. Visibility, participation, eligibility, and historical access stay independent (Decision D-137). Mandatory safeguards are outside discretionary Admin overrides.

Worked cases, before domain checks:

- Agreement signed, and Debtor, and Negative score: View marketplace R, Submit offer H, Contracts R, Fulfil existing obligations F, Pay debt F.
- Registered only, and Debtor: Pay debt H, not F. The Debtor column does not upgrade the Registered-only cell.

## 5. Publication conflicts

These conflicts block activation of the affected cells. The cells stay as approved. They are not edited to match the other owner.

- **Marketplace visibility after registration.** [Eligibility §4](kyc-eligibility.md) and §9 allow a registered domestic person, a registered domestic legal entity, and a foreign user with incomplete verification to view permitted opportunities, including a user who may not submit an offer. The matrix sets View marketplace and Opportunity details to H for Registered only. Deciding owner for the viewing rule: `kyc-eligibility.md`. The field set behind "permitted" is unspecified. Whether a discretionary Admin rule may narrow §4 is undecided. Activation gate: an explicit decision that either amends §4 or records a versioned cell delta. Until then the H cells must not be published. The proposed delta is §10.1. The cells in §2 stay H.
- **Pay debt for Registered only and for Verified.** Both cells are H. The Debtor cell is F and cannot raise either H. [Fees §10](fees-invoices-payment.md) posts platform-fee debt automatically when a transaction is established by both verified signatures of the transaction commitment (Decision D-282; before it, on a formal fee acceptance at commitment signing) and requires full settlement before the participation and organizer bars lift. If either baseline can hold a payable debt, publishing H denies that settlement. Deciding owner: `fees-invoices-payment.md`. Activation gate: decide whether those baselines can hold a payable debt. Publication of an incompatible pair stays blocked. The proposed path is §10.2. The cells in §2 stay H.
- **Identity verification after the first approval.** Later columns are R. A required correction or renewal is a write if the domain says so ([eligibility §2](kyc-eligibility.md), [registration and authentication](user-registration-authentication.md)). R must not be published over a required write until that write has its own capability or the cell changes by decision.
- **Negative score.** The column is in the baseline. D-053 does not define an automated score restriction. The column has no approved predicate, so it cannot be activated.
- **Historical records.** [RBAC §3.1](rbac.md) and [main menu](main-menu.md) keep permitted history distinct from a new offer. Loss of eligibility does not delete that history. A ceiling of R or H on My offers, My transactions, or Contracts does not by itself erase a record another owner still authorizes, and it does not grant a new commitment. Which reads survive verification loss is undecided (§10.3). Existing obligations stay with [commitment and contract tracking §8](commitment-contract-tracking.md): debt does not cancel the commitment. No appeal procedure is defined in `kyc-eligibility.md`.

Re-verification, agreement renewal, and representative changes are domain events. They invalidate a cached decision. They do not rewrite this matrix.

## 6. Administration

Place the future editor under Admin group G, Security, RBAC and Audit ([admin menu §3.1](admin-menu.md)). It is proposed. It has no live route and no permission key. Main-user policies cannot change Admin privileges.

The editor, when later approved, must show:

- Capability rows and profile columns.
- Only valid cells editable. Safeguard cells locked, with a textual reason. A lock is an editing constraint. It is not a fourth access mode.
- Text and an icon in addition to color.
- Keyboard access, sticky headers, filtering, unsaved-change state, a diff, and validation before save.
- Configured, effective, unavailable, and locked as distinct states, each with a reason where the state is restrictive.
- Refusal of a draft that would publish a blocked cell from §5 or an unresolved proposal from §10. Simulation cannot override that refusal.

Also in scope for that later design, still without keys or routes: a capability registry, profile create, clone, and deactivate, typed conditions, synthetic simulation, and permission-scoped inspection of effective access with reasons. Temporary exceptions are scoped, expiring, and audited. They cannot override a binding domain limit, grant Admin rights, or be published from a simulation. Simulation is not impersonation and performs no write to a user account.

Separate the authority to edit, approve, publish, and inspect. No self-approval and no self-escalation ([RBAC §12](rbac.md), [audit log §7](audit-log.md)).

## 7. Lifecycle and audit

Order: draft, validate, impact review, required independent approval, immutable publication, scheduled atomic activation, archive, and controlled rollback through another validated version.

Reject conflicting concurrent edits. Record actor, reason, time, approval, version, and a scoped before/after image. Do not copy secrets, identity-document images, or payment-instrument data into that record.

Server authorization is authoritative on every protected request, including reads and direct URLs. Recheck a sensitive operation at execution. A cached decision is bound to the subject, organization, resource scope, policy version, and fact revisions. Invalidate it when policy, delegation, payment, score, or restriction facts change. A stale grant does not authorize. The UI may refresh without a new login. Client claims, hidden controls, and a static role name are not sufficient. This section does not change authentication, session continuity, Keycloak, or D-126.

## 8. Acceptance cases for a future publication

Do not treat this list as executed evidence.

- Every one of the 102 cells, in the column order above.
- Overlapping Debtor and Negative score ceilings, including both worked cases in §4.
- A missing or stale fact denies unproven access and does not invent a baseline.
- A contradictory "fully eligible" fact is revalidated, not granted.
- Cross-organization access is denied.
- A direct API or URL for an H capability is denied.
- Revocation and rollback remove the prior grant.
- Protected registration, recovery, and verification journeys that another owner requires remain available.
- Audit records exist for draft, approval, publication, exception, and rollback, without sensitive payloads.
- Synthetic design review stays out of live routes, sessions, data sources, and production artifacts (Decision D-137). Live Main destinations remain the D-137 production set.
- The §10 examples: signed with both ceilings; verified with a payable debt; lost eligibility with a prior obligation; a negative ledger point without a restriction; an agreement fact that is missing or expired; unavailable facts.

## 9. Delivery order

Not started by this document:

1. Full Main visual review on the existing development Linux host, using synthetic scenarios and the real presentation components.
2. Admin matrix, editor, and simulator review.
3. Backend evaluation and enforcement, only after a contract is approved.
4. Integration and security acceptance.

No production readiness is claimed.

## 10. Decision-ready amendments

**Status: Proposed. Not normative. No Decision Log identifier.** The owner asked for these reconciliations and did not approve the resolutions below. The §2 matrix remains the only canonical matrix. Its 17 names, six columns, and 102 cells are unchanged. A later approval must keep that baseline immutable and record a versioned delta. Nothing in this section is activated.

### 10.1 Marketplace after registration

- **Owner.** Viewing rule: [kyc-eligibility.md §4 and §9](kyc-eligibility.md). Design cells: §2 of this file. Listing content and publication: [opportunity-publishing.md](opportunity-publishing.md), which does not define a public-field catalog.
- **Current rule.** A domestic natural person, a domestic legal entity, and a foreign user with incomplete verification may view permitted opportunities after registration. Eligibility §9 repeats that registered users may view permitted opportunities according to the opportunity's access rules, and may view an opportunity without becoming eligible to submit an offer. The Registered only cells for View marketplace and Opportunity details are H.
- **Conflict.** Eligibility §4 is in force. The H cells are an unactivated design. Publishing H would deny a view eligibility §4 allows.
- **Proposed resolution.** In a later matrix version, change both Registered only cells from H to R. Scope R to permitted listings and to fields the opportunity owner has classified as public. Exclude restricted attachments, sensitive disclosure, publishing, bidding, and any participation grant. This delta is not applied.
- **Decision needed.** Approve or reject that delta. Name the public field set, which is unspecified today. Separately decide whether an Admin policy rule may narrow the §4 allowance. Opportunity access rules in §9 already limit which listing a registered user sees. They do not authorize the future policy editor to repeal §4. Mandatory domain allowances stay outside discretionary Admin overrides (§4 of this file).
- **Activation gate.** A recorded decision that amends §4 or approves the versioned delta, plus a field-scope statement if R is approved. Until then the H cells stay unpublished.
- **Example.** A registered-only domestic user opens a permitted listing. Section 4 allows the view. The unpublished H cell does not deny it. The proposed R result would return the public fields only and would leave Submit offer at H.

### 10.2 Payable debt

- **Owner.** [fees-invoices-payment.md §10](fees-invoices-payment.md), Decisions D-017, D-030, and D-032. Eligibility consumes the bar in [kyc-eligibility.md §7 and §8](kyc-eligibility.md).
- **Current rule.** Platform-fee debt is posted automatically when a transaction is established, that is, when both the organizer's and the winner's digital signatures of the transaction commitment are verified (Decision D-282). Before D-282 it was posted when the fee obligation was formally accepted together with valid commitment signing. While any of that debt remains outstanding, overdue or not, the actor is barred from new participation and from organizing. Clearance is full settlement only. A partial payment does not clear the bar. No grace period and no waiver are defined. Pay debt is H for Registered only and H for Verified. The Debtor cell is F.
- **Conflict.** The combination rule already keeps the stricter cell: Debtor F cannot raise Registered only H or Verified H. Fees §10 requires a settlement path for a valid payable debt. Publishing H for a baseline that can hold that debt removes the path. Before D-282 the posting rule attached debt to commitment signing; under D-282 it is still posted only after both signatures of the transaction commitment are verified, automatically and without a separate fee acceptance, and the standing platform undertaking is accepted after identity verification. Whether Registered only or Verified can coincide with that debt is undecided, because Agreement signed is not defined as commitment signature (§10.5).
- **Settled distinction.** Outstanding balance is the financial fact. The D-017 bar is the participation and organizer restriction that follows from it. View financial status is a different row (H, R, F, F, F, F) and is not granted by a settlement path.
- **Proposed resolution.** Either approve a versioned delta that replaces those two H cells with a settlement operation scoped to a valid payable debt, without unrelated financial records, or approve a mandatory settlement path owned by the fees document and kept outside the Pay debt cell. The cell stays H until one of those is approved. An incompatible configuration must fail publication. Runtime code must not bypass a published H.
- **Decision needed.** Can a Registered only account hold a payable platform-fee debt? Can a Verified-before-signing account hold one? If either answer is yes, choose the delta or the separate path. If both answers are no, record that the pair is impossible. Do not close the block by renaming the row.
- **Activation gate.** That decision. No amount, grace period, or extra criterion is invented here.
- **Example.** Baseline Verified, with an outstanding posted debt. Intersected Pay debt is H. The Debtor F cell does not change it to F. Settlement stays unavailable unless the fees owner has already authorized that settlement independently of this matrix. Registered only plus Debtor remains Pay debt H, as in §4.

### 10.3 Existing obligations, history, and recovery

- **Owners.** Existing commitments: [commitment-contract-tracking.md §8](commitment-contract-tracking.md). Historical access as a separate consideration: [main-menu.md §2](main-menu.md), Decision D-137. Personal lists for verified users: [kyc-eligibility.md §10](kyc-eligibility.md). Journeys: [user-journeys.md](user-journeys.md) and [user-registration-authentication.md](user-registration-authentication.md).
- **Current rule.** Overdue fees, debt, and a later participation restriction do not cancel a commitment. Opportunity, allocation, commitment, invoice, and external-contract records stay independent. Fulfil existing obligations is H for Registered only and Verified, and F for Agreement signed, Debtor, Negative score, and Fully eligible. F on that row does not authorize a new commitment. Section 8 of the commitment document does not define the treatment of an expired or replaced allocation's commitment.
- **Conflict.** A ceiling on My offers, My transactions, or Contracts must not be read as deleting a record the record owner still authorizes, and Fulfil existing obligations F must not be read as permission to create a new one.
- **Already mandatory, because another owner requires them.** Sign out and session end under Decisions D-126 and D-136, including the live Sign out control in `main-menu.md`. Registration, recovery, and verification journeys RA1–RA12 where that owner requires them. Performance of a commitment §8 still treats as in force. Support is F in every §2 cell, and a signed-in support destination still has to satisfy the D-137 live-destination rule.
- **Not established, so not mandatory.** A general appeal procedure. The glossary entry Notice / Appeal states that the term creates no deadline and no automatic suspension, and [fees §9](fees-invoices-payment.md) points adjudication and appeal at eligibility without a procedure there. Agreement renewal. A re-verification write after the Identity verification row becomes R (the §5 block). Passport renewal continuity remains RA11 and is not a general access grant.
- **Proposed resolution.** Keep exactly the modes F, R, and H. A lock in the future editor is an editing constraint with a textual reason, not a fourth mode. Evaluate an authorized historical read, and performance of an existing obligation, on the record owner's rule. Keep creation of a new commitment on the eligibility and competition rules.
- **Decision needed.** Which historical record types remain readable after verification loss, agreement expiry, or an administrative restriction. Which appeal or renewal actions, if any, are mandatory. Owners: commitment §8 and §12, eligibility, and registration.
- **Activation gate.** Do not publish a ceiling that denies a journey an owner has already made mandatory. Do not publish Fulfil existing obligations F as a grant to create a commitment.
- **Example.** Agreement signed, then verification is later lost, and a commitment already exists. Submit offer stays denied while eligibility §4 requires verification. Commitment §8 does not cancel the commitment. A read of that commitment is available only while its owner still authorizes the read.

### 10.4 Reputation and administrative restriction

- **Owner.** Decision D-053, [kyc-eligibility.md §7 and §8](kyc-eligibility.md), glossary Behavioral Score, and [rbac.md §11.3](rbac.md).
- **Current rule.** A −1 cancellation point under Decision D-050 is a ledger record. It does not activate a score restriction. Automated score-band tiers are out of MVP. Manual account restriction is in MVP only under permissions already defined. Section 11.3 states that the baseline does not complete the assignment for assigning a score, approving a penalty, or activating a restriction. The Negative score column has no approved predicate (§3).
- **Conflict.** Treating a −1 point as the Negative score column would contradict D-053.
- **Settled.** The Negative score column stays unpublished. A negative ledger point is not an active restriction and is not that column. Debt, organizer Under Review, and a manual restriction remain separate facts under §7.
- **Proposed resolution.** Add no seventh column and no default cells. If a later decision wants them, define two independent ceilings that can only narrow: Reputation Restricted, and a separate administrative-restriction ceiling for a restriction §7 already recognizes. Reputation Restricted would be manual only, and only when an existing permission already authorizes it, with scope, authority, reason, validity, review, lifting, and audit. No automated band and no numeric threshold. No new permission key and no grant.
- **Decision needed.** Whether either ceiling belongs in a later matrix version, and which existing permission authorizes the manual action. Section 11.3 must be completed before a manual ceiling can be activated.
- **Activation gate.** D-053 stays in force. The Negative score column stays inactive until a predicate is approved. A proposed ceiling is not a cell.
- **Example.** An organizer has one −1 ledger point and has no outstanding debt, no Under Review state, and no manual restriction. The Negative score ceiling is not applied. Access follows the lifecycle baseline and the other domain checks.

### 10.5 Agreement facts

- **Owners.** Terms of use and privacy notice: [user-registration-authentication.md §2.5](user-registration-authentication.md). Opportunity-rule acceptance: [kyc-eligibility.md §4](kyc-eligibility.md). Platform commitment signature, distinct from the main contract: [commitment-contract-tracking.md §§1–2 and §5](commitment-contract-tracking.md). [competition-rules.md](competition-rules.md) owns competition behavior and does not define an acceptance instrument.
- **Current rule.** Those three acts are different records. No document in this set establishes a platform participation agreement or states that one is legally required. The Agreement signed column and the Agreement capability have no approved predicate (§3).
- **Conflict.** Publishing Agreement signed would select a baseline from an undefined fact. Terms acceptance at registration does not select it.
- **Proposed resolution.** Use a predicate named Participation Agreement Valid only after a decision creates that instrument and assigns validity, version, expiry, renewal, and transitions to an owner. Until then the column name stays unresolved and unpublished.
- **Decision needed.** Which existing fact, if any, selects Agreement signed, and which owner defines validity, version, expiry, renewal, and the transitions into and out of that baseline.
- **Activation gate.** That decision. Renaming the column does not bind it.
- **Example.** A user has accepted the terms of use and privacy notice and has not accepted an opportunity's rules and has not signed a commitment. Agreement signed is not selected. If the validity fact is missing, stale, or contradictory, §4 denies unproven access. No expiry period is defined, so an "expired agreement" case has no fact to evaluate until an owner defines expiry.

### 10.6 Baseline and ceilings

- **Already settled by D-138 §4.** Select exactly one of Registered only, Verified before signing, Agreement signed, or confirmed Fully eligible. Debtor and Negative score are concurrent ceilings and never grants. H overrides R overrides F for each capability. Role, organization, delegation, ownership, resource, state, and domain checks still apply. Absent, stale, or conflicting facts produce no unique baseline and deny unproven access, while a journey another owner already authorizes remains available. These sentences are the baseline. This subsection does not replace them.
- **Unresolved facts.** Predicates, freshness limits, and transitions for Verified, Agreement signed, Debtor, Negative score, and Fully eligible remain §3. [state-machines.md](state-machines.md) owns entity transitions and does not gain access-policy states from this file.
- **Proposed predicate for Fully eligible.** Compute it per scope, for example "submit an offer on this opportunity" or "create an opportunity". It is true only when the unique baseline is Agreement signed, no applicable ceiling narrows that scope, and every predicate the scope's owner already requires is true. [Eligibility §4](kyc-eligibility.md) is the offer scope. Organizer rules in that file and in the publishing owner are the create scope. Fully eligible is not a stored flag and not an administrative bypass. Agreement signed is the lifecycle baseline. Fully eligible is that baseline with no narrowing ceiling and with the scope checks satisfied. A signed debtor is not fully eligible for new participation under D-017.
- **Proposed additional ceilings.** Reputation Restricted and the administrative-restriction ceiling in §10.4, if later approved, can only narrow. They do not select the baseline.
- **Decision needed.** Approve or reject the computed Fully eligible predicate, including its scope list. Name the fact source and freshness limit for each baseline input. Do not infer a permission from a missing fact.
- **Activation gate.** The §5 blocks and the §10 decisions above. Overlapping baseline predicates are revalidated. They are not merged into a wider grant.
- **Example.** Agreement signed, Debtor, and Negative score, before domain checks: View marketplace R, Submit offer H, Contracts R, Fulfil existing obligations F, Pay debt F. That is the §4 worked case. It is not Fully eligible, because ceilings apply. Domain checks still run after the intersection.
