## 1. Visual Foundation and Admin Shell

### 1.1 Purpose and authority

This document defines the visual and interaction baseline for the Hamsu Admin Website.

Use Docs/design-system.md for shared brand foundations. Use this document for Admin-specific layout, density, and component presentation. If shared tokens need to change, update their authoritative definition instead of maintaining conflicting copies.

This specification does not grant permissions, define business workflows, or change authentication requirements. Those remain owned by the relevant domain documents and approved decisions.

The current implementation scope includes the approved Super Admin authentication journey and authenticated landing shell. Component specifications do not authorize additional product screens.

### 1.2 Visual direction

Build a restrained, desktop-first operational workspace.

Required characteristics:
- Light content surfaces with a dark navy navigation sidebar.
- Clear page hierarchy and consistent spacing.
- Compact, readable forms and data presentation.
- Teal reserved primarily for actionable and selected states.
- Flat surfaces, subtle borders, and limited elevation.
- Persian-first RTL presentation.

Do not introduce:
- Gradient backgrounds or gradient buttons.
- Glassmorphism, decorative blobs, or oversized illustrations.
- Oversized dashboard cards with little useful content.
- Emoji icons or mixed icon families.
- Pill-shaped styling on every control.
- Decorative charts or invented metrics.
- A separate visual theme for every screen.

### 1.3 Color tokens

Define these values centrally as semantic tokens. Components must consume tokens rather than repeat literal colors.

| Token | Value | Usage |
|---|---|---|
| brand.navy | #0D3547 | Navigation background and brand emphasis |
| brand.teal | #00857D | Restrained brand accents |
| action.primary | #006B64 | Primary actions |
| action.primaryHover | #005B55 | Primary action hover |
| action.primaryPressed | #004D48 | Primary action pressed |
| surface.page | #F5F7F9 | Workspace background |
| surface.default | #FFFFFF | Forms, tables, dialogs, header |
| surface.subtle | #EEF2F5 | Secondary sections and neutral hover |
| surface.selected | #E8F5F2 | Selection on light surfaces |
| text.primary | #172B36 | Main content |
| text.secondary | #526570 | Supporting content |
| text.inverse | #FFFFFF | Text on approved dark surfaces |
| border.subtle | #DCE5E9 | Surface separation |
| border.control | #7A8D97 | Input boundaries |
| focus.ring | #006B64 | Focus on light surfaces |
| focus.inverse | #FFFFFF | Focus on dark navigation |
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
| Page title | 28px | 700 | 1.5 |
| Section title | 20px | 600 | 1.6 |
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
- Panel and table-container radius: 12px.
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
- Place the 264px navigation sidebar on the right in Persian.
- Place a 64px header above the workspace, excluding the sidebar width.
- Use 32px workspace padding.
- Use 24px between major content sections.
- Keep content in normal document flow; do not absolutely position the application layout.
- Allow the sidebar to scroll independently when navigation exceeds the available height.
- Prevent the entire page from scrolling horizontally.

Sidebar:
- Use brand.navy as the background.
- Place the supplied Persian wordmark inside a white brand area so its original dark artwork remains readable.
- Preserve logo aspect ratio and clear space. Never invert, mirror, stretch, or recreate the wordmark as text.
- Use 44px navigation rows with an 8px radius.
- Use white navigation labels on the dark background.
- Use action.primary for the selected item's background, plus a visible selection marker and aria-current.
- Keep icons and labels consistently aligned.
- Render only navigation destinations supported by implemented, approved workflows and actual authorization.
- Do not display speculative menu items as disabled placeholders.

Header:
- Use surface.default with a subtle bottom border.
- Include the current page context, the authenticated account identity, and logout where appropriate.
- Do not add global search, notification counters, environment switchers, or account-switching controls without an approved functional requirement.

Page heading:
- Place the title at inline-start.
- Add one concise supporting sentence only when it helps explain the page.
- Place the page-level primary action at inline-end, when an approved action exists.
- Do not fabricate an action merely to fill the layout.

### 1.7 Responsive behavior

At widths from 1024px to 1279px:
- Use a 232px sidebar.
- Reduce workspace padding to 24px.

Below 1024px:
- Replace the persistent sidebar with a dismissible navigation drawer.
- Keep the header at 64px.
- Use 16px workspace padding.
- Stack heading actions below the title when needed.
- Trap keyboard focus inside an open modal drawer, support Escape, and return focus to its trigger after closing.

At 320px viewport width:
- Authentication pages and ordinary form content must remain usable without page-level horizontal scrolling.
- Keep genuinely two-dimensional data tables in their own labeled horizontal scroll region.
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
- TOTP fields accept Persian and Arabic-Indic digits. They normalize in the page and again in the API route (`admin/src/lib/otp-digits.ts`).
- Read-only identifiers in tables and detail lists use `className="ltr-isolate" dir="ltr"`.
- Operator screens use plain Persian labels, never decision identifiers, raw enum values or endpoint names.
- Keep the Admin header unchanged. Test sidebar transitions at 1023/1024 px and 1279/1280 px.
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

### 1.9 Authentication layout boundary

Sign-in, mandatory password change, TOTP enrollment, and TOTP verification use a separate authentication layout.

Do not render the operational sidebar or administrative content before server-side setup requirements are satisfied.

Authentication layout:
- Use surface.page as the page background.
- Use a white form panel with a subtle border and a 12px radius.
- Standard form panel maximum width: 440px.
- TOTP enrollment panel maximum width: 560px.
- Use 32px panel padding on desktop and 20px on narrow screens.
- Keep the original Persian logo above the form content.
- Allow natural vertical scrolling on short screens and while a mobile keyboard is open.
- Use a text-based setup progress indicator only during the mandatory setup journey.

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
- The interaction and visual quality standard in `Docs/design-system.md` §19.1 (2026-12-23, TASK 13E). Admin specifics: operator pages open on the work queue or record being handled; filters, bulk actions and their results stay together; destructive or security-relevant actions name their exact effect before confirmation; wide registers use labelled horizontal scrolling; the Admin header stays unchanged and the sidebar is checked at 1023/1024 px and 1279/1280 px.

Screenshots and component previews must not expose passwords, real TOTP secrets, recovery credentials, or production personal data.

Isolated Admin design review (2026-12-22, TASK 13 owner visual review; not a new decision): authorized-shell screenshots come from `admin/design-review/build.sh`, which builds a throwaway copy of the real Admin pages, deletes every BFF route under `src/pages/api/` and answers from `admin/design-review/synthetic-api.ts` with invented records. Each page carries a fixed synthetic-data label. The copy is served on loopback only, never deployed, and reaches no identity service, Keycloak, Vault, SMTP server or Finnotech. Production sources and routes never import it (`src/lib/admin-design-review-isolation.test.cjs`). It demonstrates layout only and does not verify authorization, integration or deployment.

A future Main-user policy matrix (Decision D-138) is not part of the current shell. If it is designed later, use text and an icon as well as color, keyboard access, sticky headers, filtering, an unsaved-change state, a diff, and validation. Show configured, effective, unavailable, and locked as separate states, with a reason on a restrictive state. Do not use a live route or production identities in that review.
