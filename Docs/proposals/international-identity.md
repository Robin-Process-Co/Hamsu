# International identity: registry, foreign KYC and KYB, identity resolution

Owner of the topic: `identity-service`. Decision D-172 holds the identity policy and `trading-party-identity.md` the contract. This document covers what the owner asked to be prepared on 2026-12-24 (sections 5 to 14 of the instruction). **No foreign verification, no identity join and no mapping is active or authorized.**

## 1. Where things stand

| Class | Content |
|---|---|
| Approved architecture | D-172: one generated, permanent party id per verified person or entity of any nationality; identity is the only authority; nothing merges automatically; D-141 human final decision; D-138 inactive |
| Implemented, not merged or deployed | Party and evidence history; versioned evidence policy with maker-checker and no version in it; append-only resolution records and mapping; read of the canonical party for the market services |
| Proposed here | Registry content (§2), foreign KYC and KYB procedure (§3, §4), review states (§5), resolution procedure (§6), permissions (§7) |
| Pending owner decisions | §10 |
| Inactive | Foreign case decisions, foreign evidence, resolution writes (no route), participation, Tiered fees |

## 2. Registry

### 2.1 Built: which evidence is accepted

`identity_policy_version` and `identity_evidence_rule` (identity migration V12). A rule names the party type, the kind of identifier, issuing country, jurisdiction, authority code, the pattern of the normalized value, and whether the identifier may establish a party or only supports one.

- A version moves from draft to approved to retired. Its author cannot approve it, an approval reference is required, one version is approved at a time, and an approved version is frozen.
- The database refuses foreign evidence that no approved rule names exactly. A new country, register or kind of identifier is a rule, not code.
- **No version exists, so no foreign evidence is accepted.** No route or permission creates one.
- A rule does not make a country eligible for trade.

### 2.2 Identifier kinds

| Kind | Party | May establish a party | Note |
|---|---|---|---|
| `ir_person_national_id`, `ir_company_national_id` | Person, company | Yes (D-172) | No rule needed |
| `passport`, `national_identity_document`, `residence_identifier` | Person | By rule | Not issued by Iran, except a residence identifier |
| `company_registration` | Company | By rule | Jurisdiction and authority required |
| `lei` | Company | Proposed: no | Issued worldwide, so without a country; check digits are verified (ISO 17442) |
| `tax_identifier` and other kinds | Either | Proposed: no | Authority required. Group companies may share a tax number, so it is weak evidence |

No tax number or LEI is mandatory for anyone.

**Status of an identifier** is derived: verified when the row exists; not yet valid or expired from its dates; replaced when a later one names it. Withdrawing evidence that proves to be forged needs its own governed step (§10, item 12).

### 2.3 Proposed: the rest of the registry

| Entry | Content | Used for |
|---|---|---|
| Country | ISO 3166-1 alpha-2 code, names in Persian and English | Reference only |
| Nationality | Country codes; a person may have several | Shown to the reviewer; never an identity key |
| Jurisdiction | Country, or its part or free zone | Company registration |
| Authority | Code, names, country, kinds it issues | Rules; replaces free text |
| Legal entity type | Code per jurisdiction | Application form |
| Evidence requirement | Document codes per party type, country and entity type | Checklist of the case |
| Provider capability | Which check a provider offers for which country | Choice between provider and manual review |
| Commercial eligibility | Whether a country may take part | Compliance decision, separate from identity |

Four facts stay separate fields: **nationality**, **country of residence**, **jurisdiction of incorporation** and **country that issued the document**. None is filled from another.

**Publication.** The registry should be published through the configuration platform (D-057, D-153) and read by identity as its local copy. That platform stores single typed settings today, so it needs a structured type first; Agent2 owns it. Until then identity's tables are the only store and stay empty.

## 3. Foreign natural person (KYC)

| Topic | Proposal | Today |
|---|---|---|
| Collection | Issuing country, document kind, number, validity dates, image; nationality separately, several allowed | Passport country and number only |
| Uploaded document | A claim. It becomes evidence only through a reviewer's decision | No upload route, no storage |
| Several documents or nationalities | Each verified document is one row of the same party | Built |
| Renewal, replacement | A new review of the same account; the reviewer confirms continuity and names the replaced document. The party stays | The storage is built. **An approved applicant cannot submit a new passport yet**: the case is closed for the applicant |
| Expiry | The party stays. Whether participation pauses is open | Date is stored |
| Further evidence | `correction_required` with a reason, then resubmission | Built for Iranian cases |
| No automated provider | Manual review | Procedure open |
| Mobile number | A separate decision (D-144) | Case is opened, cannot be decided |

## 4. Foreign legal entity (KYB)

Requirements are configurable per jurisdiction and entity type; none is universal.

| Evidence | Establishes identity | Supports | Separate decision |
|---|---|---|---|
| Certificate of incorporation, registry extract | Yes, with jurisdiction, authority and number | | |
| Articles, registered name, address | | Yes | |
| Tax identifier, LEI | | Yes, where applicable | |
| Representative, signatory authority | | | `authority` case; grants nothing by itself |
| Ownership and beneficial owners | | | Only where an approved policy requires it |

**Which entity is it**

| Relation | Treatment |
|---|---|
| Subsidiary, parent, sister company | Each has its own legal personality and its own party. Never joined |
| Branch or representative office | Usually part of its parent. Whether it may register, and under which party, is open |
| Re-registration or a further register of the same entity | A further identifier of the same party, after verification |
| New name, address, representative or document | The party stays |
| Merger, acquisition, succession, dissolution | Not an identity join. A separate governed procedure, because rights and debts move |

## 5. Review states

The case table has seven states (`data-models.md` §2.5). They are enough; new states would create a second state machine.

| Proposed state | Existing representation |
|---|---|
| Application received | `under_review`, not opened by a reviewer yet |
| Evidence validation | `under_review` with recorded checks |
| Under review | `under_review` |
| Additional information required | `correction_required` |
| External verification pending | `under_review` with a check that has no result; `technical_failure` when the provider failed |
| Duplicate investigation | `under_review` with an open resolution case |
| Approved, rejected | `approved`, `rejected`, through D-141 only |

- The finer label is derived for the reviewer. The applicant sees "under review" during a duplicate investigation, and nothing about another record.
- A provider result is evidence. It never approves.
- Approval grants no participation.

## 6. Identity resolution

### 6.1 Detection

| Signal | Effect |
|---|---|
| An exact identifier that already belongs to a party | The approval is refused with `TRADING_PARTY_ALREADY_EXISTS` (built). Opening an investigation automatically is proposed, not built |
| Conflicting or unrelated documents, several accounts | A reviewer opens a case |
| Similar name, birth date, telephone, email, address | Investigation only. A proposal always needs a verification case as evidence |

### 6.2 Built and inactive

Migration V13 and `participation/identity-resolution.ts`:

1. **Case** with a signal and a unique idempotency key.
2. **Proposal**: join two parties, map an id recorded before the contract, or keep them separate. It names the evidence case and the proposer.
3. **Decision** by a second person. The database refuses the proposer.
4. **Mapping** from the recorded id to a canonical party, only for an approved decision that matches the proposal. Its id is the audit reference.

All four are append-only. One recorded id has at most one mapping. The target must be canonical at that moment and writers take turns, so no cycle can form. Person and company never mix.

**What a mapping does not do.** It moves no account, membership, authority, balance, contract or evidence. Accounts of a joined party get no party at all (`TRADING_PARTY_SUPERSEDED`) until somebody decides about their access. Financial reconciliation is a separate operation of the owning service.

**No route calls the writing functions.** They need the permissions of §7 and the operator token of D-161.

A wrong join cannot be undone by an edit. A correction procedure must exist before the first join (§10, item 9).

## 7. Permission matrix (proposal; nobody is granted anything)

| Action | Existing key | Fits? | Proposed new key |
|---|---|---|---|
| See foreign cases | `kyc:queue:view` | Its approved scope is Iranian and corporate cases | Extend its scope, or `kyc:foreign:view` |
| Return a foreign case for correction | `kyc:preliminary:review` | Same | Extend its scope |
| Decide a foreign identity case | `kyc:decide` | `rbac.md` calls it compatible; the procedure is open | None |
| Decide a foreign mobile number | None (D-124) | – | `kyc:foreign_mobile:decide` |
| Open a document image | None | No route shows documents | `kyc:document:view`, each view audited |
| Propose a resolution | None | – | `identity:resolution:propose` |
| Decide a resolution | None | – | `identity:resolution:decide`, never the same person |
| Prepare, approve an evidence policy | None | – | `identity:policy:prepare`, `identity:policy:approve` |

The names are suggestions. None is in the catalog. The singleton Super Admin receives none automatically, and with one operator no resolution or policy can be approved.

## 8. Work with the other areas

| Area | Agreement or request |
|---|---|
| Market and fees (Agent2) | Reads `trading-party-identity.md` §4 and §4.1. Uses the id as it is and joins nothing itself. Ledger entries stay unchanged |
| Notifications (Agent3) | Events for received, more information needed, approved, rejected. Payload: event id, case id, account id, kind and state. No name, document number, country, reason text or file link. The message asks the person to sign in |
| Files (Agent3) | Private bucket, encryption, quarantine until scanned, short-lived access after a permission check. Shared with the attachment infrastructure of D-148; not duplicated |
| User interface (Agent4) | Forms built from the registry; country picker with two-letter codes; Persian right-to-left and English; document numbers always left-to-right; states of §5; the existing design system |

## 9. Tests and evidence

Every result is from CI on PostgreSQL. The database behaviour is REAL; the persons, companies, documents and approvals are SIMULATED. **None of it is KYC or KYB acceptance.**

| Requirement | Test | Class |
|---|---|---|
| Generated, immutable party id | `trading-party.test.ts` | REAL database, SIMULATED data |
| Several identifiers, renewal, several nationalities, several registers | `trading-party.test.ts` | REAL database, SIMULATED data |
| Country, authority and digit normalization, look-alike letters | `trading-party.test.ts` | REAL database, SIMULATED data |
| Similar companies stay separate; conflicting identifiers refused | `trading-party.test.ts` | REAL database, SIMULATED data |
| Draft, unapproved and retired policy accept nothing | `trading-party.test.ts` | REAL database, SIMULATED data |
| Concurrent creation; opposite joins at the same time; cycles | Both files | REAL database, SIMULATED data |
| Resolution by one person, or without approval or evidence, refused | `identity-resolution.test.ts` | REAL database, SIMULATED data |
| Parties, evidence and accounts unchanged by a join; no access moves | `identity-resolution.test.ts` | REAL database, SIMULATED data |
| Several representatives of one party | `trading-party.test.ts` | REAL database, SIMULATED data |
| No identifier in the context answer; no hint to an applicant | `trading-party.test.ts` | REAL database, SIMULATED data |
| Iranian registry answers | `trading-party.test.ts`, `kyc-journey.test.ts` | MOCK provider |
| Ledger unchanged by a mapping | Agent2, PR #44 | NOT TESTED here |
| Persian and English forms for foreign evidence | – | NOT TESTED: forms do not exist |
| Resolution through an Admin session and permission | – | NOT TESTED: no route |
| Document storage, scanning and access | – | BLOCKED: infrastructure missing |
| Foreign provider, real documents | – | BLOCKED: no provider or policy |

## 10. Owner decision matrix

| # | Decision | Recommendation | Until then |
|---|---|---|---|
| 1 | Accepted countries for identity | Start with a short named list | None accepted |
| 2 | Accepted personal documents | Passport only at first; residence identifier as support | None accepted |
| 3 | Company registers and authority codes | A named list per accepted jurisdiction | None accepted |
| 4 | Company documents per jurisdiction | Certificate or extract, plus signatory authority | None defined |
| 5 | Tax number and LEI | Support only; never mandatory | Refused |
| 6 | Reviewer permissions (§7) | Extend the two existing view and review keys; add the new ones | Foreign cases cannot be decided |
| 7 | Who proves that a renewed document belongs to the person | The reviewer, against the earlier document | No renewal |
| 8 | Effect of an expired document | Keep the party; pause participation after a period the owner sets | Date stored, no effect |
| 9 | Resolution procedure, correction of a wrong join, and access afterwards | Two persons; access decided separately; correction designed before the first join | No joins |
| 10 | Branches | Under the parent's party | Not accepted |
| 11 | Mergers, succession, dissolution | Separate procedure with legal advice | Not supported |
| 12 | Forged or withdrawn evidence | Append-only withdrawal by two persons; participation stops | Not supported |
| 13 | Beneficial owners: when, threshold, who sees them | Legal and compliance advice first | Not collected |
| 14 | Sanctions, country eligibility, compliance checks | Separate from identity | Nobody may participate |
| 15 | Retention of documents, identifiers and closed cases | Legal advice; the audit period does not cover them (`audit-log.md` §5) | No period is assumed |
| 16 | Return of a person whose account was closed (TP-5) | Same party after a new review | Refused |
| 17 | Mapping of existing records (TP-3) | Read-only count first | Not run |
