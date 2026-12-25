# Permission matrix for owner review (D-185)

**Status: for owner review.** This document registers nothing, grants nothing and approves nothing. Runtime authority comes only from the code catalog, never from this text.

Compiled 2026-12-25 from `main` 76a0db2, the finance work (PR #44), communication and support (PRs #46, #68, #69) and trading party identity (PR #45). The enforcement columns were read in the code; tests were not run again for this document. D-173 and D-179 are recorded in the documents of PRs #46 and #44, D-185 to D-190 in PR #65.

| Part | Content | Permissions |
|---|---|---|
| A | Approved and registered on `main` | 23 |
| B | Approved, not on `main` yet | 15 |
| C | Proposed, **not approved** | 15 |

## How to read it

- **Every role in the column "Proposed role" is a proposal.** No role exists in the platform today; permissions are granted one by one. The model for roles is approved (D-190, `rbac.md` §12.1); which roles exist and who holds them is set by the Super Admin in the Panel.
- **Backend check** names where a request is refused without the permission. "Admin and X" means that the Admin backend checks the operator's present right and service X checks the permission again, together with the identity of the operator.
- **Super Admin:** "default today" are the 14 rights of `rbac.md` §15. "D-189; not in code yet" means that the Super Admin has the right without a grant once it is approved and registered, and that the code does not do so yet. For everyone else a right still needs a role or a grant.
- No permission follows from another one, from a role title or from a wildcard.
- The Super Admin never trades. A person never approves their own work, whatever rights they hold.

## A. Approved and registered

### Settings of external services

| Key | Purpose and operation | Data scope | Deciding record | Backend check | Screen | Super Admin | Proposed role | Condition or separation | State |
|---|---|---|---|---|---|---|---|---|---|
| `smtp:manage` | Connection settings of e-mail; replace the password, write-only; test message | one platform setting; password never shown | D-128, D-129 | Admin | yes | default today | Technical administrator | independent of the delivery report | on `main`, tested |
| `finnotech:manage` | Settings and credentials of Finnotech, write-only | one platform setting; credentials never shown | D-139 | Admin | yes | default today | Technical administrator | none recorded | on `main`, tested |
| `registration_email_delivery:view` | Read the delivery report of registration e-mails | all attempts of 180 days, with recipient address | D-133 | Admin | yes | default today | Support lead | never shows codes | on `main`, tested |

### Identity and verification

| Key | Purpose and operation | Data scope | Deciding record | Backend check | Screen | Super Admin | Proposed role | Condition or separation | State |
|---|---|---|---|---|---|---|---|---|---|
| `identity:users:view` | Read the directory of users | all users; masked identifiers | D-142 | Admin | yes | default today | KYC reviewer, Support lead | read only | on `main`, tested |
| `identity:organizations:view` | Read the directory of organizations | all organizations | D-142 | Admin | yes | default today | KYC reviewer | read only | on `main`, tested |
| `kyc:queue:view` | Read verification queues and cases | all cases | D-144 amendment | Admin | yes | default today | KYC reviewer | decides nothing | on `main`, tested |
| `kyc:preliminary:review` | Request missing information | one case | D-144 amendment | Admin and identity | yes | default today | KYC reviewer | does not include the final decision | on `main`, tested |
| `kyc:decide` | Final decision on a case | one case | D-076, D-141 | Admin and identity | yes | default today | KYC decision maker | D-056: no decision on one's own trading party | on `main`, tested; no grant interface |
| `organizer:clear_under_review` | End the "under review" state of an organizer | one organizer | D-079 | none | no | default today | to be decided | justification required; neither right includes the other | registered, no function uses it |
| `organizer:reset_self_cancel_count` | Reset the count of self-cancellations | one organizer | D-081 | none | no | default today | to be decided | justification required; neither right includes the other | registered, no function uses it |

### Marketplace

| Key | Purpose and operation | Data scope | Deciding record | Backend check | Screen | Super Admin | Proposed role | Condition or separation | State |
|---|---|---|---|---|---|---|---|---|---|
| `opportunity:cancel` | Cancel an opportunity, with a reason | any organizer's opportunity | D-075 | Admin and opportunity | yes | default today | Marketplace officer | reason required | on `main`, tested; no grant interface |
| `catalog:view` | Read the catalog and its history | reference data | D-149 | Admin and opportunity | yes | D-189; not in code yet | Catalog editor, Catalog publisher | read only | on `main`, tested |
| `catalog:manage` | Edit categories, products and template drafts | reference data | D-149 | Admin and opportunity | yes | D-189; not in code yet | Catalog editor | none beyond D-150 | on `main`, tested |
| `catalog:publish` | Publish a template version | one template version | D-149, D-150 | Admin and opportunity | yes | D-189; not in code yet | Catalog publisher | nobody publishes a draft they created or edited | on `main`, tested |
| `opportunity_document:review` | Read and approve or reject organizer documents | organizer documents of one opportunity | D-149 | Admin and opportunity | yes | D-189; not in code yet | Marketplace officer | participant evidence is not included, see part D | on `main`, tested |

### Operational configuration

| Key | Purpose and operation | Data scope | Deciding record | Backend check | Screen | Super Admin | Proposed role | Condition or separation | State |
|---|---|---|---|---|---|---|---|---|---|
| `config:view` | Read settings, drafts, versions and history | all settings | D-154 | Admin and config | yes | D-189; not in code yet | Configuration author, approver, publisher | read only | on `main`, tested |
| `config:manage` | Write, submit and withdraw drafts | all settings | D-154 | Admin; config validates | yes | D-189; not in code yet | Configuration author | cannot approve own draft (D-153) | on `main`, tested |
| `config:approve` | Approve or reject a draft | one draft | D-154 | Admin | yes | D-189; not in code yet | Configuration approver | never one's own draft; no exception for the first publication | on `main`, tested |
| `config:publish` | Publish approved drafts as a version | one version | D-154 | Admin and config | yes | D-189; not in code yet | Configuration publisher | needs a valid approval; whether the publisher must be a third person is open | on `main`, tested |

### Finance and audit

| Key | Purpose and operation | Data scope | Deciding record | Backend check | Screen | Super Admin | Proposed role | Condition or separation | State |
|---|---|---|---|---|---|---|---|---|---|
| `payment:confirm` | Confirm a received fee payment | one invoice | D-005 | none yet | no | not a default in code | Finance officer | withdrawal has no key: singleton Super Admin only | registered; no function uses it on `main` |
| `fx:resolve_hold` | Resolve a currency hold | one held valuation | D-078 | none | no | default today; nobody else, never granted | none | singleton Super Admin only | registered, no function uses it |
| `audit:view` | Read audit data | selected histories today; no audit browser | D-071 | Admin, in part | in part | default today | Auditor | read only | partly used; no grant interface |
| `audit:export` | Export audit data | to be defined with the function | D-071 | none | no | default today | Auditor | independent of reading | registered, no function uses it |

## B. Approved, not on `main` yet

### Communication and support (D-173, D-161)

| Key | Purpose and operation | Data scope | Deciding record | Backend check | Screen | Super Admin | Proposed role | Condition or separation | State |
|---|---|---|---|---|---|---|---|---|---|
| `communications:view` | Read incidents, recipients, routes, templates, providers | all; contacts masked | D-173 | Admin and notification | yes | D-189; not in code yet | Communications manager | read only | draft PRs, tested |
| `communications:recipients_manage` | Manage contacts and groups | organizational contacts; full value never returned | D-173 | Admin and notification | yes | D-189; not in code yet | Communications manager | single-use confirmation of the operator | draft PRs, tested |
| `communications:templates_manage` | Write template drafts | templates | D-173 | Admin and notification | yes | D-189; not in code yet | Template author | none | draft PRs, tested |
| `communications:templates_publish` | Publish a template | one revision | D-173 | Admin and notification | yes | D-189; not in code yet | Template publisher | never a revision one has written | draft PRs, tested |
| `communications:channels_manage` | Routes, provider selection, sender, balance | platform routes | D-173 | Admin and notification | yes | D-189; not in code yet | Technical administrator | does not include provider credentials | draft PRs, tested |
| `communications:delivery_view` | Read delivery records | masked recipients | D-173 | Admin and notification | yes | D-189; not in code yet | Communications manager, Support lead | read only | draft PRs, tested |
| `communications:delivery_retry` | Send again by hand | none today | D-173 | always refused | yes | D-189; not in code yet | none until a retry policy exists | should not be grantable before that | registered, no effect |
| `support:view` | Read assigned tickets | tickets assigned to the operator | D-173 | Admin and notification | yes | D-189; not in code yet | Support agent | assigned tickets only | draft PRs, tested |
| `support:handle` | Answer and change status | assigned tickets | D-173 | Admin and notification | yes | D-189; not in code yet | Support agent | assigned tickets only | draft PRs, tested |
| `support:assign` | Assign tickets | unassigned tickets: reference, status and targets only | D-173 | Admin and notification | yes | D-189; not in code yet | Support lead | none | draft PRs, tested |
| `support:manage` | Priority, category and support policy | tickets; policy versions | D-173 | Admin and notification | yes | D-189; not in code yet | Support lead | author of a policy does not publish it | draft PRs, tested |
| `support:reports_view` | Read totals | numbers only | D-173 | Admin and notification | yes | D-189; not in code yet | Support lead | no ticket content | draft PRs, tested |

### Finance: name approved, registration to follow without grants (D-185)

| Key | Purpose and operation | Data scope | Deciding record | Backend check | Screen | Super Admin | Proposed role | Condition or separation | State |
|---|---|---|---|---|---|---|---|---|---|
| `invoice:view` | Read fee invoices | all invoices; confidential fields of D-179 excluded | D-179, D-185 | planned: contract | no | D-189; not in code yet | Finance officer, Auditor | read only | not registered, not built |
| `payment_correction:view` | Read corrections with reason and operator | all corrections | D-179, D-185 | planned: contract | no | D-189; not in code yet | Finance officer, Auditor | does not follow from `payment:confirm` | not registered, not built |
| `competition_hold:view` | Read held competitions | held competitions | D-179, D-185 | planned: competition | no | D-189; not in code yet | Marketplace officer | no release or override | not registered, not built |

## C. Proposed, not approved

| Key | Purpose and operation | Data scope | Deciding record | Backend check | Screen | Super Admin | Proposed role | Condition or separation | State |
|---|---|---|---|---|---|---|---|---|---|
| `opportunity:review` | Supervise opportunities | all opportunities | none; OD-010 | refused for everyone | yes | none | Marketplace officer | none | refusal tested |
| `opportunity:approve` | Approve publication | one opportunity | none; OD-010 | refused for everyone | yes | none | Marketplace officer | D-018: never one's own; needs the operator's link to a person | rules tested, permitted path not |
| `opportunity:reject` | Reject with a reason | one opportunity | none; OD-010 | refused for everyone | yes | none | Marketplace officer | as approval | rules tested, permitted path not |
| `competition:monitor` | Watch competitions | all competitions and offers with identities | none; OD-010 | refused for everyone | yes | none | Marketplace supervisor | D-056; replaces the working name `competition:view` | refusal tested |
| `offer:invalidate` | Invalidate an offer in an exceptional case | one offer; changes the ranking | none; OD-010 | refused for everyone | yes | none | none: proposed to stay closed | reason; second approver open | refusal tested |
| `invoice:export` | Export invoices | as `invoice:view`, with limits | none; D-185 | none | no | none | Finance officer | independent of reading | not built |
| `payment_correction:export` | Export corrections | as `payment_correction:view` | none; D-185 | none | no | none | Finance officer | independent of reading | not built |
| `sms_provider:manage` | Replace provider credentials, write-only | one credential; never shown | none; OD-010 | none | no | none | Technical administrator | separate from choosing routes | not built |
| `kyc:foreign:view` | Read cases of foreign persons | to be defined | none | none | no | none | KYC reviewer | foreign verification is not active | named in PR #45 documents only |
| `kyc:foreign_mobile:decide` | Decide on a foreign mobile number | to be defined | none | none | no | none | KYC decision maker | as above | named in PR #45 documents only |
| `kyc:document:view` | Open identity documents | to be defined | none | none | no | none | KYC reviewer | every opening audited | named in PR #45 documents only |
| `identity:resolution:propose` | Propose how a duplicate identity is resolved | one case | none | none | no | none | KYC reviewer | a second person decides | named in PR #45 documents only |
| `identity:resolution:decide` | Decide on such a proposal | one case | none | none | no | none | KYC decision maker | never one's own proposal | named in PR #45 documents only |
| `identity:policy:prepare` | Prepare an identity policy | one policy | none | none | no | none | to be decided | a second person approves | named in PR #45 documents only |
| `identity:policy:approve` | Approve an identity policy | one policy | none | none | no | none | to be decided | never one's own draft | named in PR #45 documents only |

## D. Questions for the owner

### Answered (D-189, D-190)

| Question | Answer |
|---|---|
| Who manages roles | Only the Super Admin, for now |
| Does assignment through a role count as a grant | Yes, for everyone except the Super Admin, who needs none |
| May a role contain rights that have no grant interface today | Yes, every approved permission; exclusive Super Admin operations are not permissions and stay out |
| Which roles exist and who holds them | Set in the Panel, not in the code. The column "Proposed role" is a suggestion |

### Open

1. **Part C:** which of these rights are approved, and under which name?
2. **Participant evidence.** D-149 leaves open whether it belongs to `opportunity_document:review`. The recommendation is a separate right, because the documents are confidential between competitors.
3. **Publisher of a configuration** (OD-011): must this be a person other than author and approver?
4. **Support operations on identities** (D-124) still have no permission names.
5. **Backup and recovery** (D-187) needs four rights, described in `backup-restore-design.md` §8.

## E. Authority that is deliberately not a permission

| Function | Rule |
|---|---|
| Granting and revoking permissions | Singleton Super Admin only |
| Withdrawing a payment confirmation; reconciling the volume ledger | Singleton Super Admin only (finance work, not on `main`) |
| Cancellation of an opportunity by its organizer | Right of the organizer in the Main application, not an Admin permission (D-024) |
| Reading one's own invoices, notifications and tickets | Session of the customer in the Main application |

## F. Rules for roles

The model is `rbac.md` §12.1.

- A role starts empty. The introduction of roles converts no existing grant.
- The effective rights of a person show their source: default, direct grant or role.
- Adding a right to a role that has members is a grant to each member. The screen shows whom it affects before it is saved.
- A new right joins no role and no default by itself.
- Deactivating a role or removing a member takes effect with the next request.
