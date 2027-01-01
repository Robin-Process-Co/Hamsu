# First publication of the operational configuration: settings for owner review

Compiled 2026-12-25 from `origin/main` 76a0db2016ba56bc403234905c4949d4d16f548a. Decisions are cited by number (`Docs/documentation-governance.md`); line numbers of code and of CFG are those of that revision. Read-only review; nothing was run, and no live system was read.

**The registry holds 22 settings** (`services/config-service/src/config/registry.ts:45-204`).

**Status: for owner review.** This document approves, publishes and grants nothing.

**Proposed content of the first publication:** the 20 mandatory settings, with `fees.tariff_model` = `fixed`. The two Tiered settings keep their approved values and are proposed to be left out. `config-service` refuses the Tiered model at publication today, with or without them (`TIERED_NOT_AVAILABLE`, tested in `store.test.ts`).

**Outstanding for the owner:** nothing. The number of approvers per opportunity is settled by D-218: one independent approver, changeable by the Super Admin (D-200).

**Who publishes:** D-193 lets the Super Admin write, approve and publish alone. With that release the first publication needs no second person. The findings below were written before it.

## How to read the table

Short references:

| Short form | File |
|---|---|
| CFG:N | `Docs/proposals/CFG-operational-configuration.md`, line N |
| reg:N | `services/config-service/src/config/registry.ts`, line N |
| opp/ | `services/opportunity-service/src/` |
| comp/ | `services/competition-service/src/` |

These answers are the same for all 22 settings:

- **Permission (column "Perm." = P).** Draft, edit, submit, withdraw: `config:manage`. Approve or reject: `config:approve`, by someone who neither wrote nor edited the draft, or by the Super Admin (D-193). Publish: `config:publish`. Seeing the screen: `config:view`. No key implies another. Sources: D-154, D-153 item 8, `admin/src/lib/config-admin-policy.ts:22-24,48-51`.
- **Place in the Admin Panel.** System Configuration → Operational configuration (`/system/configuration`), for all 22 settings.
- **Workflow.** Super Admin: alone, marked as self-approved. Others: independent approval until the Super Admin sets another workflow (D-193, D-199, TD-007, TD-010; `rbac.md` §12.2). The part for the Super Admin is implemented, other workflows are not.
- **Default = none.** No service contains a fallback value. The registry only repeats the documented value so that the screen can fill a draft with it (D-153 item 6; `opp/infra/config.ts:11-13`; `comp/infra/config.ts:11-12`).
- **Names.** The Persian and English setting names come from the registry (`labelFa`, `labelEn`), which the screen displays (`ConfigScreen.tsx:792`). The locale file `admin/src/lib/config-i18n.ts` holds the other screen texts, not the setting names. No name is missing.
- **When a change takes effect.** A consumer applies a new version on the `config.published` event, at start, or at the 60-second reconciliation (D-157). The timing column states what happens to objects that already exist.
- **Implemented = yes** means that code for the setting exists on `main`. It does not mean deployed or accepted.
- **Admin screen = yes** means that the "پیکربندی عملیاتی" page (`/system/configuration`) lists the setting and can draft it. The page builds its list from the registry (`ConfigScreen.tsx:262-300`).
- **MANDATORY** means that some implemented command is refused, or stays pending, without the setting. OPTIONAL means that nothing in the first version needs it.

## Settings

| Key | Domain | Persian name | English name | Purpose | Approved value (record, line) | Proposed value | Default | Type | Unit | Min / max | Validation and dependencies | Takes effect; what keeps the old version | Perm. | Used by | While unpublished | Implemented? | Admin screen? | Mark |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `publishing.min_start_lead_hours` (reg:47) | publishing | حداقل فاصله تا شروع رقابت | Minimum lead time before start | Shortest time between submission of a draft and the start of its competition | **4** (D-052; rule D-022) | none | none | decimal | hours | 0 / none | Number | Next submission or approval. An opportunity pending approval is checked against the value in force at approval. Published ones are not rechecked | P | `opp/opportunity/drafts.ts:294`; `opp/opportunity/review.ts:81` | Submission and approval refused | yes (global only; see contradiction 6) | yes | APPROVED, MANDATORY |
| `publishing.daily_limit` (reg:53) | publishing | سقف انتشار روزانه برای هر برگزارکننده | Daily publication limit per organizer | How many opportunities one organizer may publish per platform day. Remainders do not count | **5** (D-051; rule D-020) | none | none | integer | count | 0 / none | Whole number. Needs `publishing.platform_timezone` in the same version. 0 stops all ordinary publication | Next publication, today's count included. Published opportunities unchanged | P | `opp/opportunity/review.ts:36` | Final approval refused | yes | yes | APPROVED, MANDATORY |
| `publishing.required_approver_count` (reg:60) | publishing | تعداد تأییدکنندهٔ لازم برای انتشار | Required publication approvers | How many different approvers an opportunity needs before it is published | **1** (D-218; configurable, D-200). The registry lists no decision for it yet | none | none | integer | count | 1 / none | Whole number | Next approval. For an opportunity pending approval, approvals already given count toward the number then in force | P | `opp/opportunity/review.ts:80` | Approval refused | yes (one global number; see contradiction 6) | yes | APPROVED, MANDATORY |
| `publishing.currency_allowlist` (reg:66) | publishing | ارزهای مجاز معامله | Enabled transaction currencies | Currencies an organizer may choose | **IRR only** (D-158 item 1; rule D-036) | none | none | list of codes | none | `IRR` must be present and is the only entry accepted | Three-letter codes, no repeats | Next draft creation, currency edit or submission. Published opportunities keep their currency (D-016) | P | `opp/opportunity/drafts.ts:140` (called at 160, 200, 292) | Creating a draft, changing its currency and submitting it refused | yes | yes | APPROVED, MANDATORY |
| `publishing.platform_timezone` (reg:74) | publishing | منطقهٔ زمانی کاری سکو | Platform business time zone | Defines the calendar day for the daily limit | **Asia/Tehran** (D-158 item 2) | none | none | text | none | 1 to 100 characters | A valid IANA time zone | Next publication. Counts already stored keep their day | P | `opp/opportunity/review.ts:37` | Final approval refused; the daily limit cannot be published | yes | yes | APPROVED, MANDATORY |
| `policy.min_duration_minutes` (reg:80) | publishing | حداقل مدت رقابت | Minimum competition duration | Shortest competition (end minus start) | **240** (D-158 item 5) | none | none | integer | minutes | 1 / none | Whole number. Needs the maximum in the same version; must not exceed it | Next submission. Submitted, published and active opportunities are not rechecked | P | `opp/opportunity/drafts.ts:307` | Submission refused | yes | yes | APPROVED, MANDATORY |
| `policy.max_duration_minutes` (reg:87) | publishing | حداکثر مدت رقابت | Maximum competition duration | Longest competition (end minus start) | **1,440** (D-158 item 5) | none | none | integer | minutes | 1 / none | Whole number. Needs the minimum in the same version; must not be below it | As above | P | `opp/opportunity/drafts.ts:308` | Submission refused | yes | yes | APPROVED, MANDATORY |
| `remainder.start_delay_minutes` (reg:94) | publishing | تأخیر شروع فرصت باقی‌مانده | Delay before a remainder opportunity starts | Time between creation of a remainder opportunity and its start | **60** (D-158 item 6) | none | none | integer | minutes | 0 / none | Whole number | Next remainder created. Existing remainders keep their start time | P | `opp/opportunity/lifecycle.ts:263` | The remainder is not created; the request is kept and retried | yes | yes | APPROVED, MANDATORY |
| `cancellation.self_cancel_penalty_points` (reg:100) | publishing | جریمهٔ لغو توسط برگزارکننده | Penalty for organizer self-cancellation | Points recorded each time an organizer cancels after publication | **−1** (D-050) | none | none | integer | points | none / none | Whole number; the sign is not checked | Next cancellation. Recorded penalties keep their value and version | P | `opp/opportunity/lifecycle.ts:69` | An organizer cannot cancel a published or active opportunity. Discarding a draft and cancellation by an administrator still work | yes | yes | APPROVED, MANDATORY |
| `competition.rule_version` (reg:106) | competition | شناسهٔ نسخهٔ قواعد رقابت | Competition rules version | Names the rules a competition runs under | **competition-v1** (D-158 item 3; lock D-069) | none | none | text | none | 1 to 100 characters | Not empty | Recorded at publication, then locked at the start with the version in force at that moment. Active opportunities keep theirs | P | `opp/opportunity/review.ts:130`; `opp/opportunity/lifecycle.ts:135,268` | Final approval, activation and remainder creation cannot complete | yes | yes | APPROVED, MANDATORY |
| `autobid.default_interval_seconds` (reg:112) | competition | فاصلهٔ پیش‌فرض بررسی پیشنهاد خودکار | Default automatic-bid checking interval | Interval used when the participant states none | **120** (D-158 item 4; `Docs/competition-rules.md:332`) | none | none | integer | seconds | 1 / none | Whole number; must not be below the minimum interval | Next time an instruction is set. Existing instructions keep the interval stored with them | P | `comp/competition/autobid.ts:75`; shown through `comp/competition/queries.ts:92` | An instruction without a stated interval is refused | yes | yes | APPROVED, MANDATORY |
| `autobid.min_interval_seconds` (reg:118) | competition | حداقل فاصلهٔ بررسی پیشنهاد خودکار | Minimum automatic-bid checking interval | Shortest interval a participant may choose | **60** (D-158 item 4) | none | none | integer | seconds | 1 / none | Whole number. Needs the default interval in the same version | As above | P | `comp/competition/autobid.ts:87`; shown through `comp/competition/queries.ts:93` | Every automatic-bid instruction is refused | yes | yes | APPROVED, MANDATORY |
| `allocation.response_deadline_hours` (reg:125) | allocation | مهلت پاسخ به انتخاب | Deadline to answer a selection | Time a selected party has to confirm | **24** (D-038) | none | none | decimal | hours | above 0 / none | Greater than zero | Next publication. Every published opportunity keeps the value copied at its publication (D-155) | P | `opp/opportunity/fee-conditions.ts:56`; the copy is used at `comp/competition/closure.ts:62` | Final approval refused; remainder waits | yes (global only; see contradiction 6) | yes | APPROVED, MANDATORY |
| `allocation.signature_deadline_hours` (reg:131) | allocation | مهلت تکمیل امضا | Deadline to complete the signature | Time to sign after confirmation | **24** (D-038) | none | none | decimal | hours | above 0 / none | Greater than zero | As above | P | `opp/opportunity/fee-conditions.ts:57`; the copy is used at `comp/competition/closure.ts:555` | As above | yes (global only; see contradiction 6) | yes | APPROVED, MANDATORY |
| `fees.tariff_model` (reg:137) | fees | مدل فعال تعرفه | Active tariff model | Selects Fixed or Tiered for the whole platform | **fixed** (D-048) | none | none | choice | none | `fixed` or `tiered` | `fixed` needs the fixed percentage. `tiered` is refused at publication today (reg:300, 323) | Next publication. Published opportunities and issued invoices keep theirs (D-155) | P | `opp/opportunity/fee-conditions.ts:52`; the copy is used at `comp/competition/closure.ts:59` | Final approval refused; remainder waits; the fixed percentage cannot be published | Fixed: yes. Tiered: no, it is locked | yes | APPROVED, MANDATORY |
| `fees.fixed_percent` (reg:143) | fees | درصد کارمزد ثابت | Fixed fee percentage | Fee of each side, as a percentage of the allocation's fee basis | **1.0** (D-046; rule D-042) | none | none | decimal | percent | 0 / 100 | Needs the tariff model in the same version | As above | P | `opp/opportunity/fee-conditions.ts:70`; the copy is used at `comp/competition/closure.ts:60` | `fixed` cannot be published, so final approval is refused | yes | yes | APPROVED, MANDATORY |
| `fees.tiered_window_days` (reg:152) | fees | تعرفهٔ پلکانی: بازهٔ محاسبهٔ حجم | Tiered tariff: volume window | Number of complete Tehran days over which settled volume is counted | **30**, as the initial default for a draft (D-166 item 3; D-170 item 1) | none | none | integer | days | 1 / none | Whole number | Only when Tiered is selected; then copied at publication like the other fee conditions | P | `opp/opportunity/fee-conditions.ts:76` | Nothing under Fixed. Tiered cannot be selected | Setting: yes. Volume calculation: no | yes | APPROVED, OPTIONAL |
| `fees.tiered_schedule` (reg:164) | fees | تعرفهٔ پلکانی: پله‌های حجم و نرخ‌ها | Tiered tariff: volume tiers and rates | Volume tiers in IRR and the rate of each | **Up to 100,000,000,000: 1.0%. Up to 500,000,000,000: 0.8%. Up to 1,000,000,000,000: 0.6%. Above: 0.4%**, as the initial default for a draft (D-170 item 1). See contradiction 2 | none | none | list of tiers | IRR and percent | 2 to 20 tiers; rates 0 to 100 | Whole-IRR bounds that rise; the last tier has no bound. Needs the window in the same version | As above | P | `opp/opportunity/fee-conditions.ts:75` | Nothing under Fixed. Tiered cannot be selected | Setting: yes. Volume calculation: no | yes | APPROVED, OPTIONAL |
| `documents.max_file_bytes` (reg:180) | documents | حداکثر حجم هر پیوست | Largest single attachment | Size limit of one file | **10,485,760** (10 MB; D-156 item 1; D-148 item 2) | none | none | integer | bytes | 1 / none in the registry | Whole number. The upload route itself carries at most 12,582,912 bytes (`opp/http/documents.controller.ts:27`), so a larger published value would have no effect above that | Next upload. Stored files unchanged | P | `opp/documents/documents.ts:134,227` | Every upload refused | yes | yes | APPROVED, MANDATORY |
| `documents.max_total_bytes` (reg:186) | documents | حداکثر مجموع پیوست‌های برگزارکننده | Largest total of organizer attachments | Total size of an organizer's files on one opportunity | **52,428,800** (50 MB; D-156 item 1; D-148 item 2) | none | none | integer | bytes | 1 / none | Whole number. Not compared with the single-file limit | Next upload. Stored files unchanged | P | `opp/documents/documents.ts:136,228` | Organizer uploads refused | yes | yes | APPROVED, MANDATORY |
| `documents.max_participant_total_bytes` (reg:192) | documents | حداکثر مجموع مدارک هر شرکت‌کننده | Largest total of one participant's evidence | Total size of one participant's files on one opportunity | **52,428,800** (50 MB; D-156 item 1; D-148 item 2) | none | none | integer | bytes | 1 / none | As above | Next upload. Stored files unchanged | P | `opp/documents/documents.ts:136,228` | Participant uploads refused | yes | yes | APPROVED, MANDATORY |
| `documents.download_url_ttl_seconds` (reg:198) | documents | مدت اعتبار پیوند دریافت | Lifetime of a signed download link | How long a download link works | **300** (D-156 item 1; D-148 item 2) | none | none | integer | seconds | 1 / none | Whole number | Next link. Links already issued keep their expiry time | P | `opp/documents/documents.ts:268` | Users of the Main application cannot obtain a download link | yes | yes | APPROVED, MANDATORY |

## Totals per mark

| Mark | Mandatory | Optional | Total |
|---|---|---|---|
| APPROVED | 20 | 2 | 22 |
| PROPOSED | 0 | 0 | 0 |
| DELEGATED TECHNICAL | 0 | 0 | 0 |
| OPEN BUSINESS | 0 | 0 | 0 |
| **Total** | **20** | **2** | **22** |

- No setting is delegated: no document hands any of these 22 values to a technical owner.
- No setting is without a value. The question of D-186 item 3, how one administrator can publish, is answered by D-193.

## What the first publication cannot do without, and why

The service that stores the configuration accepts a smaller first version, as long as dependencies are met. The code of the consumers sets the real minimum.

| Goal | Settings needed | Reason in the code |
|---|---|---|
| Create and submit an opportunity | currency list, minimum lead time, minimum and maximum duration | `drafts.ts:140, 294, 307, 308` |
| Approve and publish it | approver count, minimum lead time, daily limit, time zone, tariff model, fixed percentage, both deadlines, rules version | `review.ts:36-37, 80-81, 129-130`; `fee-conditions.ts:52-73` |
| Start the competition | rules version | `lifecycle.ts:135` |
| Automatic bidding | default and minimum interval | `autobid.ts:75, 87` |
| Organizer cancellation after publication | penalty points | `lifecycle.ts:69` |
| Remainder opportunity | start delay, rules version, all fee conditions above | `lifecycle.ts:263-270` |
| Attach and download documents | the four document settings | `documents.ts:134-137, 268` |

These are the 20 mandatory settings. The two services list 19 of them as required (`opp/http/config-sync.controller.ts:12-19`; `comp/http/config-sync.controller.ts:12-14`). The twentieth, `fees.fixed_percent`, is not in those lists because it is needed only when the model is Fixed, which is the approved model.

Changed later: no commitment is signed (Decisions D-288, D-314), so `allocation.signature_deadline_hours` is no longer required by `opportunity-service` and is not copied into the fee conditions of a newly published opportunity. The setting stays in the registry, a published value is kept and has no effect, and fee conditions bound earlier keep the field they were stored with. The two services therefore list 18 settings as required.

Added later and not one of the 20: `fees.payment_deadline_hours` (decimal, hours, greater than zero; documented value **72**, D-033 with D-283 and D-289), the payment period of a fee debt counted from the establishment of the transaction. It is copied into the fee conditions of an opportunity at publication like the other deadlines (D-155). It is optional for now: an opportunity published without it announces no period, and no fee debt can then be recorded for its allocations; no period is assumed in its place. It has to be published before fee debts are recorded on a host.

Added later and not among the 20: `result_confirmation.review_limit_hours` (whole hours, 1 to 48; documented value **48**, D-323 item 6) and `result_confirmation.review_extension_max_hours` (whole hours, 1 to 24; documented value **24**, D-323 item 3), both read by `competition-service` (`comp/competition/confirmation-review.ts`). Nothing reads them while the result confirmation is closed. They have to be published before it is opened on a host: without the limit no silent allocation is suspended and the window-end job is tried again, and without the greatest extension every extension is refused. `competition-service` lists both as required.

These groups must be published together, or the publication is refused (`registry.ts:306-334`):

- daily limit with time zone
- minimum with maximum duration
- minimum with default automatic-bid interval
- tariff model `fixed` with the fixed percentage

The two Tiered settings can be included or left out. Including them activates nothing.

## What stays refused until then

**`opportunity-service`**

- Creating a draft, changing its currency, and submitting it.
- Approving an opportunity for publication. Rejecting one still works.
- Starting a published competition. The job stays pending.
- Creating a remainder opportunity. The request stays pending.
- Cancellation by the organizer after publication.
- Uploading a document, and obtaining a download link in the Main application.

**`competition-service`**

- Setting or changing an automatic-bid instruction.
- Its other commands do not read configuration directly. Without a published opportunity there is no new competition for them to act on.

Apart from missing values, publication and activation are also refused while `opportunity-service` has never synchronized, or has not synchronized for 900 seconds (D-157; `opp/infra/config-sync.ts:244-262`).

A missing first publication does not block deployment of finished screens and services, and functions that are disabled must not be reported as operational (D-186 item 5).

## Contradictions

1. **Approver count.** `Docs/admin-panel.md:77` says the administrative default is one approver, and CFG:72 lists 1 under "values already approved". `Docs/rbac.md` §3.3 did not adopt that default. **Settled by D-218:** one independent approver, never the organizer. It is a value to publish, not a fallback: without a published value approval is refused. The registry still names no decision (reg:60-64). Eligible roles, stages and versions of the workflow (D-200, TD-011) are not built; today one global number exists, and a change of it applies to pending approvals at once, which TD-011 replaces.
2. **Tier limits.** D-046 gives 5, 15 and 50 billion IRR; D-170 gives 100, 500 and 1,000 billion IRR. The rates are the same. D-170 is later and the registry follows it, but it names only D-159 as amended. **Corrected in the documents:** `Docs/fees-invoices-payment.md` §3, `Docs/admin-panel.md`, `Docs/glossary.md` and `Docs/prd-mvp.md` now show the D-170 limits; the Decision Log entry of D-046 carries an amendment note. This does not affect a first version with the Fixed tariff.
3. **Switching to Tiered.** D-048 says an administrator may switch to Tiered "at any time". The registry refuses it until the settled-volume records exist and are accepted (reg:300, 323; CFG:205).
4. **Tiered settings and the first version.** CFG:242 says the Tiered settings have no documented value and are not part of the first version. D-170 item 4, CFG:254 and the registry (reg:155, 169-177) give them documented values.
5. **Longest automatic-bid interval.** D-158 item 4 says there is no maximum. The API refuses more than 86,400 seconds (`comp/http/dto.ts:60`).
6. **Different values per category.** D-022, D-052 and D-038 allow the lead time and the two deadlines to differ per category, and `Docs/opportunity-publishing.md:323` allows the approver count to differ per opportunity or category. The registry holds one global value of each. CFG:107 records this for D-022 and D-038 only.
7. **Super Admin and the `config:*` keys.** D-154 item 3, `Docs/rbac.md:1065` and CFG:43 say the Super Admin holds none of these keys. D-186 item 1 supersedes this for approved keys. The code on `main` still follows the older rule: the keys are not among the Super Admin's defaults and a self-grant is refused (`admin/src/lib/admin-rbac.ts:76-91, 353`).
8. **Size of the first draft set.** CFG:45 tells the operator to draft the settings of CFG §5.1, which lists 13. The 7 values that D-158 added are also mandatory.
9. **Decision references in the registry.** `autobid.default_interval_seconds` cites D-004 (reg:114), which sets the scheduling rule but no number. The number is approved in D-158 item 4. The value itself is not in dispute.

## Approved values that have no setting in the registry

The first publication cannot carry these. They are listed so that they are not taken for missing rows.

| Value | Source | State |
|---|---|---|
| Organizer cancellation threshold: 3 | D-049 | Not in the registry |
| Cooling-off after an administrative role: 24 hours | D-056 amendment | Not in the registry |
| Support tickets: automatic closure after 72 hours, reopening within 7 days | `Docs/implementation-readiness.md` | Not in the registry |
| Quantity tolerance: none | D-158 item 7 | No setting, by decision |

## What could not be verified

- Whether these services, the Admin page or the configuration credentials are deployed and working. No host was read.
- Whether any version has already been published, or any draft exists. The databases were not read.
- Whether two real operators with the needed keys exist.
- Whether the tests pass. They were read in part and not run.
- How the page looks and behaves in a browser. "Available in the Admin screen" comes from reading the code.
- Whether opportunities published before the fee-condition rule exist. CFG:199 says they must be counted before deployment, because their allocation would be held.
