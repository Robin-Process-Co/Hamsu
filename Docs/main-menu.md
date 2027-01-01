# Hamsu Main PWA — Navigation and Dashboard Information Architecture

- **Canonical location:** `Docs/main-menu.md` (Decision D-137).
- **Status:** Authoritative Main PWA navigation inventory and dashboard composition reference. Acceptance does not approve new business capabilities, API contracts, permissions, routes, or operational availability. Implementation verification remains separate.
- **Scope:** Signed-in Main PWA only. This document owns navigation placement, grouping, and dashboard composition. Visibility, participation, eligibility, and historical access stay independent. It does not grant permissions, approve an API, create a domain state, or expand MVP scope. Domain-owned documents and approved decisions remain authoritative for business rules, access control, eligibility, authentication, and session management. Admin Panel navigation stays in its own documents.
- **Baseline:** Docs v7.0 and the reported frontend review of `05f7624`. Route availability below is a source snapshot, not deployment evidence. Recheck the current checkout before integration.

## 1. Authority and vocabulary

Follow [documentation governance](documentation-governance.md) for review and decision recording. [MVP scope](prd-mvp.md), [user journeys](user-journeys.md), [RBAC](rbac.md), [eligibility](kyc-eligibility.md), [registration and authentication](user-registration-authentication.md), [architecture](architecture.md) and the respective domain documents control their own rules. [Design system](design-system.md) controls shared presentation. If an owner conflicts with this map, preserve the owner rule, keep the disputed action unavailable and record the conflict.

The ten destinations below are accepted navigation categories. Their IDs are documentation anchors, not permission keys, routes, analytics events or API fields. Child views are placement candidates unless separately approved. Each entry uses one baseline disposition:

- **Existing:** A reported destination, subject to normal route and access checks.
- **Partial:** Only the explicitly listed implemented child may appear. Do not add a parent landing page just to complete the hierarchy.
- **Deferred:** Reserve the place in this map and isolated design review, not in production navigation. Domain approval and integration readiness are distinct.
- **Excluded:** Not a Main PWA destination, even as a disabled shortcut.

## 2. Live navigation rules

1. Include a destination only when its workflow is approved, its route and required data are implemented, and the current user has authoritative access in the relevant context. For general signed-in pages use their existing authenticated access policy. For protected operations, unknown access is not permission.
2. Evaluate actions separately from destinations. Viewing a listing, creating an opportunity, making an offer and viewing historical records are different decisions. Never derive an action from a visible parent, account category, KYC result or role name alone. The server enforces access on every protected operation, including direct URLs. See [RBAC §§2–3](rbac.md) and [eligibility §4](kyc-eligibility.md).
3. Use the same filtered destinations for sidebar, drawer, header shortcuts and dashboard links. Omit empty sections, duplicate links, unimplemented disabled items and links to nonexistent pages. A single available child may appear directly. Preserve a valid current-page indicator on detail pages.
4. Use tabs or filters for different views of one collection. Use a child destination for a distinct task. A workflow action belongs beside the relevant record or in an authorized action area, not in a list of database states.
5. Do not retain restricted links or data across logout, account changes or loss of access. Never use visibility as a security boundary. No Main navigation to Admin, no shared authorization and no acceptance of Main credentials by Admin. See [architecture](architecture.md), D-054–D-060.
6. One dashboard adapts by independent checks. A design ceiling in [access-policy-management.md](access-policy-management.md) (Decision D-138) is not a live destination and is not activated. Proposed amendments in that file §10 are not live destinations either. D-137 still decides placement. Production navigation stays limited to destinations that are implemented, authorized, and operational. A hidden or read-only design mode does not add a production link. Full visual review uses the existing presentation components and synthetic data only, outside live routing, sessions, data, and production artifacts.

## 3. Navigation inventory

### M01 — Dashboard · Existing

- **Placement:** First standalone destination, `/dashboard`.
- **Purpose:** Orient the user, identify the next useful action and summarize accessible activity. One page adapts to available information; see §§4–5.
- **Baseline:** Limited registration dashboard only. No role switcher or operational landing route is implied.

### Commercial activity

#### M02 — Marketplace · Existing, read-only

- **Purpose:** Discover opportunities the user may see. Candidate filters: all, buying and selling. Saved items require separate feature support.
- **Access:** Registered users may view permitted opportunities independently of bidding eligibility. Do not hide an otherwise available market solely because participation is blocked. Do not show it before an approved listing integration exists.
- **Actions:** Open an authorized detail view. Offer submission needs its own opportunity-specific decision. See [eligibility §4](kyc-eligibility.md) and [competition rules](competition-rules.md).
- **Read-only release (Decision D-195):** `/market`, `/opportunities` and `/offers` are live, read-only destinations for signed-in users: navigation, search and filters, permitted information, empty states and an eligibility notice. Creating an opportunity, the competition workspace and every other command are closed for every account; the services refuse them, direct requests included, and the pages neither show nor send them. The new-opportunity page and the competition workspace answer 404. They exist only in a build made with the marketplace preview flag: in the isolated acceptance of CI, and on the Iranian Test/Stage server, where every marketplace page says that only synthetic data may be entered (Decision D-299). There too the services decide every command. Visible pages grant no eligibility and do not mean that the marketplace is operational. These pages are released only together with the identity participation contract.

#### M03 — My Opportunities · Existing, read-only

- **Purpose:** Manage the user's authorized organizer records. Candidate collection views: drafts, awaiting review, corrections, active, ended and cancelled. Render only owner-defined states.
- **Actions:** Create an opportunity is a separate primary action, not a status filter. Reading an existing record does not authorize publishing, editing or cancelling it. See [RBAC §3.2](rbac.md) and [user journeys](user-journeys.md).

#### M04 — My Offers · Existing, read-only

- **Purpose:** Follow the user's own participation. Candidate views include active offers, pending outcomes and results, including awarded or reserve outcomes where disclosed.
- **Access:** Preserve permitted history independently of new participation rights. Never infer allocation from a timer, ranking or client calculation. See [RBAC §3.1](rbac.md) and [competition rules](competition-rules.md).

#### M05 — My Transactions · Deferred

- **Purpose:** Follow post-result activity across related records. Candidate views: ongoing, completed and other documented outcomes.
- **Boundary:** This is an aggregate view, not a new transaction entity or lifecycle. Link to the authoritative opportunity, offer, allocation, commitment, payment, contract or document only where independently accessible. Record relationships and available detail require a verified contract. See [MVP §10.2](prd-mvp.md) and [data models](data-models.md).

### Commitments and finance

#### M06 — Commitments and Contracts · Deferred

- **Purpose:** Keep time-sensitive obligations directly discoverable without navigating through a transaction. Candidate views: commitments needing action, completed commitments, contracts, signatures needed and related documents.
- **Boundary:** Show only server-authorized actions and official deadlines. Signature or document handling is not approved merely by reserving a view. See [commitment and contract tracking](commitment-contract-tracking.md).

#### M07 — Financial Affairs · Deferred

- **Purpose:** Find invoices, pending payments, payment history and receipt-review status. Attach receipt submission to an eligible obligation, not a global unrestricted upload.
- **Boundary:** No user payment approval, invented balance, wallet or online payment gateway in this baseline. Fee tier presentation is conditional on the authoritative Tiered model and valid data; omit it under Fixed. See [fees, invoices and payment](fees-invoices-payment.md), D-029 and [MVP §3.2](prd-mvp.md).
- **Prepared pages:** `/finance/invoices` (unpaid and all) and `/finance/invoices/{id}` (receipts, details, history) exist only in a build made with the marketplace preview flag; an ordinary build answers 404. They have no menu entry while the services keep the invoice and receipt routes closed, so M07 stays deferred. A receipt is sent from its invoice only.

### Account and communication

#### M08 — Notifications · Deferred

- **Purpose:** One notification center, optionally reached through a header shortcut. Candidate filters: all, unread and related activity. Preferences require separate approval.
- **Boundary:** Use an authoritative unread count only. Recheck access to linked records. Interface locale does not authorize a change to message delivery language. See [notifications](notifications.md) and [MVP §10.3](prd-mvp.md).

#### M09 — Account · Partial

- **Existing children:** Verification status, `/verification`, and Security and sign-in, `/account/security` (current session, active sessions, ending one or all other sessions; owner-approved integration 2026-12-23, TASK 13D). Terms and privacy, `/account/legal` (OD-124, OD-126, OD-127), holds two tabs: the texts to accept with those accepted before, and the requests about one's own data with their answers (`?tab=requests`). A request approves, closes and deletes nothing. With several implemented children the account root groups them. Do not create an empty account root.
- **Future placement:** Account details, contact details, organization information, representatives and authority, sign-in method management and personal preferences.
- **Active sessions (2026-12-22, owner approval in TASK 13D):** The owner approved session visibility and revocation under [registration and authentication §14.1](user-registration-authentication.md). The page is `/account/security` and is the first M09 security child. Add the M09 security navigation entry when the PR #27 navigation registry is on `main`; until then the page is reachable directly and from that registry, not from a second menu. Sign-in methods on that page remain future work.
- **Boundary:** Organization and representative controls require valid context and authority. Never construct a person's name from email. A future display name requires an approved contract. See [registration and authentication](user-registration-authentication.md) and [user journeys](user-journeys.md).

#### M10 — Help and Support · Deferred

- **Purpose:** Provide signed-in help, guidance, case creation, the user's requests and replies within the authenticated shell when supported.
- **Boundary:** `/auth/support` serves public authentication assistance. Preserve that route and necessary login help. Do not use it as the signed-in support center or expose it in operational navigation. No replacement route is assigned here.

### Utility actions and exclusions

- **Sign out:** Keep the existing account-menu action and normal logout flow. It is not an eleventh module. Do not add a second logout implementation.
- **Excluded:** Admin, operator-only decisions, authentication setup as a workspace, recovery tools, development routes and design-preview controls. Do not expose internal service status to users.
- **Baseline live tree:** Dashboard, Verification status and the existing Sign out action, subject to the current authorized checkout. This is the intended result after removing the public support shortcut, not a claim about deployed content.

## 4. One capability-based dashboard

Use one shared shell and one composable dashboard. The following are review scenarios, not mutually exclusive enums, route variants, account transitions or a demand for a new API. A restriction can coexist with review, accessible history and obligations.

- **Limited registration:** Welcome, real account readiness, relevant verification steps and one primary link to verification. Show a permitted market independently when integrated. See [user journeys RA1–RA3](user-journeys.md).
- **Review in progress:** Distinguish work in progress from a submitted case awaiting review. Use neutral status wording where the distinction is uncertain. Do not request a second submission for work under review. If another case genuinely needs correction, keep that action visible.
- **Operational:** Compose only authorized sections for the current context. Organizer and participant views can coexist when supported. Never assume an approved case unlocks all operations.
- **Restricted:** Explain only an authorized, user-facing restriction and its permitted remedies. Retain independently accessible records, support and obligations. A participation block alone does not identify a debt, sanction or behavioral restriction.

Keep registration lifecycle, verification cases and eligibility separate. Use [data models §2.1](data-models.md), [eligibility §§3–4](kyc-eligibility.md) and [registration and authentication §13](user-registration-authentication.md). Do not invent mappings between differing state vocabularies. The reported constant flags in `session/me` are not a permanent product rule. Do not override them or infer capabilities from missing values. Never change account state from UI logic.

## 5. Dashboard composition

### 5.1 Limited baseline

- Use a short localized welcome and one relevant primary action. Put the actual email in account details rather than turning it into a display name. Use existing locale and time conventions.
- Pair account readiness with next actions. Show known facts only. Distinguish a missing case from rejection, review from correction and a technical failure from a user error. A completed case is not outstanding work. Separate outstanding steps from steps the user can act on now.
- Preserve the existing compact list limit of four when displaying next steps. Label any total by what it actually counts. An approved case does not imply the entire account is approved. Do not invent completion percentages.
- Remove unsupported marketplace, tracking and notification panels completely, including empty layout tracks. Do not substitute an access warning for a missing integration.

### 5.2 Operational composition targets

The following are design slots, not approved metric definitions. Use the same components in design review and future integrations.

1. Welcome, account context and authorized quick actions such as browsing or creating an opportunity.
2. Optional summaries of own opportunities, offers, ongoing transactions and commitments needing action. Require a defined scope, authoritative aggregate and valid destination for each. Never count one page as the entire collection.
3. Priority actions and official deadlines. Distinguish a task from a status update. A local countdown reaching zero cannot close a competition, change an allocation or discharge a commitment. Session expiry cannot move a business deadline.
4. Recent permitted opportunities. Show only disclosed fields, such as title, type, product, quantity, unit, deadline and status. Do not fabricate recommendation scores.
5. Accessible recent activity and notifications. Group related records without copying sensitive details into summary cards. Keep financial actions attached to their authorized context.

### 5.3 Data and failure states

- **Not implemented or no contract:** Omit the section and its links before rendering.
- **Unknown or denied authorization:** Withhold protected content. Show a restriction only when the server supplies an appropriate reason. Do not label an unavailable service as a user restriction.
- **Loading:** Reserve space only for eligible content. No transient disclosure of unauthorized labels or stale data.
- **Successful empty result:** Give a contextual empty state and only a permitted next action. Show numeric zero only for a confirmed zero.
- **Temporary failure or offline:** Explain the failure in user language. Offer safe section-level retry where supported. Do not replace independent successful sections or mistake a network error for confirmed session expiry.
- **Invalid session:** Follow existing approved session handling. No browser-side workaround or new session mechanism. See [registration and authentication §14.1](user-registration-authentication.md) and [architecture](architecture.md), D-126.

## 6. Responsive, localized navigation

Follow [design system §§10, 14–15](design-system.md) and existing tokens. Use the official localized brand asset, logical spacing, Persian RTL and English LTR. Keep product strings in locale resources. The documentation labels are not a mandate to display English in Persian mode.

- **Desktop:** Persistent navigation at inline start, light header, compact account menu and clear page heading. Limited: welcome followed by readiness and actions. Operational: summaries, priority work, then market and recent activity. Collapse gaps when sections are absent.
- **Tablet:** Use the existing drawer breakpoint. Reflow into two columns only when content fits. Do not create a second navigation inventory.
- **Mobile:** Prioritize status and urgent actions. Use compact rows or cards for dense records. Avoid page-level horizontal scrolling. Do not add a bottom bar solely to mirror the sidebar.
- **Interaction:** Named navigation, native links and buttons, visible focus, current-page indication, keyboard-accessible disclosures, Escape and appropriate focus restoration. A modal drawer contains focus and blocks background interaction. Use full menu semantics only with the corresponding keyboard behavior. Respect reduced motion and mixed-direction identifiers.

## 7. Isolated visual review

Use production presentation components with explicit synthetic props in a test-only renderer excluded from production. No real personal data, authenticated route, mock session, hidden flag, public preview URL, runtime fixture import or replacement API response. Label preview artifacts as synthetic. Use already authorized tooling; if new dependencies or infrastructure are necessary, request separate approval under the applicable governance rules, including D-132.

Review limited, pending review, mixed correction/review, operational and restricted examples, plus loading, empty, error and long-text cases. A preview demonstrates layout only. It does not verify authorization, integration, deployment or business readiness.

## 8. Promotion and maintenance

Before changing an entry to live, record the domain owner and approval, actual route or action, access evidence, data contract where needed, localized states and test evidence. Update this inventory alongside the implementation through [documentation governance](documentation-governance.md). Keep [implementation readiness](implementation-readiness.md) distinct from product intent.

Implementation note (2026-12-21, TASK 12; not a new decision): the Main PWA renders navigation from one typed registry of this inventory (`frontend/src/lib/navigation/registry.ts`). Production filters it by readiness and the existing authenticated access policy, so the live tree stays Dashboard, Verification status and Sign out. Command search, breadcrumbs, the sidebar and the drawer read the same filtered tree. `frontend/src/lib/access/capabilities.ts` holds the D-138 capability vocabulary and independent access facets as a typed container for a future server answer; missing decisions are denied and nothing is evaluated client-side. The dashboard is composed from presentation components whose commercial sections are omitted until a contract and capability exist. The isolated design review (§7) lives in `frontend/design-review/`. It is built only by `design-review/build.sh` into a separate static export, and production pages, chunks and configuration never include it. Display name, aggregates, organization name, workspace switching and every Deferred destination remain open dependencies.

Open dependencies include the authoritative capability evaluation, verification vocabulary mapping, permission catalog (D-124), identity contract review (D-125), display-name policy, signed-in support implementation and exact aggregate definitions. None is resolved by this document. Session activity and cookie versus local-marker behavior require separate authentication review, not a navigation patch.
