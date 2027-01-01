## 1. Visual Foundation and Admin Shell

### 1.1 Purpose and authority

This document defines the visual and interaction baseline for the Hamsu Admin Website.

Use Docs/design-system.md for shared brand foundations. Use this document for Admin-specific layout, density, and component presentation. If shared tokens need to change, update their authoritative definition instead of maintaining conflicting copies.

This specification does not grant permissions, define business workflows, or change authentication requirements. Those remain owned by the relevant domain documents and approved decisions.

Component specifications do not authorize additional product screens.

Revised 2026-12-28 with the redesign of the whole panel that the owner directed on 2026-12-27. The revision changes navigation, layout, presentation and in-place help. It changes no page address, API route, permission, workflow or security rule, and it takes effect when the owner accepts the screenshot package of the redesign.

### 1.2 Visual direction

A quiet work surface. The page shows the task, its facts and its next step, and nothing else.

- A white workspace beside a light navigation column. Navy marks headings and the current destination. Teal marks what can be pressed or is selected.
- Space and hairlines separate things. A box with a border is kept for a form that stands beside a list, an open editor and an overlay.
- The name of a record leads; its facts follow in smaller, quieter type.
- The same thing looks the same everywhere: one list, one record, one state mark, one form.
- Persian-first RTL presentation.

**Under review (owner directive of 2026-12-31):** the owner did not accept the present look of the panel. A new direction is shown first on the dashboard and then on a few representative pages: a navy line that states the condition of the platform, counts in one joined strip, and panels with a titled head for each group of related work. Its styles stay in the files of those pages. The rules of this section hold for every other page until the owner accepts the direction; then this section is rewritten.

Do not introduce:
- Gradients, glass effects, glow, decorative blobs or illustrations.
- Rows of cards, large numerals without a task behind them, decorative charts or invented metrics.
- Coloured pills for states, labels above every heading, or numbered section titles.
- Emoji, mixed icon families or more than one icon colour in one mark.
- A separate visual theme for one screen.

### 1.3 Color tokens

Define these values centrally as semantic tokens. Components must consume tokens rather than repeat literal colors.

| Token | Value | Usage |
|---|---|---|
| brand.navy | #0D3547 | Headings and the current navigation row |
| brand.teal | #00857D | Restrained brand accents |
| action.primary | #006B64 | Primary actions |
| action.primaryHover | #005B55 | Primary action hover |
| action.primaryPressed | #004D48 | Primary action pressed |
| surface.page | #F5F7F9 | Navigation column, phone top bar, row hover |
| surface.default | #FFFFFF | Workspace, forms, dialogs |
| surface.subtle | #EEF2F5 | Secondary sections and neutral hover |
| surface.selected | #E8F5F2 | Selection on light surfaces |
| text.primary | #172B36 | Main content |
| text.secondary | #526570 | Supporting content |
| text.inverse | #FFFFFF | Text on approved dark surfaces |
| border.subtle | #DCE5E9 | Surface separation |
| border.control | #7A8D97 | Input boundaries |
| focus.ring | #006B64 | Focus on light surfaces |
| focus.inverse | #FFFFFF | Focus on dark surfaces |
| status.success.text | #166534 | Success labels |
| status.success.surface | #F0FDF4 | Success backgrounds |
| status.warning.text | #92400E | Warning labels |
| status.warning.surface | #FFFBEB | Warning backgrounds |
| status.error.text | #B91C1C | Error labels |
| status.error.surface | #FEF2F2 | Error backgrounds |
| status.info.text | #1E40AF | Information labels |
| status.info.surface | #EFF6FF | Information backgrounds |

The palette is a selected design baseline derived from the existing documentation, not a claim of pixel-exact extraction from the logo.

Verify actual foreground/background combinations before acceptance. Normal text must meet WCAG AA contrast of 4.5:1; large text and required non-text interface indicators must meet their applicable 3:1 requirements.

Never communicate state through color alone. Include a visible text label and an icon where helpful.

Dark mode is outside this delivery. Do not generate an incomplete alternate theme.

### 1.4 Typography

Use self-hosted Vazirmatn with appropriate system fallbacks. Preserve its license and avoid remote font-service dependencies.

| Role | Size | Weight | Line height |
|---|---|---|---|
| Page title | 26px | 700 | 1.5 |
| Section title | 18px | 600 | 1.6 |
| Panel title | 16px | 600 | 1.7 |
| Body | 16px | 400 | 1.8 |
| Navigation and controls | 14px | 500 | 1.7 |
| Table content | 14px | 400 | 1.6 |
| Supporting text | 14px | 400 | 1.7 |
| Caption | 12px | 400 | 1.6 |

Use 12px only for secondary metadata. Do not use it for primary values, field labels, errors, or essential instructions.

Use Persian display numerals for ordinary localized values. Preserve canonical identifiers and authentication values; do not apply presentation formatting to stored values or authentication payloads.

Use tabular numerals for aligned numeric columns when supported by the selected font.

### 1.5 Spacing and geometry

Use this spacing scale in pixels:
4, 8, 12, 16, 20, 24, 32, 40, 48, 64.

Default geometry:
- Input and button corner radius: 8px.
- Radius of a bordered form or editor: 12px.
- Dialog radius: 16px.
- Standard border: 1px.
- Desktop control height: 40px.
- Touch-oriented control height: at least 44px.
- Standard standalone icon: 20px.
- Compact inline icon: 16px.
- Visible focus outline: 2px with a 2px offset.

Do not remove focus indicators or clip them inside scroll containers.

Use borders to separate ordinary content surfaces. Reserve noticeable shadows for overlays, menus, dialogs, and temporary floating surfaces.

### 1.6 Desktop shell

At viewport widths of 1280px and above:
- The navigation column is 248px wide, on the right in Persian, and stays in view while the page scrolls. There is no header bar.
- The workspace has 40px padding, and content is at most 1440px wide.
- Keep content in normal document flow, and never let the whole page scroll horizontally.

Navigation column:
- surface.page as background, with a hairline towards the workspace. The supplied Persian wordmark is at the top. Keep its proportions and clear space; never invert, mirror, stretch or retype it.
- Destinations are grouped under short headings. A row has an icon and a label. The current row is brand.navy with white text and `aria-current`.
- The group list scrolls on its own when it is taller than the window.
- The account name, sign-out and the compact switch are at the foot. The compact column is 96px wide and keeps every label readable; the choice is remembered on the device.
- Show only destinations of implemented, approved workflows that the account may open. Do not show others as disabled placeholders. Hiding a destination is never the authorization.
- Do not add global search, notification counters, environment switches or account switching without an approved requirement.

Page heading:
- The title is the first thing on the page. One supporting sentence follows only when it helps.
- A record page links back to its list above the title.
- The page-level action, if there is one, is at inline-end. Do not make one up to fill the space.
- The same row opens the help of the page (§2.9) where help exists.

### 1.7 Responsive behavior

- 1024px to 1279px: a 216px navigation column and 24px workspace padding.
- Below 1024px: a 56px bar with the menu button, the wordmark and sign-out; navigation is a drawer up to 300px wide. The drawer traps focus, closes with Escape and returns focus to its button. Workspace padding is 16px.
- Below 720px: a list becomes one block per record (§2.6), and a form beside a list moves under it.
- At 320px every page works without horizontal page scrolling, and no content is cut off at the edge. A page that merely hides its overflow fails this rule; the audit measures elements that leave the window.
- Do not shrink all text or controls to fit a desktop composition.

### 1.8 RTL and mixed-direction content

Set the Persian interface language and direction at the document root.

Use CSS logical properties for spacing, alignment, borders, and positioning.

Isolate usernames, email addresses, URLs, technical identifiers, and authentication secrets with the correct local direction. Preserve logical reading and keyboard order.

**Field direction, digit entry and editing (2026-12-22, TASK 13E; owner-authorized permanent standard).** The common rules are in `Docs/design-system.md` §11.3. Admin requirements:

- `TextInput` with `ltr` and `SecretInput` set `dir="ltr"` on the input itself, and the global `.ltr-isolate` rule aligns inputs and placeholders to the physical left.
  - Use them for usernames, passwords, TOTP codes, SMTP host, port, user and From address, Finnotech client IDs, URLs, case and account IDs, and permission keys.
  - Example: on the SMTP page, «میزبان (Host)» stays an RTL label while `smtp.example.com` types from the left edge.
- Mixed search fields, such as the users and companies directory search, which takes a name or an email, use `dir="auto"`.
- `SecretInput` reserves space on the side where its visibility toggle actually renders: left in the Persian Admin, right in an LTR container. A secret value never runs under the toggle.
- Every password, key and token field is a `SecretInput`, on the sign-in and setup pages too. Its text is hidden at first. An eye button, named «نمایش» or «پنهان کردن» and described by the field's label, shows and hides it. The text is hidden again when a form is sent, the page is left, another tab is opened or the field is disabled. A stored value is never read back; the hint only says that one is stored.
- TOTP fields accept Persian and Arabic-Indic digits. They normalize in the page and again in the API route (`admin/src/lib/otp-digits.ts`).
- Read-only identifiers in tables and detail lists use `className="ltr-isolate" dir="ltr"`.
- Operator screens use plain Persian labels, never decision identifiers, raw enum values or endpoint names.
  - Stored values are labelled through the shared maps in `admin/src/lib/admin-labels.ts` and `admin/src/lib/kyc-labels.ts`, whose value sets follow `Docs/data-models.md` and the identity-service constraints (2026-12-23, TASK 13F; no new decision). A value outside the documented set is shown as «مقدار ناشناخته (value)»: it is never translated into a known or successful state, and the machine value stays visible for investigation. Stored identifiers and free text are shown as stored.
  - Provider evidence is shown as returned and is not translated into a verdict (D-119): visual-KYC scores (`face_verification`, `liveness`, `speech_similarity`) as numbers; `print_liveness` and `replay_liveness`, whose provider value set is not documented, as «مقدار گزارش‌شدهٔ ارائه‌دهنده: …».
  - Reasons and backend messages from the BFF are not shown raw. The audit-history panel maps the fixed `audit:view required` denial to a Persian notice and replaces any other reason with a neutral one. When access is granted, the party detail responses carry only the audit source, so the panel says that the events are not listed on the page instead of implying that there is no history.
- Test the navigation column at 1023/1024 px and 1279/1280 px.
- Acceptance checks for every new or changed Admin form:
  - computed `direction: ltr` and left alignment on value controls;
  - an RTL label and container;
  - keyboard editing and paste;
  - TOTP digit normalization;
  - toggle space;
  - 44 px touch targets for logout, the account menu and drawer close.
- `/login` is covered by `infra/scripts/ltr-field-regression.e2e.mjs` in CI. Session-gated pages are covered by the isolated VPS acceptance.

Mirror directional navigation icons when appropriate. Do not mirror logos, QR codes, non-directional icons, or text artwork.

Display Persian dates using the Jalali calendar and the Asia/Tehran timezone where the domain requires local timestamps. Preserve canonical backend timestamps; display formatting must not alter stored instants.

Date inputs follow the shared calendar policy and input standard in Docs/design-system.md §7.5 and §11.5 (owner-approved 2026-12-23): Jalali on Persian screens, Gregorian on English screens (no exception for provider dates: convert at the API boundary), canonical ISO date-only values, Persian/Arabic-Indic/Latin digits accepted, and no native `type="date"` controls. Admin screens use `DateField` and, for a time of the day, `TimeField` (`admin/src/components/ui/DateField.tsx`). `admin/src/lib/date/calendar.ts` is the Main conversion module unchanged, because the two applications are built apart; `date-input.test.cjs` fails when the files differ. Every Admin timestamp goes through the shared `formatAdminDateTime` (`admin/src/lib/admin-date.ts`): Jalali date with the month name, Persian digits, 24-hour Asia/Tehran time, seconds only on delivery and audit records, and an em dash for missing or unparsable values. Pages must not call `toLocaleString` or build their own `Intl.DateTimeFormat` for dates.

### 1.9 Authentication layout boundary

Sign-in, mandatory password change, TOTP enrollment, and TOTP verification use a separate authentication layout.

Do not render the operational sidebar or administrative content before server-side setup requirements are satisfied.

Authentication layout:
- One column on a white page, without a box around it: the Persian logo, the setup progress when it applies, the title, one supporting sentence and the fields.
- The column is at most 25rem wide, and 44rem for TOTP enrollment, where the code to scan stands beside the text key.
- Allow natural vertical scrolling on short screens and while a mobile keyboard is open.
- Show the text-based setup progress only during the mandatory setup journey. A finished step has a mark and says so.

The progress sequence must reflect the approved order:
password change, authenticator enrollment and verification, then access to the Admin Panel.

Displaying a QR code is not proof of successful enrollment. Only the backend-confirmed authentication state determines completion and access.

### 1.10 Acceptance evidence

Before declaring this foundation implemented, provide:
- Screenshots of the authentication layout and authorized shell at desktop and narrow widths.
- Actual contrast-check results for the rendered token combinations.
- Keyboard verification of navigation, focus visibility, and responsive drawer behavior.
- Mixed Persian/Latin content checks, including the §1.8 field-direction acceptance checks for every new or changed form (2026-12-22, TASK 13E).
- Confirmation that the shell contains no invented metrics, permissions, or workflows.
- The interaction and visual quality standard in `Docs/design-system.md` §19.1 (2026-12-23, TASK 13E). Admin specifics: operator pages open on the work queue or record being handled; filters, bulk actions and their results stay together; destructive or security-relevant actions name their exact effect before confirmation; wide registers use labelled horizontal scrolling; the navigation column is checked at 1023/1024 px and 1279/1280 px.

Screenshots and component previews must not expose passwords, real TOTP secrets, recovery credentials, or production personal data.

Isolated Admin design review (2026-12-22, TASK 13 owner visual review; not a new decision): authorized-shell screenshots come from `admin/design-review/build.sh`, which builds a throwaway copy of the real Admin pages, deletes every BFF route under `src/pages/api/` and answers from `admin/design-review/synthetic-api.ts` with invented records. Each page carries a fixed synthetic-data label. The copy is served on loopback only, never deployed, and reaches no identity service, Keycloak, Vault, SMTP server or Finnotech. Production sources and routes never import it (`src/lib/admin-design-review-isolation.test.cjs`). It demonstrates layout only and does not verify authorization, integration or deployment. Its records keep the shapes and value sets of the real BFF responses (2026-12-23, TASK 13F): for example `no_case` rather than an invented `none`, account status `disabled`, audit history as returned by the party routes, and reviewer-only decision history. It does not invent provider verdicts or audit events.

A future Main-user policy matrix (Decision D-138) is not part of the current shell. If it is designed later, use text and an icon as well as color, keyboard access, sticky headers, filtering, an unsaved-change state, a diff, and validation. Show configured, effective, unavailable, and locked as separate states, with a reason on a restrictive state. Do not use a live route or production identities in that review.

## 2. Page and Component Patterns

Added 2026-12-21 (TASK 12B), revised 2026-12-28 (§1.1). These patterns apply the tokens and shell rules in section 1. They add no product behavior, route or permission. The components live in `admin/src/components/ui/`.

### 2.1 Tabs

A page does not stack all its sections under each other (D-292). When a record or management page is longer than about two screens, its related sections become tabs:

- Above or beside the tabs, always in sight: the facts that identify the record, its state, page-level warnings, and the decision or main action. On a phone the decision follows the open tab.
- Two to six tabs, named for what the reader looks for, with short Persian labels. One level only: a second choice inside a tab is a set of visible choices (radio buttons, the group of settings), a select when there are many, or a line that opens in place, never a second tab row. Such a choice is kept in the address too, but it replaces the entry in the history, so Back leaves the tab and does not walk through the choices.
- A page that is short enough stays whole. A sequence of steps is a wizard with a step indicator, not tabs. A form that opens over a list takes the place of the list until it is saved or cancelled.
- The browser audit refuses an Admin page over 2,000 px at 1440 px width.

Use tabs only to switch between peer views of one page or one collection: for example, the Finnotech sections, or users and companies. Do not use tabs for commands (use buttons), navigation to another page (use links), ordered steps (use a step indicator), or narrowing a list by a value that is not a peer view (use a filter control).

- Appearance: a 1px baseline divider under the row, and a 2px `action.primary` underline and text on the selected tab. Unselected tabs use `text.secondary`. Each tab is at least 44px tall.
- A tab may show a factual count from the data source, never an estimate. `attention` says in words what needs attention there, and gives the count, or a mark, the warning colour.
- States: selected, not selected, disabled (`disabledReason` says why; arrow keys pass over it), error (`invalid`), unsaved (`edited`) and attention. None depends on colour alone.
- Keyboard: arrow keys follow the visual order (in RTL, Left moves to the next tab), Home and End jump to the ends, and selection follows focus. Only the selected tab is in the Tab order.
- Semantics: `tablist`, `tab` and `tabpanel`, with `aria-controls` and `aria-labelledby` in both directions.
- Overflow: the row scrolls horizontally on narrow widths; it never wraps into a second row.
- URL state: the selected tab id may be kept in a validated `?tab=` value so refresh and back/forward keep the view. Unknown values fall back to the default tab. Every page with tabs uses `usePageTab`, so a tab can be linked to directly and stays after a refresh and after a successful command. Form values, credentials and identifiers never enter the URL.
- Unsaved edits: panels stay mounted while hidden, so switching tabs keeps edits. A tab with unsaved edits shows a marker. Leaving the page with unsaved edits asks for confirmation: the shell does this for every form that keeps typed text, and other forms call `useUnsavedChangesGuard`. A page whose tabs hold separate forms uses `useEditedTabs`, which marks the tab and asks before leaving. Leaving because the session ended, the operator signed out in another tab or another operator signed in never asks: code that forces such a way out calls `leaveForSession` first, and typed text goes with the page (Decision D-181, item 6).
- Heavy content: a tab that reads much data is `lazy`; it is built when first opened and stays mounted.
- Validation: a tab that holds a failing field shows an error marker. On submit, the page opens that tab and focuses the first failing field. A required error is never left only in a hidden tab.
- When only one view is available to the account, show no tab row. A link to a tab the account may not open shows the first one.

### 2.2 Page composition

A page has the order: way back (record pages), title, one supporting sentence, page-level banners, summary, content.

| Page | Composition | Components |
|---|---|---|
| Work list | Filter bar, then the list; the row opens the record | `FilterBar.module.css`, `Records.module.css` |
| Record | Summary of the facts that identify it, then tabs of sections of label and value; the decision stands beside them | `Tabs`, `Record`, `Facts`, `Fact`, `RecordSection`, `Split` |
| Record, once redesigned (owner directive of 2026-12-31; the opportunity record, the identity case and the operational configuration so far, final visual acceptance open) | One frame of identifying facts, then the tabs joined to the panel they open, with titled groups of label and value on one line; the decision in a sheet beside them, approval apart from refusal and cancellation | `Strip`, `Folder`, `Tabs`, `Group`, `Terms`, `Term`, `Sheet`, `Beside` |
| Settings | Summary, tabs, then sections whose fields are no wider than what is typed in them | `Facts`, `Tabs`, `Settings` |
| Things that open in place | One line per item with its state; the content opens under it | `Openable` |

- A summary is one row of facts between two hairlines, never a row of cards.
- On a wide screen the form that adds to a list, or decides on a record, stays in sight beside it.
- The supporting sentence says what the page is for in plain Persian. Decision IDs, permission keys, protocol names and implementation notes do not belong in it.

### 2.3 Buttons and actions

- One primary button per task area. Other actions are secondary; the least important one is a ghost button.
- A page with several tabs that share one form has one save action, placed in a footer that stays visible while scrolling and shown only on tabs that hold editable fields. It is disabled until there is something to save.
- Every button that starts a request is disabled while the request runs and exposes `aria-busy`. This also prevents duplicate submission.
- Use an overflow menu only when a row has two or more secondary actions. A single row action is a visible button whose accessible name includes the row subject.
- Destructive actions use a clear verb («لغو مجوز», «بازگردانی») and confirm when the result discards work or replaces stored configuration.

### 2.4 Forms

- Use `TextInput`, `SecretInput`, `SelectInput` and `TextArea`. Each label states whether the field is required («الزامی»), optional («اختیاری») or conditional («در صورت نیاز»).
- Hints and errors are tied to the control with `aria-describedby`; a failing control sets `aria-invalid`.
- Group related fields in `FieldGrid`: two columns where there is room, one column below about 36rem. A field is about as wide as its value.
- Secrets are write-only. A stored secret is shown only as «ذخیره شده»; the field is empty and leaving it empty keeps the stored value.
- Identifiers, hosts, codes and email addresses are LTR-isolated inside RTL text.
- After the session ends, an eligible form keeps its typed text as Decision D-181 allows: page memory only, the same operator, a fresh state and an explicit confirmation. A form with a secret, identity data or a file never does.

### 2.5 Status presentation

`Status` writes the state in words, with a mark whose shape differs per meaning, so a state never depends on colour: done or good, stopped or refused, waiting for a next step, and not known. An unknown result is never shown with the mark of a failure or of a success. A fact without a state, such as a count, has no mark. Keep distinct states distinct. For external connections, these are separate facts and never collapse into one «connected» label: configuration recorded, credentials accepted, service operational, environment, last successful check and last change. A filled form never implies a verified connection.

### 2.6 Tables and collections

- A list uses `Records.module.css`: the name of the record leads in 16px semibold, secondary facts sit under the fact they belong to, and five columns are normally enough. Headers are quiet, rows are divided by hairlines and there is no outer box.
- Where a record has a page, its whole row opens it through the one link on its name.
- Below 720px each record is a block of its own. Facts whose column title is hidden carry their label. The table roles are written in the markup, because a changed `display` drops them.
- A table that is still wider than its place scrolls in a labelled, keyboard-focusable region. The region is positioned, so visually hidden labels cannot widen the page.
- Offer only the sorting, filtering and pagination that the API supports. Counts and totals come from the API; never compute or invent them.
- Pagination shows the visible range and total in Persian digits, with «قبلی» and «بعدی».
- Codes from a backend (event, action, reason) are shown through a Persian label map. An unknown code shows a generic label («رخداد دیگر», «علت دیگر»), not the raw code.

### 2.7 Loading, empty and error states

Loading uses a status region. An empty collection says so in one sentence («موردی برای نمایش نیست.»). An error banner says what failed and, when possible, what to do next. A missing permission says which capability is missing in words, not as a permission key.

### 2.8 Persian UX writing

- Prefer short, familiar words over technical terms: «تنظیمات ایمیل» rather than «پیکربندی SMTP»; «سرویس مورد بررسی» rather than «اسکوپ بررسی اتصال»; «اطلاعات اتصال ثبت شده است» rather than «اطلاعات اتصال کامل است».
- Use the half-space (ZWNJ) in verb prefixes, plural suffixes and compounds: «می‌شود»، «پرونده‌ها»، «سرویس‌های»، «یک‌بارمصرف».
- Use the Persian «ی» and «ک», Persian digits in running text, and Jalali dates.
- Keep Latin terms only where the user must match them elsewhere (a host name, a service scope, an email address), and isolate them as LTR.
- Exception: the release-gate text "Secure SMTP storage is not ready." stays in English while [admin-panel.md](admin-panel.md) names it verbatim as the acceptance gate.

### 2.9 Help in place

A page may offer help beside the work: what the page is for, what its states mean and what to do next. It opens at the side on a wide screen and over the page on a narrow one, closes with Escape and returns focus. Help explains approved behavior only. It never replaces a label, a warning or a confirmation, and it holds no record data.
