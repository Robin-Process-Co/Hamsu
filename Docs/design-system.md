# Hamsu Design System

- Version: 0.1
- Status: Draft — proposed design baseline
- Applies to: User-facing PWA and Admin Website
- Implementation authorization: Not granted by this document

## 1. Purpose and Authority

This document defines a consistent visual language, component behavior, accessibility requirements, and Persian/English presentation rules for Hamsu.

It distinguishes three categories:

- **Confirmed requirements:** Explicit product-owner requirements and established architectural constraints.
- **Proposed design baseline:** Recommendations introduced by this document, pending acceptance.
- **Open decisions:** Items requiring verification or a separate product decision before implementation.

The document does not redefine business rules, permissions, financial calculations, authentication policies, identity-verification requirements, or workflow transitions. Their governing documents remain authoritative.

Creating or accepting this document does not establish that the documentation gate has passed, that the complete product model is documented, or that implementation is authorized.

## 2. Product Surfaces

### 2.1 User-facing PWA

The main Hamsu application is a Progressive Web App built on the established Next.js architecture.

Its design must support:

- Responsive browser access on mobile, tablet, and desktop.
- Installation where supported by the browser and operating system.
- Persian and English interfaces.
- RTL and LTR layouts.
- Touch, keyboard, and pointer interaction.
- A clear offline fallback.

PWA installation must remain optional. Users must be able to use supported online workflows through the browser.

Offline fallback does not authorize offline offer submission, payment confirmation, contract execution, or queued financial actions.

### 2.2 Admin Website

The Admin Panel is a web-based management website, not a PWA installation experience.

Its design prioritizes:

- Desktop workspaces and information-dense screens.
- Search, filters, queues, tables, and case review.
- Explicit permissions and scoped administrative actions.
- Clear audit context and required approval steps.
- Responsive access without hiding critical information or actions.

The Admin Website shares Hamsu's visual foundations and base components. It uses a separate application shell and denser workspace patterns.

This distinction does not prescribe a separate frontend framework or deployment change.

## 3. Confirmed Design Requirements

1. Persian rendering and RTL behavior are first-class requirements.
2. The interface supports Persian and English.
3. Icons use one consistent, standard, classic, monochrome family.
4. Emoji and multicolored illustrative icons must not replace interface icons.
5. The existing Hamsu logo determines the visual direction.
6. The user application and Admin Website remain explicitly distinguishable.
7. Layouts support a minimum viewport width of 320 CSS pixels.
8. RTL/LTR layouts use CSS logical properties.
9. Visual design must not imply permissions or workflow capabilities that the backend does not grant.

## 4. Brand Assets

### 4.1 Supplied Assets

- `Hamsu-H-Favicon-4096.webp`
- `Hamsu-H-Logo-EN-8192.webp`
- `Hamsu-H-Logo-FA-8192.webp`

### 4.2 Logo Usage

- Use the Persian wordmark in the Persian interface and the English wordmark in the English interface.
- Use the standalone symbol for compact application contexts and app-icon preparation.
- Preserve the original aspect ratio, lettering, proportions, and colors.
- Do not reconstruct the wordmark using a text font.
- Do not mirror the logo when switching between RTL and LTR.
- Place the supplied dark-colored wordmarks on white or sufficiently light backgrounds.
- Use an approved reversed logo on dark backgrounds. Do not assume that such an asset already exists.
- Do not interpret the attachment viewer's apparent background as a brand color.

Proposed clear space: at least one-quarter of the displayed symbol height around the complete lockup. Final minimum display sizes require review at actual interface sizes.

The supplied standalone image is source artwork. Browser favicons, install icons, and maskable icons require suitable exports and visual checks; the source file is not automatically a complete PWA icon set.

## 5. Color System

### 5.1 Status of Color Values

The following palette is a **proposed visual approximation** informed by the supplied logo. Its hexadecimal values were not obtained through pixel-level color extraction.

Before production acceptance:

1. Verify the actual brand colors against the original artwork.
2. Measure contrast for each permitted foreground/background combination.
3. Check interaction states, charts, and focus indicators.
4. Record any adjusted interface colors separately from the original logo colors.

### 5.2 Foundation Tokens

| Token | Proposed value | Intended use |
|---|---|---|
| `color.brand.navy` | `#0D3547` | Brand headings, identity areas, current row of the admin navigation |
| `color.brand.teal` | `#00857D` | Brand accents and selected indicators |
| `color.action.primary` | `#006B64` | Primary buttons and interactive emphasis |
| `color.action.primaryHover` | `#005B55` | Primary action hover |
| `color.action.primaryPressed` | `#004D48` | Primary action pressed state |
| `color.surface.selected` | `#E8F5F2` | Selected rows, active steps, selected options |
| `color.surface.page` | `#F5F7F9` | Application background |
| `color.surface.default` | `#FFFFFF` | Cards, forms, tables, dialogs |
| `color.surface.subtle` | `#EEF2F5` | Secondary sections and neutral hover states |
| `color.text.primary` | `#172B36` | Body text and important values |
| `color.text.secondary` | `#526570` | Supporting text and descriptions |
| `color.text.inverse` | `#FFFFFF` | Text on approved dark surfaces |
| `color.border.subtle` | `#DCE5E9` | Decorative separators and card boundaries |
| `color.border.control` | `#7A8D97` | Input and interactive-control boundaries |
| `color.focus.ring` | `#006B64` | Focus indicator on light surfaces |

A subtle separator is not automatically suitable as the only boundary of an input or interactive control.

### 5.3 Semantic Status Tokens

| Meaning | Foreground | Background |
|---|---|---|
| Success | `#166534` | `#F0FDF4` |
| Warning / action required | `#92400E` | `#FFFBEB` |
| Error / rejected | `#B91C1C` | `#FEF2F2` |
| Information | `#1E40AF` | `#EFF6FF` |
| Neutral / pending | `#526570` | `#EEF2F5` |

These are proposed combinations, not a completed accessibility certification.

Every status must include a meaningful text label. Add an icon where helpful. Do not communicate status through color alone.

A successful request, verified identity, approved company, and permission to participate are different domain facts. They must not be collapsed into a single green status.

### 5.4 Color Distribution

- Keep most content surfaces white or light neutral.
- Use navy to establish hierarchy and brand identity.
- Reserve dark teal primarily for actionable emphasis.
- Use saturated colors sparingly in data-heavy workspaces.
- Avoid gradients behind financial values, forms, and long text.
- Use the same semantic meaning for a color across both product surfaces.

Dark mode is outside this proposed baseline and requires a separate token set and validation.

## 6. Typography

### 6.1 Proposed Font

Use **Vazirmatn** as the proposed primary interface family for Persian and English, subject to asset, licensing, and rendering verification.

- Prefer self-hosted font files.
- Use a consistent type system across both languages.
- Verify Persian and Arabic character coverage, Latin text, punctuation, and mixed-script rendering.
- Preserve usable system-font fallbacks while the primary font loads.
- Do not depend on a remote font provider for essential interface rendering.

Font selection is a proposal, not an existing architectural decision.

### 6.2 Proposed Type Scale

| Role | Size | Weight | Line height |
|---|---|---|---|
| Page title | 28–32 px | 700 | 1.5 |
| Section title | 22–24 px | 600 | 1.5 |
| Card title | 18–20 px | 600 | 1.6 |
| Body | 16 px | 400 | 1.8 |
| Field label | 14–16 px | 500 | 1.7 |
| Supporting text | 14 px | 400 | 1.7 |
| Dense admin table | 14 px | 400 | 1.6 |
| Caption | 12 px | 400 | 1.6 |

Use relative units in implementation to support user scaling. Keep primary form-entry text at least 16 CSS pixels.

Avoid artificial letter spacing in connected Persian text. Do not use small captions for critical financial values, validation errors, or required instructions.

Use tabular numeric glyphs where supported for aligned financial and operational columns.

## 7. Persian, RTL, and Localization

### 7.1 Direction and Structure

- Set document language and direction for the active locale.
- Use logical properties for spacing, alignment, borders, and positioning.
- Keep DOM order meaningful for reading and keyboard navigation.
- Do not reverse content through visual styling when that breaks reading order.
- Localize navigation, validation messages, accessible names, empty states, and notifications.
- Do not build translated sentences by concatenating fragments.

### 7.2 Mixed-direction Content

Isolate emails, URLs, passport numbers, identifiers, reference codes, and similar values from surrounding Persian text.

Use direction isolation and appropriate field direction rather than inserting arbitrary spaces or manually reversing characters.

Test:

- Persian labels followed by Latin identifiers.
- Parentheses and punctuation around mixed-script values.
- Copying and pasting complete identifiers.
- Truncation and selection of mixed-direction text.
- Inline dates, amounts, and status labels.

### 7.3 Persian Text Integrity

- Render connected letters correctly.
- Preserve zero-width non-joiners where meaningful.
- Avoid clipping ascenders, descenders, and diacritics.
- Do not apply identifier normalization indiscriminately to names or free text.
- Keep user-entered content intact unless a documented normalization rule applies.
- Authentication and account-security wording (2026-12-23, TASK 13F; no new decision): Persian interface text says «رمز عبور» for a password, never «گذرواژه» or «کلمه عبور», in the Main PWA, the Admin sign-in and the Keycloak theme, including Keycloak's built-in password messages, which the theme overrides. A page title, its navigation label and its breadcrumb use the same name (for example «امنیت و روش‌های ورود» / "Security and sign-in"). Credentials of external services that are not a person's password (an application secret, an SMTP account) keep their own terms.

### 7.4 Numerals

Proposed presentation policy:

- Use Persian numerals for ordinary localized Persian interface values.
- Use Latin numerals in the English interface.
- Preserve the required representation of technical identifiers and machine-readable values.
- Support Persian and Arabic-Indic digit entry in numeric fields where the domain permits, normalizing to the backend's canonical representation.
- Make identifier and OTP behavior explicit rather than assuming that every numeric-looking string is a number.

Final field-level numeral policy remains subject to domain verification.

### 7.5 Dates and Time

- Preserve the established server timestamp and UTC-storage rules.
- Present local time using `Asia/Tehran` where required by the governing documents.
- Persian interfaces use the Jalali calendar for every date input and ordinary date presentation (owner-approved 2026-12-23, TASK 13).
- English interfaces use the Gregorian calendar (owner-approved 2026-12-23).
- Main, Admin and the applicable authentication pages present dates and times the same way; §11.5 defines the shared input.
- Label the calendar when ambiguity matters.
- Preserve required legal or source-document dates and provide an equivalent representation only where permitted.
- Show absolute timestamps for deadlines and consequential events; relative time alone is insufficient.

Calendar selection is a presentation proposal and must not alter stored timestamps or contractual deadlines.

### 7.6 Financial Values

- Use the amount, precision, rounding, and currency rules from the governing financial documents.
- Do not use binary floating-point arithmetic to derive authoritative monetary values.
- Always show the relevant currency or unit.
- Do not assume every amount is denominated in IRR.
- Do not convert between rial and toman implicitly.
- Keep minus signs, decimal separators, and grouping unambiguous in RTL.
- Provide complete values when a compact display is used.

## 8. Iconography

### 8.1 Proposed Family

Use **Material Symbols Outlined** as the proposed standard icon font, subject to final selection and licensing verification.

Proposed settings:

- Outlined style.
- Fill: 0.
- Weight: 400.
- Grade: 0.
- Standard interface size: 24 px.
- Compact contextual size: 20 px where legible.

Use one family consistently. Do not mix it with emoji, multicolor symbols, unrelated icon fonts, or decorative pictograms.

### 8.2 Behavior and Accessibility

- Inherit a single foreground color from the component.
- Hide decorative icons from assistive technologies.
- Give icon-only buttons localized accessible names.
- Use visible labels for important or unfamiliar actions.
- Tooltips supplement accessible names; they do not replace them.
- Mirror only directional icons whose meaning changes with layout direction.
- Do not mirror logos, checkmarks, document symbols, or icons representing fixed real-world directions.
- Ensure font loading does not expose ligature words as user-facing content.

An SVG export from the selected family may be used when needed for reliable rendering, while preserving the same visual style.

## 9. Layout and Visual Foundations

### 9.1 Spacing

Use a proposed 4 px spacing base:

`4, 8, 12, 16, 24, 32, 40, 48, 64`

Typical defaults:

- Mobile page gutter: 16 px.
- Desktop page gutter: 24–32 px.
- Card padding: 16–24 px.
- Related field spacing: 16 px.
- Section spacing: 24–32 px.

### 9.2 Responsive Layout

Proposed layout thresholds:

| Range | Typical behavior |
|---|---|
| 320–767 px | Single-column forms and compact navigation |
| 768–1023 px | Adaptive tablet layouts |
| 1024 px and above | Desktop workspaces and persistent admin sidebar |

These are layout thresholds, not browser-support commitments. Components must respond to available space rather than device labels alone.

Avoid horizontal page scrolling. Wide data tables may use a clearly bounded horizontal scroll region.

### 9.3 Shape and Elevation

Proposed radii:

- Inputs and buttons: 8 px.
- Cards: 12 px.
- Dialogs: 16 px.
- Pills: reserved for badges and compact status indicators.

Use light borders and restrained shadows. Elevation should explain layering, such as a dialog above a page, rather than decorate every card.

### 9.4 Motion

Use brief transitions, typically 120–200 ms, for local state changes.

Respect reduced-motion preferences. Never rely on animation alone to explain progress, errors, or completion.

### 9.5 Authentication area logo introduction (scoped milestone)

**Status:** Proposed behavior for the main-plane PWA authentication area only. Not final brand approval. Not a claim of accessibility conformance. Does not authorize backend authentication implementation or Admin Website changes.

When a browser tab first enters the authentication area (`/auth/login` or `/auth/register`), the PWA may show a short branded logo transition before the requested route content:

| Phase | Proposed duration |
|---|---|
| Logo fade-in | ≈ 400 ms |
| Brief hold | ≈ 150 ms |
| Transition to the authentication screen | ≈ 200 ms |
| Complete introduction budget | under ≈ 900 ms |

Rules:

- Use the supplied locale wordmark (`Hamsu-H-Logo-FA-8192` / `Hamsu-H-Logo-EN-8192`) on a white or very light background. Load its 480-pixel derivative, not the source file. Do not redraw the logo or replace the wordmark with typed text.
- The introduction is a brand transition, not a network-loading gate. It must not wait for API responses, provider availability, or font downloads.
- Show at most once per browser-tab session for initial entry into the authentication area. Use a safe session-scoped client mechanism that stores no credentials or authentication state. If session storage fails, degrade gracefully.
- Do not replay when switching between login and registration, going back, correcting validation errors, or submitting a form.
- Do not show on password-recovery routes, verification-provider callbacks, or authenticated pages.
- Honor `prefers-reduced-motion` by skipping the animated introduction and showing the requested screen immediately.
- If the logo asset fails to load, skip the introduction and show the form.
- Keep rendering SSR-safe: do not read browser storage during server rendering; preserve a readable server-rendered form fallback; avoid hydration mismatches for locale/direction.
- Do not intercept input, leave invisible focusable controls, or announce decorative branding as application progress.
- A direct registration URL must open registration after the introduction (or immediately when the introduction is skipped).

**Implementation note (PWA):** The introduction uses a CSS `@keyframes` fade-in (~400 ms) started after a double `requestAnimationFrame` so the first paint remains opacity 0 (avoids mounting already-visible). Overlay fade-out uses the ~200 ms out phase. Session replay rules and reduced-motion skip above remain authoritative.

**Unresolved integration:** Keycloak session issuance after successful auth remains Decision **D-126** linkage work. Auth screens must fail closed without simulating successful sign-in, registration, OTP delivery, or verification when dependencies are unavailable.

## 10. Application Shells

### 10.1 User PWA Shell

- Light header and content surfaces.
- Localized logo and clear page title.
- Compact primary navigation.
- Mobile bottom navigation only when justified by the approved information architecture.
- Consistent location for account status and required next steps.
- Clear indication when the account has limited capabilities.

Do not invent navigation destinations for undocumented future user stories. The accepted Main PWA inventory and dashboard composition are in `main-menu.md` (Decision D-137). That inventory does not approve a destination for production until it is implemented, authorized, and operational. Admin navigation remains separate. Decision D-138 describes hidden, read-only, and full design modes for one adaptive dashboard. Those modes are not activated. Proposed amendments in `access-policy-management.md` §10 are not additional visual modes and are not live destinations. When a mode is later shown, use text and a monochrome icon as well as color, in the active locale and direction. Do not explain a restriction the server did not authorize. Design review uses real presentation components and synthetic data only. It is not a live route, a real role, or a privileged bypass.

### 10.2 Admin Website Shell

- The navigation column, the workspace and the page heading follow `admin-design-system.md` §§1.6 and 1.7, which own them. The Admin Panel is in Persian; its navigation column is light and on the right.
- Persistent context for the current section and record.
- Search and filters suited to the active workspace.
- Explicit action permissions and approval states.

Place the supplied dark wordmark on a light area only.

Administrative access to a page or queue does not imply permission to approve, reject, confirm payment evidence, or modify identity records.

## 11. Component Standards

### 11.1 Shared States

Interactive components must define applicable states:

- Default.
- Hover.
- Focus-visible.
- Pressed.
- Selected or checked.
- Disabled.
- Loading.
- Invalid.
- Read-only.

Hover must not be required to discover essential actions. Disabled controls must not be the only explanation of a restriction.

### 11.2 Buttons

| Variant | Purpose |
|---|---|
| Primary | Main action in the current task area |
| Secondary | Supporting action with visible boundary |
| Tertiary | Lower-emphasis action |
| Destructive | Action with destructive consequences |

- Prefer one visually dominant action per task area.
- Use verb-based, localized labels.
- Show progress during submission and prevent accidental repeat activation.
- Preserve button dimensions when showing a spinner.
- Client-side loading behavior does not replace server-side duplicate protection.

### 11.3 Form Fields

Every field requires:

- A persistent visible label.
- Required or optional indication consistent with the form.
- Appropriate input type and input mode.
- Help text where format or purpose is not obvious.
- Programmatically associated validation feedback.

Placeholders are examples, not labels.

Do not clear valid user input after an error. On failed submission, provide an error summary for long forms and move focus appropriately.

**Field direction, digit entry and editing (2026-12-22, TASK 13E; owner-authorized permanent standard).** These rules apply to the PWA, the Keycloak login theme and, through `Docs/admin-design-system.md` §1.8, to the Admin Website.

*1. Direction follows the value, not the locale.*

- Left-to-right values: email addresses, Latin login names, passwords, domestic and international phone numbers, national and corporate IDs, passport numbers, registration numbers containing Latin characters, postal codes, URLs, domains, IP addresses, SMTP hosts and ports, client IDs and secrets, access and refresh tokens, API keys, technical IDs and references.
- Set `dir="ltr"` and physical `text-align: left` on the editable control itself, in every state: empty, placeholder, focused, filled, invalid, disabled, autofilled and revealed. An email starts typing at the left edge even on a Persian page.
- The label, description, help text, error and form container keep the page direction. Persian forms stay RTL.
- OTP and TOTP controls are LTR for digit order, editing and paste. Dedicated code controls keep centered digits (§11.4). Ordinary technical fields are left-aligned.
- Persian prose is RTL and right-aligned, English prose LTR and left-aligned. Mixed free text, such as a search box that takes a name or an email, uses `dir="auto"` with natural alignment.
- Keep punctuation, parentheses, a leading `+` and leading zeros intact.
- Isolate embedded values with `<bdi>` or `dir="ltr"` plus `unicode-bidi: isolate` in text, tables, tooltips, breadcrumbs, messages, notices, confirmations, modals and read-only values. Copy actions copy the value itself.

*2. Digits and identifiers.*

- Where digits are allowed, accept Persian (۰–۹), Arabic-Indic (٠–٩) and Latin digits. Map them to Latin digits on the client as the user types, and again on the server before validation, uniqueness checks and storage. A filter such as `/\D/` alone is not enough, because it deletes Persian digits.
- Identifiers are strings with `inputMode` and `autocomplete`. Never use `type="number"` for identifiers.
- Never trim, transliterate or transform passwords, opaque tokens or secrets.
- Localize ordinary numbers, dates, times and calendar labels. Use Jalali dates and Asia/Tehran time as documented, without changing stored instants.

*3. Editing.* A value field must edit like an ordinary LTR field from the first character:

- initial caret position, and continued typing after the first character;
- insertion in the middle;
- selection and replacement;
- Backspace and Delete;
- Home and End;
- copy and paste;
- autofill and password managers;
- mobile keyboards;
- reveal and hide;
- focus kept across re-renders;
- placeholders;
- long values scrolling from the start.

Reserve space for icons, prefixes, suffixes and visibility toggles on the side where they actually render, so the value never runs underneath them.

*4. Field standards.*

- Use one control height, width scale, label association, required/optional marker, focus ring and accessible error pattern.
- Long forms show an error summary. Focus moves to the first invalid control, revealing its tab first.
- Enter submits; Escape closes overlays. Tab order follows the visual order.
- Duplicate submits are blocked while a request is pending. A disabled action explains why.
- Valid inputs survive recoverable errors and tab changes. Unsaved edits are protected, but sensitive drafts are never persisted, and secure logout is never blocked.
- A save or check states which settings it affects.

*5. Visual polish.*

- Check one-pixel and baseline alignment, icons, borders, padding, line height, truncation and unnecessary scrolling.
- Check pointer, hover, active and focus states, empty views and table columns.
- Check Persian punctuation and half-spaces.
- Intrinsically wide tables scroll horizontally in a labeled region.
- Touch targets are at least 44 px where required: logout, account menu, breadcrumbs, drawer close and password toggles.

*6. Evidence.*

- Unit tests cover the digit mapping on the client and server.
- `infra/scripts/ltr-field-regression.e2e.mjs`, run by the `ltr-field-regressions` CI job on production builds, types into real controls. It asserts computed direction, resolved alignment, the first character's visual position, keyboard editing, paste, digit normalization, password reveal and long-value scrolling.
- Keycloak pages are covered by the isolated VPS acceptance.
- Screenshots or DOM attributes alone are not evidence.
- Use only the synthetic values `user@example.com`, `+989123456789`, `0012345678`, `۰۹۱۲۳۴۵۶۷۸۹`, `٠٩١٢٣٤٥٦٧٨٩`, `https://example.com` and `smtp.example.com`. Traces and screenshots must not contain credentials, QR seeds, OTPs, tokens, personal data or authentication URL parameters.
- Mobile soft keyboards, password managers and browser autofill cannot run in CI. Report them as untested until checked on a device.

### 11.4 Password and OTP Inputs

- Support password managers and appropriate autocomplete attributes.
- Allow paste unless an explicit, justified requirement says otherwise.
- Provide an accessible password-visibility control in its own slot beside the value. Password text stays left-to-right and must not run under the icon. In a Persian layout the control sits on the left; in an English layout it sits on the right.
- Prefer a single logical OTP input, even if visually segmented. Use the same control height, radius, border, and focus ring as other text fields, with centered digits.
- Show server-authoritative OTP time remaining as minutes and seconds.
- Authentication pages include a Home control outside the card, aligned to the viewport edges with the page gutter rather than to the form column. Persian places Home at the top right and the language switcher at the top left. English reverses that pair. On the desktop navy panel the Home icon uses the inverse text color so it stays visible. Home returns to the public homepage in the selected language. It does not submit the form or sign the user out.
- Support pasting a complete OTP and platform autofill where available.
- Obtain OTP length, expiry, resend timing, attempt limits, and recovery behavior from the authentication specification.
- Display server-authoritative timing and outcomes.

Do not introduce new password rules or account-existence disclosures through interface copy.

### 11.5 Selectors and Date Inputs

Use accessible selection controls appropriate to list length and search needs.

Date inputs must identify the active calendar, allow understandable keyboard entry, and make invalid dates clear without silently changing the submitted value.

**Shared date input (2026-12-23, TASK 13; owner-approved calendar policy).** Every date-only input uses the shared `DateField` (Main: `frontend/src/components/ui/DateField.tsx`, conversions in `frontend/src/lib/date/calendar.ts`). Native `type="date"` inputs are not used, because they follow the browser's calendar and locale instead of the page's.

- **Calendar.** Jalali on Persian pages, Gregorian on English pages, for every date input including the visual-KYC birth date (owner decision 2026-12-23). When a provider or document contract needs another calendar, the field still collects the locale's calendar and the page converts the canonical ISO date at the API boundary, for example the visual-KYC birth date sent to the provider as Jalali `yyyy/mm/dd` through `isoToJalaliText`. The `calendar` prop override stays available but no screen uses it.
- **Canonical value.** The field emits an ISO `YYYY-MM-DD` Gregorian string; `""` when empty; otherwise the person's text unchanged, which never matches the ISO form, so the existing ISO validators reject it. Database and API formats do not change. Where an external contract needs another form (Finnotech's Jalali `yyyy/mm/dd`), convert at submission.
- **Date only.** Conversions use day numbers and never a local-time `Date`, so a value cannot move by a day across time zones. Reading forms of a Gregorian date are formatted in UTC. "Today" is the person's local calendar date.
- **Typing.** Year first, separated by `/`, `-`, `.` or spaces, in Persian, Arabic-Indic or Latin digits. The text is shown left-to-right and isolated, in Persian digits on Persian pages. Impossible dates, including 30 Esfand in a common year and 29 February in a common year, are invalid; leap years follow the official Jalali calendar and the Gregorian rules.
- **Calendar popover.** A trailing calendar button opens a non-modal dialog with previous/next month buttons, month and year selects, and a day grid whose week starts on Saturday (Jalali) or Monday (Gregorian). Arrow keys move by day and week (mirrored in RTL), Page Up/Down by month, Shift+Page Up/Down by year, Home/End to the week's ends; Enter or Space picks; Escape closes and returns focus to the button. `min` and `max` disable days outside the range. On opening, the whole popover is scrolled into view (nearest edge, with a 16 px margin) before focus moves to the day, so a field near the bottom of the viewport never shows only the focused row (2026-12-23, TASK 13F).
- **Visible format hint.** The field always shows the format and calendar under the control; the placeholder is only an example.
- **Integration contract for other features.** Pass `value`, `onChange`, `locale` (`router.locale`), `labels` (use `dateFieldLabels(t)` from `common:date.*`), and optional `min`, `max`, `calendar`, `required`, `helpText` and `error`. Validate the emitted value with the ISO validator of the owning feature. Do not copy the conversion code.

### 11.6 Cards and Status Badges

Cards group related information. Avoid unnecessary nested cards.

Badges describe states using explicit labels. Long explanations belong in adjacent text or a dedicated status panel.

### 11.7 Tables

- Provide meaningful headers and accessible table semantics.
- Align numeric values consistently.
- Keep units visible.
- Preserve filters and selection when practical during review.
- Distinguish loading, empty results, permission restrictions, and failures.
- Expose full truncated values through an accessible mechanism.
- Mask sensitive values according to permissions.
- Make sorting and pagination state clear.
- Offer only the sorting, filtering and pagination the API contract supports. Show counts and totals from the source; never compute or invent them.

Compact admin density must preserve legibility and usable interaction targets.

### 11.8 Dialogs and Drawers

- Use clear titles and action labels.
- Move focus into the opened surface and restore it when closed.
- Contain keyboard focus for modal dialogs.
- Provide an accessible close action.
- Handle unsaved input explicitly.
- Explain consequences before destructive or consequential actions.

Confirmation dialogs must not replace required authorization, justification, or independent approval.

### 11.9 Notifications

Use inline messages for field and workflow problems, banners for persistent page-level conditions, and transient notifications for brief feedback.

Critical failures, required actions, and legal consequences must remain available after a transient notification disappears.

Never show a success state until the authoritative service confirms the outcome.

### 11.10 Uploads

Upload components must show applicable file types, maximum size, progress, and rejection reasons before or during selection.

Support keyboard-accessible file selection; drag and drop is optional.

A page that needs a short recording of the person offers it in the page where the browser can record in an accepted format, and always keeps the file field beside it. The camera opens only on the person's own click, without the microphone when sound is not needed, and goes off when the recording ends, the page is hidden, the step is left or the form is sent. A countdown of three seconds, which can be cancelled, comes before the recording. The person sees the recording before sending it. A very short, dark or glaring recording leads to advice to record again; it is an estimate of the page and refuses nothing. The recording stays in memory. Component: `SelfieRecorder` in the Main PWA.

Derive limits from the specific workflow. The documented 5 MB video limit applies to the relevant visual-verification integration and must not become a universal upload limit.

Distinguish upload receipt, processing, security checks where applicable, and final acceptance. Do not display acceptance while required checks remain pending.


### 11.11 Tabs

Added 2026-12-21 (TASK 12B). The Main component is `frontend/src/components/ui/Tabs.tsx`; the Admin one is described in [admin-design-system.md](admin-design-system.md) §2.1. Both follow these rules.

- A long page is divided (D-292): when related sections would stack beyond about two screens, they become tabs, with the key facts, the state and the main action above or beside them. One tab level only. A page that is short enough stays whole, and a sequence of steps, such as registration or identity verification, is a wizard and not tabs. Public marketing pages are not divided.
- Use tabs only for peer views of one page or one collection. Commands are buttons, navigation is links, ordered steps use a step indicator, and narrowing a list is a filter.
- Appearance: a baseline divider under the row and a primary-color underline on the selected tab. Each tab is at least 44px tall. The row scrolls horizontally when it overflows.
- Keyboard: arrows follow the visual order in RTL and LTR, Home and End jump to the ends, and only the selected tab is in the Tab order. Tabs and panels reference each other with `aria-controls` and `aria-labelledby`.
- The selected tab is kept in the URL, so it can be linked to and stays after a refresh, navigation and a successful submission. It holds only a validated tab id. Never place form values, credentials or identifiers in the URL.
- Keep hidden panels mounted so edits survive switching. Warn before discarding unsaved edits. Mark a tab that holds a failing field, open it on submit and focus the first failing field.
- Labels come from the locale files in both languages.
- In Main, `usePageTab` (`frontend/src/lib/ui/usePageTab.ts`) keeps the tab in `?tab=` and opens the tab of an in-page target, so a link such as `/market/{id}/compete#my-offer` still arrives. The shell asks before typed text is lost by leaving a page (`useLeaveGuard`); the way to sign-in never asks.
- A tab that cannot be opened yet stays in the row and says why; the same reason also stands as visible text in the tab that leads to it. A count that needs attention, unsent text and a failing field are marked by colour and in words. A row that continues beyond the screen fades at that edge and shows a part of the next tab. A page with one section has no tab row.
- The UX audit refuses a signed-in page longer than 2000px at 1440px. The steps of registration are exempt.

### 11.12 Page Composition

An authenticated page shows, in order: its title, one short sentence on what the page is for, page-level status messages, then its content sections. The sentence uses plain language: no decision IDs, permission keys or implementation notes. Each task area has one primary action.

## 12. Authentication and Verification Patterns

The registration/authentication specification controls field sequence, duplicate handling, recovery, OTP behavior, and account creation.

This design system defines their presentation:

- Show the current step and preserve an understandable path forward.
- Keep registration completion separate from identity verification and participation eligibility.
- Explain limited-dashboard access and the next required action.
- Distinguish email verification, mobile access verification, identity verification, company verification, and representative authority where applicable.
- Represent pending review, action required, rejection, retry, and provider interruption as separate states when supported by the workflow.
- For Iranian Visual KYC (Decision D-118), present in-PWA live-video capture and clear submission/progress/failure states for the Finnotech direct-API path; do not imply a Finnotech-hosted redirect unless separately evidenced.
- During documented provider unavailability (Decision D-120), show a clear temporary-unavailable / try-later message; do not present unavailability as rejection; do not imply automatic queueing or auto-resume.
- When a workflow still uses an external provider page, show a clear handoff and restore context on return.
- Do not mark a check successful solely because capture completed, a file uploaded, or the user returned from a provider page.
- Make support-assisted review available only through the documented workflow and authorized roles.

Do not add universal video or live-call requirements for foreign applicants through interface design.

Material changes to verified information must trigger the presentation of any required revalidation state defined by the governing specification.

## 13. Financial and Administrative Workflows

Before consequential submission, show the relevant amount, currency, subject, and action consequences.

Where the workflow requires a review step, present a readable review screen and an explicit final action.

- Do not imply that uploaded payment evidence equals confirmed payment.
- Do not imply that a submitted request equals approval.
- Do not infer final authority from access to a queue.
- Display required justification and approval steps without bypass options.
- Show record identifiers and timestamps needed to understand the action.
- Keep audit-event presentation distinct from editable business fields.
- Avoid optimistic success for financial confirmation, identity approval, and contract transitions.

If the outcome is unknown after a network interruption, show an uncertain or pending state and retrieve the authoritative status before encouraging a repeat submission.

## 14. Loading, Empty, Error, and Offline States

| State | Required behavior |
|---|---|
| Initial loading | Preserve layout and announce progress accessibly |
| Background refresh | Keep existing information visible and identify stale data where relevant |
| Empty dataset | Explain that no records exist and show an authorized next action |
| No filter matches | Offer a clear way to adjust or reset filters |
| Validation failure | Explain the specific correction near the affected input |
| Service failure | Preserve input and provide a safe recovery action |
| Access denied | Explain the restriction without exposing protected information |
| Session expiry | Explain the need to sign in again. Typed input is kept only as Decision D-181 allows: eligible forms, page memory only, no automatic resend |
| Offline | Identify unavailable operations and offer connection recovery |
| Unknown submission outcome | Retrieve status before enabling potentially duplicate consequential actions |

Sensitive authenticated pages, identity documents, financial responses, and administrative records must not be added to general service-worker caches by default.

Cache only an explicitly approved resource allowlist. The detailed cache and session policies remain subject to architecture and security review.

## 15. Accessibility

Proposed acceptance target: **WCAG 2.2 Level AA** for the supported product scope. This target is not a claim of existing conformance.

Requirements include:

- Full keyboard operation and meaningful focus order.
- Visible focus that is not obscured by sticky elements or dialogs.
- Text contrast of at least 4.5:1 for normal text and 3:1 for qualifying large text.
- At least 3:1 contrast for applicable control boundaries and meaningful graphical elements.
- A project target of 44 × 44 CSS px for primary touch targets; any smaller targets require documented accessibility validation.
- Readable text at 200% zoom and reflow at an equivalent width of 320 CSS px, allowing necessary two-dimensional data regions.
- Accessible names, roles, states, and validation associations.
- Status announcements without unnecessary focus changes.
- No dependence on color, hover, animation, or icons alone.
- Support for reduced motion and forced-color environments.
- Manual checks with assistive technologies in Persian and English.

## 16. Charts and Data Visualization

- Provide a title, units, time range, legend where needed, and a readable textual or tabular alternative.
- Use labels, shapes, or line styles in addition to color.
- Do not use unrelated status colors merely to decorate series.
- Show loading, stale data, and missing data explicitly.
- Keep date direction and chronological interpretation understandable in both locales.
- Do not mirror a chart automatically without reviewing its meaning.
- Do not truncate financial axes in a way that misrepresents differences.

## 17. Technical Integration Boundaries

The established frontend baseline is Next.js with SSR, bilingual presentation through `next-i18next`, and logical-property-based RTL/LTR layouts.

The established production MVP uses the Next.js Node server with standalone output. This design document does not change that deployment decision.

Design implementation should:

- Centralize semantic tokens rather than scatter raw values through components.
- Share base components across the PWA and Admin Website.
- Keep business logic outside visual primitives.
- Ensure localized rendering is consistent between server and client.
- Preserve semantic HTML and native browser behavior where suitable.
- Avoid introducing a second component system without a documented need.

No component library or CSS framework is selected by this draft. Selection requires verification of the current repository and evaluation of RTL, accessibility, SSR, maintainability, and licensing.

## 18. Component Documentation Contract

Each documented component should include:

1. Purpose and appropriate usage.
2. Variants and sizes.
3. Interaction and validation states.
4. Keyboard behavior and accessible semantics.
5. Persian, English, RTL, and LTR examples.
6. Responsive behavior.
7. Content rules and error examples.
8. Token dependencies.
9. Known limitations.
10. Links to relevant workflow requirements.

Documentation coverage will grow as user stories are added. A component catalog does not establish that every domain journey or data model is complete.

## 19. Design Validation Checklist

Before accepting the baseline or a component:

- [ ] Identify whether it applies to the PWA, Admin Website, or both.
- [ ] Verify the relevant business rules and permission boundaries.
- [ ] Confirm brand colors against source artwork.
- [ ] Measure permitted color combinations for contrast.
- [ ] Review Persian shaping, punctuation, and half-space rendering.
- [ ] Review mixed-direction text and copy/paste behavior.
- [ ] For every new or changed form (2026-12-22, TASK 13E): classify each field as an LTR value, page-language prose or mixed text (§11.3). Confirm `dir` and alignment on the control in every state, Persian/Arabic-Indic digit normalization on client and server, keyboard editing and paste, reserved icon space, and a regression in `infra/scripts/ltr-field-regression.e2e.mjs` or the VPS acceptance.
- [ ] Verify Persian and English content without truncation or clipping.
- [ ] Check keyboard, focus, screen-reader, zoom, and reflow behavior.
- [ ] Review loading, empty, error, disabled, pending, and offline states.
- [ ] Confirm sensitive-data masking and caching behavior.
- [ ] Review consequential actions and uncertain submission outcomes.
- [ ] Verify logo and icon readability at actual display sizes.
- [ ] Record unresolved decisions without presenting them as approved.

These are future acceptance activities. This document does not report that they have been executed.

### 19.1 Interaction and visual quality standard (2026-12-23, TASK 13E; owner-authorized permanent standard)

Applies to every new or materially changed Main, public, authentication and Keycloak-theme page, and through `Docs/admin-design-system.md` §1.10 to the Admin Panel. These rules refine this document and never replace its tokens, components or the Hamsu brand. Agent workflow requirements (the `design-taste-frontend` skill, screenshots outside Git, no external preview without owner authorization) are in the root `CLAUDE.md`.

*Hierarchy and density.*
- Each page starts inside its task: the first screen shows the user's current state and the next action, not a decorative hero, illustration or marketing copy. On the dashboard the welcome banner carries the functional verification-progress panel (or approved facts, or a server restriction), never an illustration.
- Group each label, value and unit at reading size. Put evidence next to answers and the effect of an edit next to the edit. Explain every block in one plain sentence when its purpose is not obvious.
- Avoid wasted whitespace, card trios that repeat one idea, badges or glows as decoration, eyebrow labels, uppercase monospace labels, numbered section ornaments and routine arrows. Use one-color monochrome icons (§8 of `agent.md`).
- Use the type scale and spacing tokens only. Adjust widths and line breaks before tightening type.

*Interaction.*
- Keep controls beside the results they change. Preserve the user's choices, focus and scroll position across tab changes, validation and re-renders; return focus to the trigger when a menu, drawer or dialog closes.
- Every interactive element has visible hover, active, focus-visible and disabled states; disabled controls explain why. Prevent duplicate submits and show progress on the control that started it.
- Tabs follow the WAI-ARIA tabs pattern (arrow keys, Home/End, `aria-selected`, labelled panels). When a submit fails, reveal the tab holding the first invalid field and focus that field.
- Motion is short, affects only the changed object and is removed under `prefers-reduced-motion`. Keep native scrolling, keyboard and touch behavior.
- Tables: labelled horizontal scroll for intrinsically wide data, readable column widths, no truncation of identifiers without a full-value tooltip or detail view.

*Responsive and bidirectional.*
- Recompose layouts for phones rather than shrinking them: 390 px and 1440 px are the minimum review widths; the drawer and menu must remain reachable and 44 px touch targets hold on phones.
- Persian RTL and English LTR are reviewed separately. Field direction follows §11.3.

*Acceptance (add to every applicable change).*
- Rendered screenshots at desktop and phone width, in Persian and, where the page is bilingual, English; reviewed by eye for hierarchy, alignment, cropping, wording and half-spaces. A successful build or a zero-overflow check alone is not acceptance.
- Representative before/after screenshots for significant changes, kept outside Git and free of secrets, OTPs, tokens and personal data.
- Keyboard pass of the main action, tab order and focus return.

## 20. Open Decisions

| Item | Current status | Required resolution |
|---|---|---|
| Exact logo colors | Not technically extracted | Verify against original artwork |
| Interface palette | Proposed | Validate contrast and obtain acceptance |
| Vazirmatn | Proposed | Verify assets, licensing, rendering, and acceptance |
| Material Symbols Outlined | Proposed | Verify assets, loading behavior, and acceptance |
| Component library and styling tooling | Unselected in this document | Inspect repository and record a technical decision |
| WCAG 2.2 AA target | Proposed | Confirm scope and acceptance process |
| Persian numeral policy | Proposed | Confirm field-level exceptions |
| Jalali display policy | Approved 2026-12-23 (owner, TASK 13) | §7.5 and §11.5; source-document dates keep their own calendar |
| Reversed logo | Not confirmed available | Obtain an approved asset if required |
| Browser and assistive-technology matrix | Not finalized | Define supported combinations |
| Detailed caching policy | Not finalized here | Define an explicit safe resource allowlist |

## 21. Reference Documents

Consult the current working repository versions of:

- `architecture.md`
- `admin-panel.md`
- `rbac.md`
- `data-models.md`
- `user-journeys.md`
- `kyc-eligibility.md`
- `fees-invoices-payment.md`
- `commitment-contract-tracking.md`
- `notifications.md`
- `audit-log.md`
- `documentation-governance.md`
- `implementation-readiness.md`
- `user-registration-authentication.md` at its actual repository location

Uploaded archives and documents informed this draft. They do not prove that repository files have been synchronized, approved, or implemented.

## 22. Change Control

Changes to shared tokens and component behavior must document their impact on both product surfaces and both interface directions.

Business-rule changes belong in their governing specifications before the interface represents them as established behavior.

Acceptance of this design baseline remains separate from documentation-gate completion, implementation authorization, and production release approval.

## Approved requirements pending implementation (reconciled 2026-12-26)

Copied from the Decision Log, which stays canonical. Not implemented unless a release says so. Where text above in this document conflicts with a requirement here, the requirement here (the later decision) governs.

#### D-211 — MVP browser compatibility and accessibility testing scope

- **Decision:**
  1. MVP testing covers Chrome, Edge, Firefox and Safari; mobile, tablet and desktop; Persian (RTL) and English (LTR); readability, contrast and keyboard navigation.
  2. Defects affecting user functionality are resolved. Specialized and costly accessibility testing is deferred until after the MVP.
  3. The work is Agent4's under TASK 16, without a separate project or cost. Actual coverage is reported with unavailable and untested environments named; full accessibility compliance is not claimed without evidence.
