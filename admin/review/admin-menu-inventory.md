# فهرست بازبینی منوی ادمین

این فایل فقط برای بازبینی مالک است. سند حاکم نیست، منوی دوم تولید نیست، و توسط برنامه وارد نمی‌شود.
مرجع وضعیت هر مورد همچنان `Docs/admin-menu.md` است. گروه‌های A تا H همان گروه‌بندی پذیرفته‌شده در بخش ۳.۱ همان سند هستند؛ وضعیت Proposed یا Excluded هر مورد جدا از پذیرش گروه‌بندی است.

تعداد ردیف‌های بخش ۴: 81

## مقصدهای زنده در کد فعلی

این فهرست تصویر کد `admin/src/lib/admin-nav.ts` است، نه مجوز جدید.

| مقصد | مسیر | شرط نمایش |
|---|---|---|
| صفحه اصلی پنل | `/` | نشست ادمین فعال پس از راه‌اندازی (D-130) |
| گزارش تحویل ایمیل ثبت‌نام | `/communications/registration-email-delivery` | `registration_email_delivery:view` |
| پیکربندی SMTP | `/communications/providers/smtp` | `smtp:manage` |
| تنظیمات مجوزها | `/security/permissions` | پرچم `isSuperAdmin` که فقط از `sessionIsSuperAdminSingleton` می‌آید؛ معادل `/security/rbac` نیست |
| تنظیمات فینوتک | `/system/external-services/finnotech` | `finnotech:manage` |
| کاربران و شرکت‌ها | `/identity/parties` | `identity:users:view` یا `identity:organizations:view` |
| فرصت‌ها | `/marketplace/opportunities` | `opportunity:review` |
| رقابت‌ها | `/marketplace/competitions` | `competition:monitor` |
| تأیید نتیجه | `/marketplace/result-confirmations` | `result_confirmation:view` |

صفحه `/security/permissions` سطح اعطای کلیدهای قابل‌اعطا را پیاده کرده است. ساخت نقش سفارشی در این صفحه نیست.

## کاتالوگ بخش ۴

### گروه A — نمای کلی و هوش تجاری

| ID | برچسب فارسی | مسیر | نوع | وضعیت | مجوز | شاهد مخزن | تصمیم زنده |
|---|---|---|---|---|---|---|---|
| 3.1.1 | صفحه اصلی پنل | / | standalone-menu | **Approved and implementable** for authenticated landing shell after setup; KPI widgets remain **Proposed**/OPEN | Any authenticated Admin session with `state = active` (**D-130**). Content still filtered by RBAC. | admin/src/pages/index.tsx | Included as a top-level home link. Group A is not shown as a one-item accordion. KPI widgets stay out. |
| 3.1.2 | داشبوردهای مدیریتی | /overview/dashboards | standalone-menu | **Proposed** (KPI catalog / refresh / drill-down OPEN) | `executive_bi`; other roles only with explicit report grants (**OPEN keys** for individual dashboards). No `audit:*` by title. | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.1.3 | گزارش‌های عملیاتی | /overview/reports | standalone-menu | **Proposed** (report inventory OPEN) | `executive_bi`; `admin`/`super_admin` for authorized ranking views (`rbac.md` §6.5). Exact report keys OPEN. | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.1.4 | none | — | excluded-action | **Excluded** | — | none | Omitted. Excluded from live navigation. |
### گروه B — هویت، احراز و پشتیبانی

| ID | برچسب فارسی | مسیر | نوع | وضعیت | مجوز | شاهد مخزن | تصمیم زنده |
|---|---|---|---|---|---|---|---|
| 3.2.1 | کاربران و شرکت‌ها | /identity/parties | standalone-menu | **Approved and implementable** for read-only scope (**D-142**) | `identity:users:view` and/or `identity:organizations:view`. Day-one singleton Super Admin. Independently grantable. | `admin/src/pages/identity/parties/index.tsx` | Included when the signed-in operator holds either directory permission. Mutations remain OPEN. |
| 3.2.2 | صف بررسی احراز هویت | /identity/kyc/queues | standalone-menu | **Approved and implementable** (**D-144**) | `kyc:queue:view` (queue), `kyc:preliminary:review`, `kyc:decide` (**D-144** amendment). Day-one singleton Super Admin. | `admin/src/pages/identity/kyc/queues.tsx` | Included for `kyc:queue:view` holders. Iranian individual and corporate cases. |
| 3.2.3 | تصمیم احراز صلاحیت | /identity/kyc/cases/:id | workflow | **Approved and implementable** (**D-144**) | View: any of the three keys. Request missing information: `kyc:preliminary:review`. Approve/reject: `kyc:decide` (**D-076**, **D-141**). | `admin/src/pages/identity/kyc/cases/[caseId].tsx` | Not a sidebar item. Keeps the queue item active. |
| 3.2.4 | بررسی هویت غیرایرانی | /identity/foreign/identity | standalone-menu | **Proposed** (procedure OPEN) | Explicit **D-124** support scope (**key OPEN**); finalize compatible with `kyc:decide` where applicable. | admin/src/pages/support/non-iranian-identity.tsx exists at a different URL; not in live nav | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.2.5 | بررسی موبایل غیرایرانی | /identity/foreign/mobile | standalone-menu | **Proposed** (procedure OPEN) | Explicit **D-124** scope (**key OPEN**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.2.6 | تغییر نماینده مجاز | /identity/representatives | standalone-menu | **Proposed** | Final: `kyc:decide` (**D-076**); preparers may queue without decide. | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.2.7 | چک‌لیست مدارک | /identity/config/documents | standalone-menu | **Proposed** (config draft/publish) | `super_admin` / config admin affinity (**OPEN key**); publish via **D-057**. | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.2.8 | پیکربندی ارائه‌دهنده احراز | /identity/config/providers | standalone-menu | **Proposed** (config draft/publish) | `super_admin` (`kyc-eligibility.md` §11 affinity); credential handling follows architecture secret rules. | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.2.9 | پایش SLA احراز | /identity/sla | standalone-menu | **Proposed** (only if SLA configured; defaults OPEN) | Authorized operator/admin (**OPEN keys**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.2.10 | جایگزینی ایمیل حساب | /identity/support/email-replace | standalone-menu | **Proposed** (permission key OPEN) | Explicit **D-124** grant (**key OPEN** — default-deny). Affinity to “support” is not a grant. | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.2.11 | غیرفعال‌سازی ثبت‌نام ناقص | /identity/support/deactivate-incomplete | standalone-menu | **Proposed** — operation unavailable until D-124 key + §10 eligibility integrations; do not show as live executable nav | **D-124** catalog key **OPEN**. Do **not** substitute `super_admin` or invent a key. | admin/src/pages/support/deactivate-incomplete.tsx exists at a different URL and is not linked | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.2.12 | محدودسازی دستی حساب | /identity/restrictions | standalone-menu | **Proposed** | Authorized admins (**OPEN keys** beyond named catalog). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.2.13 | none | — | excluded-action | **Excluded** | — | none | Omitted. Excluded from live navigation. |
| 3.2.14 | درخواست‌های حریم خصوصی | /identity/privacy-requests | standalone-menu | **Approved and implementable** | Singleton Super Admin only (**D-350**). | admin/src/pages/identity/privacy-requests/index.tsx; admin/src/pages/identity/privacy-requests/[id].tsx | Live for the Super Admin. |
| 3.2.15 | اصلاح نوع حساب | /identity/category-corrections | standalone-menu | **Approved and implementable** | Singleton Super Admin only (**D-348**). | admin/src/pages/identity/category-corrections/index.tsx; admin/src/pages/identity/category-corrections/[id].tsx | Live for the Super Admin. |
| 3.2.16 | حساب‌های آزمایشی | /identity/test-accounts | standalone-menu | **Approved and implementable** | Singleton Super Admin only (**D-362**). | admin/src/pages/identity/test-accounts/index.tsx; admin/src/pages/identity/test-accounts/[id].tsx | Live for the Super Admin. |
| 3.2.17 | مدارک هویتی خارجی | /identity/evidence-policies | standalone-menu | **Approved and implementable** | `kyc:evidence_policy:prepare` or `kyc:evidence_policy:approve` (**D-318**, **D-356**). | admin/src/pages/identity/evidence-policies/index.tsx; admin/src/pages/identity/evidence-policies/[version].tsx | Live for holders of either key. |
| 3.2.18 | نوبت‌های احراز هویت | /identity/identity-tests | standalone-menu | **Implementable**; without effect while the server setting is off | Singleton Super Admin only (kyc-eligibility.md §14.3). | admin/src/pages/identity/identity-tests/index.tsx | Live for the Super Admin. |
### گروه C — بازار و کاتالوگ

| ID | برچسب فارسی | مسیر | نوع | وضعیت | مجوز | شاهد مخزن | تصمیم زنده |
|---|---|---|---|---|---|---|---|
| 3.3.1 | فرصت‌ها | /marketplace/opportunities | standalone-menu | **Live** | `opportunity:review` (**D-191**). | admin/src/pages/marketplace/opportunities/index.tsx | Included for a holder of the key. |
| 3.3.2 | صف تأیید انتشار | /marketplace/approvals | standalone-menu | **Proposed** | `approver`, `admin` (`rbac.md` §6.3). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.3.3 | پیکربندی مسیر تأیید | /marketplace/config/approval-paths | standalone-menu | **Proposed** (config draft/publish) | Config admin / `super_admin` affinity (**OPEN key**); publish **D-057**. | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.3.4 | کاتالوگ محصول و فرم‌ها | /marketplace/catalog | standalone-menu | **Proposed** (config + panel) | `admin` / `super_admin` affinity (**OPEN keys**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.3.5 | سقف انتشار روزانه برگزارکننده | /marketplace/config/daily-publish-limit | standalone-menu | **Proposed** (config draft/publish) | Config admin (**OPEN key**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.3.6 | حداقل فاصله تا شروع | /marketplace/config/start-lead-time | standalone-menu | **Proposed** (config draft/publish) | Config admin (**OPEN key**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.3.7 | پارامترهای رقابت | /marketplace/config/competition-parameters | standalone-menu | **Proposed** (config draft/publish) | `admin` / `super_admin` config affinity (`rbac.md` §6.9). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.3.8 | سیاست دعوت رزرو | /marketplace/config/reserve-invitation | standalone-menu | **Proposed** (global config) | Config admin (**OPEN key**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.3.9 | تمدید خودکار باقیمانده | /marketplace/config/automatic-extension | standalone-menu | **Proposed** | Config/ops visibility (**OPEN key**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.3.10 | لغو یا تعلیق اداری فرصت | /marketplace/opportunities/:id/cancel (action within detail) | workflow | **Proposed** | `opportunity:cancel` (day-one `super_admin`) (**D-075**). | none — route is a workflow pattern, no page file | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.3.11 | رفع وضعیت در حال بررسی برگزارکننده | /marketplace/organizers/under-review | standalone-menu | **Proposed** | `organizer:clear_under_review` (day-one `super_admin`) (**D-079**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.3.12 | بازنشانی شمارنده لغو برگزارکننده | /marketplace/organizers/:id/reset-self-cancel-count (action) | workflow | **Proposed** | `organizer:reset_self_cancel_count` (day-one exclusive `super_admin`) (**D-081**). | none — route is a workflow pattern, no page file | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.3.13 | آستانه Under Review | /marketplace/config/self-cancel-threshold | standalone-menu | **Proposed** (config draft/publish) | Config admin (**OPEN key**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.3.14 | none | — | excluded-action | **Excluded** | — | none | Omitted. Excluded from live navigation. |
| 3.3.15 | none | — | excluded-action | **Excluded** | — | none | Omitted. Excluded from live navigation. |
| 3.3.16 | رقابت‌ها | /marketplace/competitions | standalone-menu | **Live** | `competition:monitor` (**D-192**). | admin/src/pages/marketplace/competitions/index.tsx | Included for a holder of the key. |
| 3.3.17 | تأیید نتیجه | /marketplace/result-confirmations | standalone-menu | **Approved and implementable** | `result_confirmation:view` (**D-323**). | admin/src/pages/marketplace/result-confirmations/index.tsx; admin/src/pages/marketplace/result-confirmations/[id].tsx | Included for a holder of the key. |
### گروه D — مالی و ارز

| ID | برچسب فارسی | مسیر | نوع | وضعیت | مجوز | شاهد مخزن | تصمیم زنده |
|---|---|---|---|---|---|---|---|
| 3.4.1 | رسیدهای پرداخت | /finance/receipts | standalone-menu | Screen built, not live | `invoice:view` (**D-185**). | admin/src/pages/finance/receipts/index.tsx | Omitted while the contract-service read client is set up on no host. |
| 3.4.2 | تأیید یا رد پرداخت | /finance/receipts/{invoiceId} | workflow | Screen built, not live | `payment:confirm` — day-one `super_admin` and `finance`; custom roles only with explicit grant (**D-005**). | admin/src/pages/finance/receipts/[invoiceId].tsx | Omitted: opened from 3.4.1. |
| 3.4.3 | صورتحساب‌ها و تسویه | /finance/invoices | standalone-menu | **Proposed** | `finance` / authorized finance readers (**OPEN keys** for non-confirm actions). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.4.4 | مدل تعرفه کارمزد | /finance/tariffs/model | standalone-menu | **Proposed** (config draft/publish) | `admin` / `finance` / `super_admin` config affinity (`rbac.md` §6.9). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.4.5 | دفتر حجم و سطح تعرفه | /finance/tariffs/volume-ledger | standalone-menu | **Proposed** | `finance` / `admin` affinity (**OPEN keys**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.4.6 | مهلت پرداخت کارمزد | /finance/config/fee-payment-deadline | standalone-menu | **Proposed** (config draft/publish) | Config admin (**OPEN key**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.4.7 | منابع نرخ ارز و تجمیع | /finance/fx/sources | standalone-menu | **Proposed** (config draft/publish) | FX admin affinity (`super_admin`, `finance` per `rbac.md` §9.3); credential scopes OPEN. | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.4.8 | فهرست ارزهای مجاز معامله | /finance/fx/currencies | standalone-menu | **Proposed** (config draft/publish) | FX/config admin (**OPEN key**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.4.9 | نرخ جایگزین و قفل نرخ | /finance/fx/fallback | standalone-menu | **Proposed** (config + panel) | FX admin; hold resolution / pin confirm under **`fx:resolve_hold`** (**D-078**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.4.10 | آستانه‌های اعتبار نرخ | /finance/fx/thresholds | standalone-menu | **Proposed** (config draft/publish) | FX/config admin (**OPEN key**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.4.11 | رفع تعلیق و اصلاح نرخ ارز | /finance/fx/holds | standalone-menu | **Proposed** | `fx:resolve_hold` (day-one `super_admin`) (**D-078**); corrections `super_admin` or `finance` with justification (**D-034**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.4.12 | none | — | excluded-action | **Excluded** | — | none | Omitted. Excluded from live navigation. |
| 3.4.13 | تخصیص‌های آزادشده | /finance/released-allocations | standalone-menu | Screen built, not live | Singleton Super Admin (**D-281**). | none | Omitted while the finance command client is set up on no host. |
| 3.4.14 | تنظیمات صورتحساب کارمزد | /finance/invoice-settings | standalone-menu | Screen built, not live | Singleton Super Admin (**D-205**). | admin/src/pages/finance/invoice-settings.tsx | Omitted while the finance clients are set up on no host. |
### گروه E — تعهدات و قراردادها

| ID | برچسب فارسی | مسیر | نوع | وضعیت | مجوز | شاهد مخزن | تصمیم زنده |
|---|---|---|---|---|---|---|---|
| 3.5.1 | نظارت بر تعهدات و انتخاب | /commitments | standalone-menu | **Proposed** (partial spec) | Authorized ops/admin (**OPEN keys**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.5.2 | مهلت‌های پاسخ و امضا | /commitments/config/deadlines | standalone-menu | **Proposed** (config draft/publish) | Config admin (**OPEN key**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.5.3 | قالب‌های تعهد | /commitments/templates | standalone-menu | **Proposed** (config + panel) | Finance/admin integration affinity (**OPEN keys**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.5.4 | یکپارچه‌سازی امضای الکترونیکی | /commitments/providers/esign | standalone-menu | **Proposed** (integration contract OPEN) | Finance capability description includes integration admin (`admin-panel.md` §2); secrets under architecture store. Exact keys OPEN. | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.5.5 | پیگیری قرارداد اصلی خارجی | /commitments/external-contracts | standalone-menu | **Proposed** (partial spec) | OPEN for which actors may manually update. | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.5.6 | استثناها و اختلافات | /commitments/exceptions | standalone-menu | **Proposed** (procedure OPEN); exclude from live nav until workflow approved | Workflow-specific only; dual-control not universally defined (`admin-panel.md` §7). | none | Approved in the catalog, but not added here because this change does not create a new screen. |
### گروه F — ارتباطات و ارائه‌دهندگان

| ID | برچسب فارسی | مسیر | نوع | وضعیت | مجوز | شاهد مخزن | تصمیم زنده |
|---|---|---|---|---|---|---|---|
| 3.6.1 | قالب‌های اعلان | /communications/templates | standalone-menu | **Proposed** | `operator` may manage templates only with **explicit scope**; does **not** imply gateway/SMTP credentials (`rbac.md` §4.4). Template-ops catalog keys **OPEN** — default-deny. | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.6.2 | نگاشت کانال‌ها و سیاست‌ها | /communications/channels | standalone-menu | **Proposed** | Communications config (**OPEN keys** — default-deny). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.6.3 | بازتلاش و TTL ارسال | /communications/config/retries | standalone-menu | **Proposed** | Communications config (**OPEN key** — default-deny). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.6.4 | گزارش تحویل ایمیل ثبت‌نام | /communications/registration-email-delivery | standalone-menu | **Approved and implementable** — report page `/communications/registration-email-delivery`, permission-management `/security/permissions`, identity recording + 180-day cleanup. Treat as **development-available** when those surfaces are deployed to the authorized env; not a production-deployment claim by docs alone | **`registration_email_delivery:view`** (**D-133**). Day-one: `super_admin` only. Grantable via permission-management page. **Orthogonal to `smtp:manage`** (neither implies the other). | admin/src/pages/communications/registration-email-delivery.tsx | Included only when the session permission list contains registration_email_delivery:view. Delivery is not treated as verification. |
| 3.6.5 | یادآور تأییدکننده | /communications/config/approver-reminder | standalone-menu | **Proposed** | Communications/config (**OPEN key** — default-deny). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.6.6 | هشدار نزدیکی پایان رقابت | /communications/config/closing-timers | standalone-menu | **Proposed** | Communications/config (**OPEN key** — default-deny). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.6.7 | پیکربندی SMTP | /communications/providers/smtp | standalone-menu | **Approved and implementable** for non-secret connection settings + write-only credential replacement under `smtp:manage` (first implementation priority). Deferred ops details above remain OPEN and must not be invented in UI. | Catalog key **`smtp:manage`** (`rbac.md` §15). Day-one: `super_admin`. Grantable via permissions settings without full `super_admin` (**D-129**). Not implied by `admin`, `operator`, finance, or support titles. Holding `smtp:manage` ≠ permission to grant it onward; ≠ template admin; ≠ notification-policy admin; ≠ **`registration_email_delivery:view`** (**D-133**). | admin/src/pages/communications/providers/smtp.tsx | Included only when the session permission list contains smtp:manage. Existing page is linked; this change adds no credential preview, test-send, or rollback control. |
| 3.6.8 | درگاه پیامک خروجی | /communications/providers/sms *(proposal-only path; not live nav)* | excluded-page | **Excluded** from live navigation until provider selection, required permissions, and operational workflow are owner-approved; retained here so the OPEN decision is not silent | Must be an **explicit** permission (template access ≠ credentials). Keys **OPEN** — default-deny. | none | Omitted. Excluded from live navigation. |
| 3.6.9 | اعلان درون‌برنامه‌ای | /communications/in-app | standalone-menu | **Proposed** | Communications config (**OPEN keys** — default-deny). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.6.10 | پیکربندی ارائه‌دهنده احراز | /identity/config/providers | standalone-menu | **Proposed** | `super_admin` affinity for provider/config (`kyc-eligibility.md`); credential handling per architecture secrets. Exact keys OPEN where not catalogued. | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
### گروه B — هویت، احراز و پشتیبانی

| ID | برچسب فارسی | مسیر | نوع | وضعیت | مجوز | شاهد مخزن | تصمیم زنده |
|---|---|---|---|---|---|---|---|
| 3.7.1 | تیکت‌ها و درخواست‌ها | /support/tickets | standalone-menu | **Proposed** (product/permission model OPEN) | Support roles; assigned communication scopes. Complete permission model **incomplete**. | admin/src/pages/support/tickets.tsx exists; catalog status remains Proposed; not in live nav | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.7.2 | پیام‌های عملیاتی | /support/messages | standalone-menu | **Proposed** | Support affinity (**OPEN keys**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
### گروه G — امنیت، RBAC و ممیزی

| ID | برچسب فارسی | مسیر | نوع | وضعیت | مجوز | شاهد مخزن | تصمیم زنده |
|---|---|---|---|---|---|---|---|
| 3.8.1 | تنظیمات مجوزها و نقش‌های سفارشی | /security/rbac | standalone-menu | **Proposed** | Operated by `super_admin` (`custom_role_creation`). Grant/revoke of permissions is itself audited (**D-071**, **D-129**). | none | Omitted. Catalog route is /security/rbac for proposed custom roles. The implemented grant screen is a different route, /security/permissions, and is not this row. |
| 3.8.2 | حساب‌های مدیران پنل | /security/admin-accounts | standalone-menu | **Proposed** (Admin operator scenarios incomplete) | `super_admin` affinity; catalog keys for CRUD **OPEN**. | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.8.3 | ورود و راه‌اندازی امنیتی | /login, /setup/password, /setup/totp | auth-layout | **Approved and implementable** (AuthLayout; not live sidebar) | Singleton Super Admin account (**D-130**). | admin/src/pages/login/index.tsx; admin/src/pages/setup/password.tsx; admin/src/pages/setup/totp.tsx (AuthLayout) | Omitted from the operational sidebar. AuthLayout only. |
| 3.8.4 | مداخلات اضطراری | /security/emergency (proposed placeholder only if workflows exist) | standalone-menu | **Proposed** (emergency catalog OPEN); exclude from live nav | `super_admin` text only; **no** general bypass key (`rbac.md` §4.1). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.8.5 | تعداد تأییدکنندگان | /security/approvals | standalone-menu | **Approved and implementable** | Singleton Super Admin only (**D-352**). | admin/src/pages/security/approvals.tsx | Live for the Super Admin. |
### گروه H — پیکربندی سامانه

| ID | برچسب فارسی | مسیر | نوع | وضعیت | مجوز | شاهد مخزن | تصمیم زنده |
|---|---|---|---|---|---|---|---|
| 3.9.1 | پیش‌نویس و انتشار پیکربندی | /system/config/publish | standalone-menu | **Proposed** (config draft/publish) | `super_admin` / authorized config publishers (**OPEN keys**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.9.2 | پارامترهای عمومی سامانه | /system/config/parameters | standalone-menu | **Proposed** (config draft/publish) | `admin` / `super_admin` affinity (`rbac.md` §6.9); many field keys OPEN. | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.9.3 | none | — | excluded-action | **Excluded** until owner Decision settles post-lock amendment | — | none | Omitted. Excluded from live navigation. |
| 3.9.4 | بررسی بدافزار | /system/malware-scanner | standalone-menu | **Approved and implementable** | `system_monitoring:view` (**D-206**). | admin/src/pages/system/malware-scanner.tsx | Live for a holder of the key. |
| 3.9.5 | متن‌های حقوقی | /system/legal-documents | standalone-menu | **Approved and implementable** | `legal_text:view` (**D-347**). | admin/src/pages/system/legal-documents/index.tsx; admin/src/pages/system/legal-documents/[kind].tsx | Live for a holder of the key. |
| 3.9.6 | رویدادهای ناموفق | /system/dead-letters | standalone-menu | **Implementable**; without effect while the server setting is off | Singleton Super Admin only (operations-runbooks.md §3.4). | admin/src/pages/system/dead-letters.tsx | Live for the Super Admin. |
### گروه G — امنیت، RBAC و ممیزی

| ID | برچسب فارسی | مسیر | نوع | وضعیت | مجوز | شاهد مخزن | تصمیم زنده |
|---|---|---|---|---|---|---|---|
| 3.10.1 | جستجوی سجل ممیزی | /audit/search | standalone-menu | **Live** | `audit:view` (day-one `super_admin`) (**D-071**). | admin/src/pages/audit/search.tsx | Included for a holder of the key. |
| 3.10.2 | خروجی سجل ممیزی | /audit/export | standalone-menu | **Proposed** | `audit:export` (day-one `super_admin`) (**D-071**). | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |
| 3.10.3 | بازیابی بایگانی ممیزی | /audit/archive | standalone-menu | **Proposed** | `audit:view` / `audit:export`. | none | Omitted. Status is Proposed or the permission/workflow is still OPEN. Not a live destination. |

## اقدام‌های خارج‌شده از بخش ۵

این ردیف‌ها صفحهٔ ناوبری نیستند و شناسهٔ بخش ۴ ندارند.

| اقدام | منبع | نوع |
|---|---|---|
| تمدید زمان رقابت یا مهلت پیشنهاد | D-023 / D-025 | excluded-action |
| حالت‌های دعوت رزرو به‌ازای هر فرصت | D-039 | excluded-action |
| پیکربندی زنده امتیاز، وفاداری یا باشگاه مشتری | D-053 | excluded-action |
| پیش‌پرداخت، سپرده یا ضمانت | D-026 | excluded-action |
| گردش‌کار بازپرداخت سکو | D-031 | excluded-action |
| بخشش یا حذف بدهی | D-032 | excluded-action |
| فعال‌سازی درگاه پرداخت آنلاین در MVP | admin-panel.md §6 | excluded-action |
| سقف، تخفیف، معافیت، مالیات یا جریمه دیرکرد کارمزد | D-044 | excluded-action |
| علامت امضاشده بدون شاهد ارائه‌دهنده | D-045 | excluded-action |
| جای‌نگهدار غیرفعال برای منوهای حدسی | admin-design-system.md §1.6 | excluded-action |
| حذف سخت رکوردهای کسب‌وکار یا ممیزی | admin-panel.md §9 | excluded-action |
| غیرفعال‌سازی ثبت‌نام ناقص بدون کلید D-124 و یکپارچگی بخش ۱۰ | D-124 | excluded-action |
| بازیابی مدیر ارشد به‌عنوان قابلیت عمومی پنل | D-131 | excluded-action |
| ساخت یا ارتقای مدیر ارشد دوم | D-130 | excluded-action |
| تجربه ثبت‌نام یا OTP ایمیل برنامه اصلی داخل پنل ادمین | user-registration-authentication.md | excluded-action |
| تأیید دستی ایمیل، ارسال مجدد OTP ثبت‌نام، یا تغییر سقف OTP | no authorizing Decision | excluded-action |
| درگاه پیامک خروجی در ناوبری زنده پیش از D-121 | D-121 | excluded-action |

اختلاف با گروه‌بندی پیشنهادی موقت این کار: گروه A فقط اگر بیش از خانه مقصد زنده داشته باشد نشان داده می‌شود. خانه لینک سطح بالا است. `/security/permissions` زیر گروه G است و با `/security/rbac` یکی نشده است.
