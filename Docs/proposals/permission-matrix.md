# Permission matrix (D-185, D-189 to D-193, D-198 to D-200, D-204 to D-206)

**Status: reference for the registry, draft.** This document registers nothing, grants nothing and activates nothing. Runtime authority comes only from the code catalog, never from this text.

Compiled 2026-12-25 from `main` 76a0db2, the finance work (PR #44), communication and support (PRs #46, #68, #69) and trading party identity (PR #45, merged since). The enforcement columns were read in the code; tests were not run again for this document. D-173 and D-179 are recorded in the documents of PRs #46 and #44, D-185 to D-193 in PR #65.

| Part | Content | Permissions |
|---|---|---|
| A | Approved and registered on `main` | 23 |
| B | Approved operation, not registered on `main` yet | 34, and 8 of later decisions |
| C | **Not approved** | 7 |

## How to read it

- **Needs also** is the right without which the operation cannot be used in practice. It is shown in the preview of a role and never given automatically.
- **Who may hold it.** The Super Admin has every approved right without a grant (D-189); the code does so today only where the column says "yes". "Delegable" means that the Super Admin may put the right into a role. Suggested roles are suggestions; roles are made in the Panel (D-190, `rbac.md` §12.1).
- **Backend check** names where a request is refused without the permission. "Admin and X" means that the Admin backend checks the operator's present right and service X checks the permission again, together with the identity of the operator.
- **Deployed** refers to `main` 76a0db2. "Refused" means that the function is there and refuses everyone.
- **Origin:** "earlier decision" was approved under this name; "derived" names an operation that was already approved (D-191 item 2); "new authority" needs the owner.
- No permission follows from another one, from a role title or from a wildcard.
- The Super Admin never trades. A person never approves their own work. The one exception is the Super Admin in administrative configuration and content (D-193, D-199), which the audit marks as self-approval. Approvals of all modules use one shared component (TD-010, `rbac.md` §12.2).

## A. Approved and registered

### Settings of external services

| Key | Persian name | English name | Operation | Resource scope | Sensitivity |
|---|---|---|---|---|---|
| `smtp:manage` | مدیریت تنظیمات ایمیل | Manage e-mail settings | Connection settings of e-mail; replace the password, write-only; test message | one platform setting; password never shown | secret, write-only |
| `finnotech:manage` | مدیریت تنظیمات فینوتک | Manage Finnotech settings | Settings and credentials of Finnotech, write-only | one platform setting; credentials never shown | secret, write-only |
| `registration_email_delivery:view` | مشاهدهٔ گزارش ارسال ایمیل | View e-mail delivery report | Read the delivery report of registration e-mails | all attempts of 180 days, with recipient address | personal |

| Key | Needs also | Who may hold it | Super Admin in code today | Business restriction | Second person | Backend check | Screen | Registered | Built | Deployed | Tested | Origin and record |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `smtp:manage` | none | delegable; suggested: Technical administrator | yes | independent of the delivery report | no | Admin | yes | yes | yes | yes | yes | earlier decision; D-128, D-129 |
| `finnotech:manage` | none | delegable; suggested: Technical administrator | yes | none recorded | no | Admin | yes | yes | yes | yes | yes | earlier decision; D-139 |
| `registration_email_delivery:view` | none | delegable; suggested: Support lead | yes | never shows codes | no | Admin | yes | yes | yes | yes | yes | earlier decision; D-133 |

### Identity and verification

| Key | Persian name | English name | Operation | Resource scope | Sensitivity |
|---|---|---|---|---|---|
| `identity:users:view` | مشاهدهٔ کاربران | View users | Read the directory of users | all users; masked identifiers | personal, masked |
| `identity:organizations:view` | مشاهدهٔ شرکت‌ها | View organizations | Read the directory of organizations | all organizations | personal, masked |
| `kyc:queue:view` | مشاهدهٔ پرونده‌های احراز هویت | View verification cases | Read verification queues and cases | all cases | personal |
| `kyc:preliminary:review` | بررسی اولیهٔ پرونده‌ها | Preliminary case review | Request missing information | one case | personal |
| `kyc:decide` | تصمیم نهایی احراز هویت | Final verification decision | Final decision on a case | one case | personal |
| `organizer:clear_under_review` | خروج برگزارکننده از حالت بررسی | Clear organizer review state | End the "under review" state of an organizer | one organizer | internal |
| `organizer:reset_self_cancel_count` | بازنشانی شمار لغو برگزارکننده | Reset self-cancel count | Reset the count of self-cancellations | one organizer | internal |

| Key | Needs also | Who may hold it | Super Admin in code today | Business restriction | Second person | Backend check | Screen | Registered | Built | Deployed | Tested | Origin and record |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `identity:users:view` | none | delegable; suggested: KYC reviewer, Support lead | yes | read only | no | Admin | yes | yes | yes | yes | yes | earlier decision; D-142 |
| `identity:organizations:view` | none | delegable; suggested: KYC reviewer | yes | read only | no | Admin | yes | yes | yes | yes | yes | earlier decision; D-142 |
| `kyc:queue:view` | none | delegable; suggested: KYC reviewer | yes | decides nothing | no | Admin | yes | yes | yes | yes | yes | earlier decision; D-144 amendment |
| `kyc:preliminary:review` | `kyc:queue:view` | delegable; suggested: KYC reviewer | yes | does not include the final decision | no | Admin and identity | yes | yes | yes | yes | yes | earlier decision; D-144 amendment |
| `kyc:decide` | `kyc:queue:view` | delegable; suggested: KYC decision maker | yes | D-056: no decision on one's own trading party | no | Admin and identity | yes | yes | yes | yes | yes | earlier decision; D-076, D-141 |
| `organizer:clear_under_review` | none | delegable | yes | justification required; neither right includes the other | no | none | no | yes | no | no | no | earlier decision; D-079 |
| `organizer:reset_self_cancel_count` | none | delegable | yes | justification required; neither right includes the other | no | none | no | yes | no | no | no | earlier decision; D-081 |

### Marketplace

| Key | Persian name | English name | Operation | Resource scope | Sensitivity |
|---|---|---|---|---|---|
| `opportunity:cancel` | لغو فرصت | Cancel an opportunity | Cancel an opportunity, with a reason | any organizer's opportunity | internal |
| `catalog:view` | مشاهدهٔ کاتالوگ محصول | View catalog | Read the catalog and its history | reference data | internal |
| `catalog:manage` | مدیریت کاتالوگ محصول | Edit catalog | Edit categories, products and template drafts | reference data | internal |
| `catalog:publish` | انتشار قالب مشخصات فنی | Publish template | Publish a template version | one template version | internal |
| `opportunity_document:review` | بررسی اسناد فرصت | Review organizer documents | Read and approve or reject organizer documents | organizer documents of one opportunity | confidential |

| Key | Needs also | Who may hold it | Super Admin in code today | Business restriction | Second person | Backend check | Screen | Registered | Built | Deployed | Tested | Origin and record |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `opportunity:cancel` | none | delegable; suggested: Marketplace officer | yes | reason required | no | Admin and opportunity | yes | yes | yes | yes | yes | earlier decision; D-075 |
| `catalog:view` | none | delegable; suggested: Catalog editor, Catalog publisher | no | read only | no | Admin and opportunity | yes | yes | yes | yes | yes | earlier decision; D-149 |
| `catalog:manage` | `catalog:view` | delegable; suggested: Catalog editor | no | none beyond D-150 | no | Admin and opportunity | yes | yes | yes | yes | yes | earlier decision; D-149 |
| `catalog:publish` | `catalog:view` | delegable; suggested: Catalog publisher | no | nobody publishes a draft they created or edited, except the Super Admin (D-199) | as the workflow says (TD-007: until it is set, not the author); Super Admin: no (D-199) | Admin and opportunity | yes | yes | yes | yes | yes | earlier decision; D-149, D-150 |
| `opportunity_document:review` | none | delegable; suggested: Marketplace officer | no | participant evidence is not included, see part D | no | Admin and opportunity | yes | yes | yes | yes | yes | earlier decision; D-149 |

### Operational configuration

| Key | Persian name | English name | Operation | Resource scope | Sensitivity |
|---|---|---|---|---|---|
| `config:view` | مشاهدهٔ پیکربندی عملیاتی | View configuration | Read settings, drafts, versions and history | all settings | internal |
| `config:manage` | تهیهٔ پیش‌نویس پیکربندی | Draft configuration | Write, submit and withdraw drafts | all settings | financial effect |
| `config:approve` | تأیید پیش‌نویس پیکربندی | Approve configuration | Approve or reject a draft | one draft | financial effect |
| `config:publish` | انتشار پیکربندی | Publish configuration | Publish approved drafts as a version | one version | financial effect |

| Key | Needs also | Who may hold it | Super Admin in code today | Business restriction | Second person | Backend check | Screen | Registered | Built | Deployed | Tested | Origin and record |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `config:view` | none | delegable; suggested: Configuration author, approver, publisher | no | read only | no | Admin and config | yes | yes | yes | yes | yes | earlier decision; D-154 |
| `config:manage` | `config:view` | delegable; suggested: Configuration author | no | cannot approve own draft (D-153) | no | Admin; config validates | yes | yes | yes | yes | yes | earlier decision; D-154 |
| `config:approve` | `config:view` | delegable; suggested: Configuration approver | no | own draft: only the Super Admin (D-193, D-199) | ordinary administrators: yes, not the author, unless the workflow says otherwise; Super Admin: no (D-193) | Admin | yes | yes | yes | yes | yes | earlier decision; D-154 |
| `config:publish` | `config:view` | delegable; suggested: Configuration publisher | no | needs a valid approval; the workflow says whether the publisher must be a third person | as the workflow says; Super Admin: no (D-193) | Admin and config | yes | yes | yes | yes | yes | earlier decision; D-154 |

### Finance and audit

| Key | Persian name | English name | Operation | Resource scope | Sensitivity |
|---|---|---|---|---|---|
| `payment:confirm` | تأیید پرداخت | Confirm a payment | Confirm a received fee payment | one invoice | financial |
| `fx:resolve_hold` | رفع توقف ارزی | Resolve a currency hold | Resolve a currency hold | one held valuation | financial |
| `audit:view` | مشاهدهٔ سوابق ممیزی | View audit records | Read audit data | selected histories today; no audit browser | personal |
| `audit:export` | خروجی سوابق ممیزی | Export audit records | Export audit data | to be defined with the function | personal |

| Key | Needs also | Who may hold it | Super Admin in code today | Business restriction | Second person | Backend check | Screen | Registered | Built | Deployed | Tested | Origin and record |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `payment:confirm` | none | delegable; suggested: Finance officer | no | withdrawal has no key: singleton Super Admin only | no; never one's own payment | none yet | no | yes | no | no | no | earlier decision; D-005 |
| `fx:resolve_hold` | none | Super Admin only | yes | singleton Super Admin only | no | none | no | yes | no | no | no | earlier decision; D-078 |
| `audit:view` | none | delegable; suggested: Auditor | yes | read only | no | Admin, in part | in part | yes | in part | in part | in part | earlier decision; D-071 |
| `audit:export` | `audit:view` | delegable; suggested: Auditor | yes | independent of reading | no | none | no | yes | no | no | no | earlier decision; D-071 |

## B. Approved operation, not registered on `main` yet

### Communication and support

| Key | Persian name | English name | Operation | Resource scope | Sensitivity |
|---|---|---|---|---|---|
| `communications:view` | دیدن ارتباطات | View communications | Read incidents, recipients, routes, templates, providers | all; contacts masked | personal, masked |
| `communications:recipients_manage` | مدیریت گیرندگان | Manage recipients | Manage contacts and groups | organizational contacts; full value never returned | personal |
| `communications:templates_manage` | نگارش قالب‌ها | Write templates | Write template drafts | templates | internal |
| `communications:templates_publish` | انتشار قالب‌ها | Publish templates | Publish a template | one revision | internal |
| `communications:channels_manage` | مدیریت مسیر کانال‌ها | Manage channels | Routes, provider selection, sender, balance | platform routes | internal |
| `communications:delivery_view` | دیدن پایش تحویل | View delivery | Read delivery records | masked recipients | personal, masked |
| `communications:delivery_retry` | ارسال دوباره | Send again | Send again by hand | none today | personal |
| `support:view` | دیدن تیکت‌ها | View tickets | Read assigned tickets | tickets assigned to the operator | personal |
| `support:handle` | رسیدگی به تیکت‌ها | Handle tickets | Answer and change status | assigned tickets | personal |
| `support:assign` | ارجاع تیکت‌ها | Assign tickets | Assign tickets | unassigned tickets: reference, status and targets only | internal |
| `support:classify` | تعیین اولویت و دستهٔ تیکت | Classify tickets | Set priority and category of a ticket | tickets | internal |
| `support_policy:view` | دیدن سیاست پشتیبانی | View support policy | Read the active policy and drafts | policy versions | internal |
| `support_policy:manage` | نگارش سیاست پشتیبانی | Draft support policy | Write policy drafts | policy versions | internal |
| `support_policy:publish` | انتشار سیاست پشتیبانی | Publish support policy | Publish a policy draft | one policy version | internal |
| `support:reports_view` | دیدن گزارش پشتیبانی | View support totals | Read totals | numbers only | internal |
| `sms_provider:manage` | مدیریت اتصال سرویس پیامک | Manage SMS provider account | Replace provider credentials, write-only; connection and account settings | one provider; secrets never readable | secret, write-only |

| Key | Needs also | Who may hold it | Super Admin in code today | Business restriction | Second person | Backend check | Screen | Registered | Built | Deployed | Tested | Origin and record |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `communications:view` | none | delegable; suggested: Communications manager | no | read only | no | Admin and notification | yes | draft PR | yes | no | yes | earlier decision; D-173 |
| `communications:recipients_manage` | `communications:view` | delegable; suggested: Communications manager | no | single-use confirmation of the operator | no | Admin and notification | yes | draft PR | yes | no | yes | earlier decision; D-173 |
| `communications:templates_manage` | `communications:view` | delegable; suggested: Template author | no | none | no | Admin and notification | yes | draft PR | yes | no | yes | earlier decision; D-173 |
| `communications:templates_publish` | `communications:view` | delegable; suggested: Template publisher | no | never a revision one has written, except the Super Admin (D-199) | as the workflow says (TD-007: until it is set, not the author); Super Admin: no (D-199) | Admin and notification | yes | draft PR | yes | no | yes | earlier decision; D-173 |
| `communications:channels_manage` | `communications:view` | delegable; suggested: Technical administrator | no | does not include provider credentials | no | Admin and notification | yes | draft PR | yes | no | yes | earlier decision; D-173 |
| `communications:delivery_view` | none | delegable; suggested: Communications manager, Support lead | no | read only | no | Admin and notification | yes | draft PR | yes | no | yes | earlier decision; D-173 |
| `communications:delivery_retry` | `communications:delivery_view` | nobody | no | should not be grantable before that | no | always refused | yes | draft PR | no | no | refusal | earlier decision; D-173 |
| `support:view` | none | delegable; suggested: Support agent | no | assigned tickets only | no | Admin and notification | yes | draft PR | yes | no | yes | earlier decision; D-173 |
| `support:handle` | `support:view` | delegable; suggested: Support agent | no | assigned tickets only | no | Admin and notification | yes | draft PR | yes | no | yes | earlier decision; D-173 |
| `support:assign` | none | delegable; suggested: Support lead | no | none | no | Admin and notification | yes | draft PR | yes | no | yes | earlier decision; D-173 |
| `support:classify` | none | delegable; suggested: Support lead | no | none | no | Admin and notification (today under `support:manage`) | yes | no | to split | no | to split | derived from an approved operation; D-191, from D-173 |
| `support_policy:view` | none | delegable; suggested: Support lead | no | read only | no | Admin and notification (today under `support:manage`) | yes | no | to split | no | to split | derived from an approved operation; D-191, from D-173 |
| `support_policy:manage` | `support_policy:view` | delegable; suggested: Support lead | no | does not publish | no | Admin and notification (today under `support:manage`) | yes | no | to split | no | to split | derived from an approved operation; D-191, from D-173 |
| `support_policy:publish` | `support_policy:view` | delegable; suggested: second Support lead | no | never a draft one has written, except the Super Admin (D-199) | as the workflow says (TD-007: until it is set, not the author); Super Admin: no (D-199) | Admin and notification (today under `support:manage`) | yes | no | to split | no | to split | derived from an approved operation; D-191, from D-173 |
| `support:reports_view` | none | delegable; suggested: Support lead | no | no ticket content | no | Admin and notification | yes | draft PR | yes | no | yes | earlier decision; D-173 |
| `sms_provider:manage` | none | delegable; suggested: Technical administrator | no | separate from routes, default provider, sender and balance | no | none | no | no | no | no | no | derived from an approved operation; D-191 |

### Finance and competition

| Key | Persian name | English name | Operation | Resource scope | Sensitivity |
|---|---|---|---|---|---|
| `invoice:view` | مشاهدهٔ فاکتورها | View invoices | Read fee invoices | all invoices; confidential fields of D-179 excluded | financial |
| `payment_correction:view` | مشاهدهٔ اصلاح پرداخت‌ها | View payment corrections | Read corrections with reason and operator | all corrections | financial |
| `invoice:export` | خروجی فاکتورها | Export invoices | Export invoices | as `invoice:view`, with limits | financial |
| `payment_correction:export` | خروجی اصلاح پرداخت‌ها | Export payment corrections | Export corrections | as `payment_correction:view` | financial |
| `competition_hold:view` | مشاهدهٔ رقابت‌های متوقف | View held competitions | Read held competitions | held competitions | confidential |
| `competition:monitor` | نظارت بر رقابت‌ها | Monitor competitions | Watch active competitions: state, time left, permitted activity | active competitions, without identities or confidential data | internal |
| `result_confirmation:view` | مشاهدهٔ وضعیت تأیید نتیجه | View result confirmations | Read status, deadlines, remaining time and reasons | all allocations in confirmation | confidential |
| `result_confirmation:review` | بررسی تأیید نتیجهٔ معلق | Review a suspended result confirmation | Take a case into review and record the outcome note | allocations referred for review | confidential |
| `result_confirmation:extend` | تمدید مهلت تأیید نتیجه | Extend a result confirmation deadline | One extension with a reason | allocations in review | confidential |
| `result_confirmation:cancel` | بستن پروندهٔ تأیید نتیجه | Close a result confirmation case | Close a case without confirmation, disclosure, fee or penalty | allocations in review | confidential |
| `confirmation_disruption:report` | ثبت اختلال تأیید نتیجه | Report a confirmation disruption | Record a disruption with interval and evidence | platform and SMS disruptions | internal |
| `confirmation_disruption:validate` | تأیید اختلال ثبت‌شده | Validate a reported disruption | Validate a reported disruption | reported disruptions | internal |

| Key | Needs also | Who may hold it | Super Admin in code today | Business restriction | Second person | Backend check | Screen | Registered | Built | Deployed | Tested | Origin and record |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `invoice:view` | none | delegable; suggested: Finance officer, Auditor | no | read only | no | planned: contract | no | no | no | no | no | earlier decision; D-179, D-185 |
| `payment_correction:view` | none | delegable; suggested: Finance officer, Auditor | no | does not follow from `payment:confirm` | no | planned: contract | no | no | no | no | no | earlier decision; D-179, D-185 |
| `invoice:export` | `invoice:view` | delegable; suggested: Finance officer | no | mandatory date range; at most 10,000 rows; one export at a time per operator; time limit; formulas made harmless; no public storage; full audit record | no | none | no | no | no | no | no | earlier decision; D-192 |
| `payment_correction:export` | `payment_correction:view` | delegable; suggested: Finance officer | no | mandatory date range; at most 10,000 rows; one export at a time per operator; time limit; formulas made harmless; no public storage; full audit record | no | none | no | no | no | no | no | earlier decision; D-192 |
| `competition_hold:view` | none | delegable; suggested: Marketplace officer | no | no release or override | no | planned: competition | no | no | no | no | no | earlier decision; D-179, D-185 |
| `competition:monitor` | none | delegable; suggested: Marketplace supervisor | yes | read only, no intervention; D-056 | no | exact key | yes | yes | yes, without participant data | no | key, refusals, fields of the answer | earlier decision; D-192 |
| `result_confirmation:view` | none | delegable; no holder suggested | yes | read only | no | exact key in Admin and competition | yes | yes | yes | no | key, refusals, fields of the answer | second owner directive of 2026-12-30; D-323 |
| `result_confirmation:review` | none | delegable; no holder suggested | yes | never confirms for a party | no | exact key in Admin and competition | yes | yes | yes | no | key, refusals, fields of the answer | second owner directive of 2026-12-30; D-323 |
| `result_confirmation:extend` | none | delegable; no holder suggested | yes | once; at most 24 hours; inside the 48-hour limit | no | exact key in Admin and competition | yes | yes | yes | no | key, refusals, fields of the answer | second owner directive of 2026-12-30; D-323 |
| `result_confirmation:cancel` | none | delegable; no holder suggested | no | releases the winner; other allocations untouched | no | refused for everyone | no | awaiting | no | no | no | second owner directive of 2026-12-30; D-323 |
| `confirmation_disruption:report` | none | delegable; no holder suggested | yes | extends nothing by itself | no | exact key in Admin and notification-service | no | yes | yes (no screen) | no | record and refusals | second owner directive of 2026-12-30; D-325 |
| `confirmation_disruption:validate` | none | delegable; no holder suggested | yes | extension is the real overlap, counted once | yes: not the reporter; the Super Admin may confirm their own (D-356) | exact key in Admin and notification-service | no | yes | yes (no screen) | no | record and refusals | second owner directive of 2026-12-30; D-325 |

### Publication of opportunities

| Key | Persian name | English name | Operation | Resource scope | Sensitivity |
|---|---|---|---|---|---|
| `opportunity:review` | بررسی فرصت‌ها | Review opportunities | Supervise opportunities | all opportunities | internal |
| `opportunity:approve` | تأیید انتشار فرصت | Approve publication | Approve publication | one opportunity | internal |
| `opportunity:reject` | رد فرصت | Reject publication | Reject with a reason | one opportunity | internal |

| Key | Needs also | Who may hold it | Super Admin in code today | Business restriction | Second person | Backend check | Screen | Registered | Built | Deployed | Tested | Origin and record |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `opportunity:review` | none | delegable; suggested: Marketplace officer | yes | none | no | exact key | yes | yes | yes | no | key and refusals | derived from an approved operation; `opportunity-publishing.md`, D-191 |
| `opportunity:approve` | `opportunity:review` | delegable, closed (D-191; on the Iranian Test/Stage server the Super Admin only, D-362 item 1); suggested: Marketplace officer | no | D-018: never one's own (the operator's link to a person is no longer a software requirement, D-345) | yes, never one's own (D-018) | refused for everyone | yes | no | yes | yes, refused | rules and refusal | derived from an approved operation; `opportunity-publishing.md`, D-191 |
| `opportunity:reject` | `opportunity:review` | delegable, closed (D-191; on the Iranian Test/Stage server the Super Admin only, D-362 item 1); suggested: Marketplace officer | no | as approval | yes, never one's own (D-018) | refused for everyone | yes | no | yes | yes, refused | rules and refusal | derived from an approved operation; `opportunity-publishing.md`, D-191 |

### Identity support and operators

| Key | Persian name | English name | Operation | Resource scope | Sensitivity |
|---|---|---|---|---|---|
| `identity:account_email:replace` | تغییر ایمیل حساب | Replace account e-mail | Replace the e-mail of an account | one account | personal, security |
| `identity:registration:deactivate` | غیرفعال‌سازی ثبت‌نام ناتمام | Deactivate incomplete registration | Deactivate an incomplete registration | one registration | personal |
| `kyc:foreign_mobile:decide` | تصمیم دربارهٔ موبایل خارجی | Decide on foreign mobile | Decide on a foreign mobile number | one number | personal |
| `operator_coi:clear` | تأیید نبود تعارض منافع | Clear conflict of interest | Clear an operator after an independent check for conflicts of interest | one operator | personal |

| Key | Needs also | Who may hold it | Super Admin in code today | Business restriction | Second person | Backend check | Screen | Registered | Built | Deployed | Tested | Origin and record |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `identity:account_email:replace` | `identity:users:view` | delegable; suggested: KYC decision maker | no | after new verification of the identity, a security review and proof of the new address | no | none | no | no | no | no | no | derived from an approved operation; D-124, D-191 |
| `identity:registration:deactivate` | `identity:users:view` | delegable; suggested: Support lead | no | only when every condition of `user-registration-authentication.md` §10 is met | no | none | no | no | no | no | no | derived from an approved operation; D-124, D-191 |
| `kyc:foreign_mobile:decide` | `kyc:queue:view` | delegable; suggested: KYC decision maker | no | not needed in the MVP: foreign persons use Iranian numbers, international numbers are deferred (D-210) | no | none | no | no | no | no | no | derived from an approved operation; D-124, D-191 |
| `operator_coi:clear` | none | delegable; suggested: an independent person | no | never for oneself; ends no ban of D-056 | yes, never oneself | none | no | no | no | no | no | derived from an approved operation; D-056, D-165, D-191 |

### Backup and recovery

| Key | Persian name | English name | Operation | Resource scope | Sensitivity |
|---|---|---|---|---|---|
| `backup:view` | دیدن وضعیت پشتیبان | View backups | Read state and history of backups | all sets; no content, no key | security |
| `backup:run` | اجرای پشتیبان‌گیری | Run a backup | Request a backup now | one job | security |
| `backup:plan_manage` | مدیریت برنامهٔ پشتیبان | Manage backup plan | Change the schedule | one plan | security |
| `backup:destination_manage` | تغییر مقصد پشتیبان | Change backup destination | Change where copies are sent | one destination | security |
| `backup:restore` | بازیابی از پشتیبان | Restore a backup | Request a restore | one set | security |

| Key | Needs also | Who may hold it | Super Admin in code today | Business restriction | Second person | Backend check | Screen | Registered | Built | Deployed | Tested | Origin and record |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `backup:view` | none | delegable; suggested: Technical administrator | no | read only | no | none | no | no | no | no | no | derived from an approved operation; D-187, D-191 |
| `backup:run` | `backup:view` | delegable; suggested: Technical administrator | no | the host carries it out; no command or path comes from the Panel | no | none | no | no | no | no | no | derived from an approved operation; D-187, D-191 |
| `backup:plan_manage` | `backup:view` | delegable; suggested: Technical administrator | no | deletes nothing | no | none | no | no | no | no | no | derived from an approved operation; D-187, D-191 |
| `backup:destination_manage` | `backup:view` | Super Admin only | no | audited and reported at once; credentials write-only | no | none | no | no | no | no | no | derived from an approved operation; D-187, D-191 |
| `backup:restore` | `backup:view` | Super Admin only | no | into isolation only; an active restore cannot be turned on in the Panel | active restore: yes | none | no | no | no | no | no | derived from an approved operation; D-187, D-191 |

### Settled by decisions after D-193, not registered

Each is approved with its decision and registered with its function. None is available to anyone today, except `system_monitoring:view`, which the Super Admin holds since its first page.

| Key | Operation | Who may hold it | Origin |
|---|---|---|---|
| `system:maintenance` | Turn Maintenance Mode on and off | Super Admin only, never assignable | D-204, TD-014 |
| `financial:invoice_issuance` | Turn the issuance of invoices on and off; start the reconciliation | Super Admin only, never assignable | D-205, TD-015 |
| `system_monitoring:view` | Read the monitoring section; released with its first page, the malware scan | delegable | D-206, TD-016 |
| `system_monitoring:configure` | Change alerts and technical recipients | Super Admin only | D-206, TD-016 |
| `undertaking:view` | Read undertakings and their versions | delegable | D-198, TD-009 |
| `undertaking:manage` | Write drafts of undertakings | delegable | D-198, TD-009 |
| `undertaking:publish` | Publish a version of an undertaking | delegable; second person as the workflow says | D-198, D-199, TD-009 |
| `undertaking_acceptance:view` | Read acceptances and their evidence | delegable | D-198, TD-009 |

## C. Not approved

### Disabled for everyone, the Super Admin included (D-192)

| Key | Persian name | English name | Operation | Resource scope | Sensitivity |
|---|---|---|---|---|---|
| `offer:invalidate` | ابطال پیشنهاد | Invalidate an offer | Invalidate an offer in an exceptional case | one offer; changes the ranking | confidential, financial effect |
| `participant_evidence:view` | مشاهدهٔ مدارک شرکت‌کنندگان | View participant evidence | Open documents that participants handed in | documents of one competition | confidential |

| Key | Needs also | Who may hold it | Super Admin in code today | Business restriction | Second person | Backend check | Screen | Registered | Built | Deployed | Tested | Origin and record |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `offer:invalidate` | `competition:monitor` | nobody | no | needs approved commercial, legal and operational rules first | to be decided | refused for everyone | yes | no | yes | yes, refused | refusal | new authority; D-192 |
| `participant_evidence:view` | none | nobody | no | confidential between competitors; needs a policy of its own | no | refused | no | no | no | no | no | new authority; D-148, D-192 |

### Named only in the documents of trading party identity, not decided

| Key | Persian name | English name | Operation | Resource scope | Sensitivity |
|---|---|---|---|---|---|
| `kyc:document:view` | مشاهدهٔ مدارک هویتی | Open identity documents | Open identity documents | to be defined | personal |
| `identity:resolution:propose` | پیشنهاد رفع هویت تکراری | Propose duplicate resolution | Propose how a duplicate identity is resolved | one case | personal |
| `identity:resolution:decide` | تصمیم دربارهٔ هویت تکراری | Decide duplicate resolution | Decide on such a proposal | one case | personal |
| `identity:policy:prepare` | تهیهٔ سیاست هویت | Prepare identity policy | Prepare an identity policy | one policy | internal |
| `identity:policy:approve` | تأیید سیاست هویت | Approve identity policy | Approve an identity policy | one policy | internal |

| Key | Needs also | Who may hold it | Super Admin in code today | Business restriction | Second person | Backend check | Screen | Registered | Built | Deployed | Tested | Origin and record |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `kyc:document:view` | `kyc:queue:view` | nobody | no | every opening audited | no | none | no | no | no | no | no | new authority; none |
| `identity:resolution:propose` | `identity:organizations:view` | nobody | no | a second person decides | no | none | no | no | no | no | no | new authority; none |
| `identity:resolution:decide` | `identity:organizations:view` | nobody | no | never one's own proposal | yes, never one's own | none | no | no | no | no | no | new authority; none |
| `identity:policy:prepare` | none | nobody | no | a second person approves | no | none | no | no | no | no | no | new authority; none |
| `identity:policy:approve` | none | nobody | no | never one's own draft | yes, never one's own | none | no | no | no | no | no | new authority; none |

## D. Names that end, and open questions

| Name | State |
|---|---|
| `support:manage` | Retired before any release. Replaced by `support:classify`, `support_policy:view`, `support_policy:manage` and `support_policy:publish`. Nobody holds it |
| `competition:view` | Working name in the code, replaced by `competition:monitor` |
| `kyc:foreign:view` | Not registered: cases of foreign persons are read under `kyc:queue:view`. A separate right would be new |
| Final decision on a foreign identity | No key of its own: `kyc:decide` (D-124) |

Settled since: D-199 extends the authority of D-193 to catalog templates, message templates, support policies and every other administrative content module. D-200 makes the number of approvers of an opportunity configurable, and D-218 sets it to one independent approver at first. Until these are released, the present rules apply.

Open for the owner:

1. The five rights named only in the documents of trading party identity, among them opening identity documents.
2. Who gives the independent clearance `operator_coi:clear` while there is one administrator?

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

## G. How the API documentation states authorization (TASK 17)

- Every Admin operation names exactly one permission key of this matrix, or states "Super Admin only" or "own session".
- It states the resource check beside the key, for example "assigned tickets only", and the rule on a second person.
- It lists the refusals: 401 without a session, 403 without the permission, and the code of each business rule. A closed operation is documented as closed.
- The key in the description comes from the code catalog. A difference between code, description and this matrix is a fault to be reported, not to be settled by editing the description.
- Admin and internal descriptions are not published.
