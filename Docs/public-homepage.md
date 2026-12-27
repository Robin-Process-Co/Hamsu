# Public Homepage (Main PWA)

- Status: Implementation record for the main-plane public marketing homepage
- Authority: Describes implemented routes, content scope, positioning provenance, and asset licensing. Does not invent product decisions, ratings, awards, or market verification.
- Related: `architecture.md` §13, `design-system.md` §4–§7, `prd-mvp.md` §1, `glossary.md` (auction/tender roles), `user-registration-authentication.md`

## 1. Routes

| Surface | Path | Notes |
|---|---|---|
| Public homepage | `/` (default locale `fa`); `/en` for English | Unauthenticated visitors see the marketing page. No root redirect to login. |
| User login | `/auth/login` | Canonical main-plane login UI (verified in `frontend/src/pages/auth/login.tsx`). |
| Registration | `/auth/register` | Existing registration wizard. |
| Access support | `/auth/support` | Existing support entry for incomplete recovery paths. |
| Limited dashboard | `/dashboard` | Remains client-protected; homepage does not auto-redirect authenticated users into it. |

Homepage login CTAs use same-origin paths (`/auth/login`). They must not hardcode hostnames, ports, or IP addresses.

Authenticated visitors may still open `/`. When a client session exists in `sessionStorage`, the header primary action may point to `/dashboard` instead of login. This must not create a redirect loop.

## 2. Content scope

The homepage introduces Hamsu as an independent brokerage marketplace for oil and petrochemical auctions and tenders. Copy must:

- Preserve auction vs tender organizer/participant roles (`glossary.md`).
- State that Hamsu is an intermediary and does not buy/sell the goods, guarantee external contract performance, or provide investment returns (`prd-mvp.md` §1).
- Describe only capabilities grounded in current product decisions (structured competition, declared opportunity rules, anonymous ranking within disclosure rules, commitment follow-up).
- Avoid claiming unimplemented features as available, inventing contact details, testimonials, trust seals, customer logos, or operating statistics.
- Label the homepage product preview once: “Illustrative product preview — not a live opportunity” (Persian: «پیش‌نمایش توضیحی محصول — فرصت زنده نیست»). Technical figures on the opportunity card are organizer sample requirements, not laboratory results and not bidder-submitted assay values.
- The preview is an automated product tour with one highlighted card and a short callout per step, not a trading interface and not a dashboard of equally prominent boxes. It must not invent winner-selection, partial-allocation, tie-break, or offer-visibility rules beyond the governing docs.

### Walkthrough rule basis (handoff)

Illustrative stories for the diesel auction and A95 tender tabs are constrained by:

- `glossary.md` §4 Offer/Bid — an offer contains proposed price `P` and quantity `Q` (plus required supporting information for that opportunity).
- `competition-rules.md` §2.1–2.3, §2.5 — auction vs tender roles and price direction; indivisible opportunity allocated as a whole; organizer/participant separation.
- `competition-rules.md` §4.1–4.2, §5.1–5.2, §10 — one active offer; admission; auction/tender price movement; scoring components are price and quantity.
- `competition-rules.md` §8 — competitive visibility of registered prices, quantities, scores, and ranking while identity stays masked (`anonymous_alias`, Decision D-113); sealed-bid behavior is not assumed.
- `competition-rules.md` §13.1 and `state-machines.md` §4.7–4.9, §5.5 — competition end and allocation are separate; a ranking change does not itself finalize a winner.
- `opportunity-publishing.md` / `prd-mvp.md` § opportunity fields — the organizer sets product terms, quantity, pricing terms, and competition conditions on the opportunity.

Section anchors: `#about`, `#walkthrough`, `#sample-auction`, `#sample-tender`, `#why`, `#faq`. Hero auction and tender links scroll to `#walkthrough` and select the matching tab. Primary hero copy sits on a solid navy panel (desktop: panel inline-start / image inline-end; mobile: text block then separate image). The walkthrough sits after the short About section, under “See how Hamsu works.” It starts when in view, loops the selected tab only (holds the declared result, then restarts), and pauses when off-screen. There is no visible Pause/Resume control. On devices with fine-pointer hover, automatic playback pauses while the pointer is inside the tour player box (including movement among descendants) and resumes from the same step and remaining delay on leave; leave clears only the hover pause reason and does not override off-screen or reduced-motion pauses. Touch / coarse-pointer devices do not use sticky hover pause; autoplay still follows visibility and reduced-motion rules. Reduced motion shows a static callout sequence instead of autoplay.

## 3. “First in Iran” positioning

Owner-supplied positioning was previously shown in the public hero. **As of the homepage revision focused on readable hero copy and demonstration trade cards, the claim is removed from public UI** until substantiation is documented.

**Provenance:** Explicit product-owner positioning request (on record). This is **not** an independently verified market finding by the implementation team.

**Substantiation status:** **Unresolved before public production launch.** Do not reintroduce the claim in public copy without approved substantiation. Do not broaden any future claim beyond product-scoped brokerage wording.

## 4. Visual and delivery notes

- Uses design-system brand tokens and Vazirmatn (self-hosted via `@fontsource/vazirmatn`).
- Optimized logo derivatives under `frontend/public/brand/Hamsu-H-Logo-*-480.png` (and `*-240.png`) are preferred for UI chrome; avoid loading the oversized source masters for ordinary page chrome.
- Marketing photography is stored under `frontend/public/marketing/` and served from the application origin (same origin as the Next.js standalone server / edge proxy). Do not hotlink external image CDNs at runtime.
- Optional `NEXT_PUBLIC_SITE_ORIGIN` may be set for absolute canonical/Open Graph URLs. When unset, the page still renders without inventing a hostname.

## 5. Image sources and licenses

The JPEG derivatives that the page uses (`hero-refinery-*`, `support-petrochemical-*`) are committed under `frontend/public/marketing/`; `infra/scripts/public-files.test.sh` checks in CI that every file address in the source is. `support-terminal-*` is not used by the page and not committed. Upstream masters may be kept locally under `frontend/public/marketing/sources/` (gitignored) for regeneration.

| Asset prefix | Source file (Wikimedia Commons) | Author | License | Notes |
|---|---|---|---|---|
| `hero-refinery-*` | [Valero Three Rivers Refinery Texas 2020.jpg](https://commons.wikimedia.org/wiki/File:Valero_Three_Rivers_Refinery_Texas_2020.jpg) | Larry D. Moore | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Hero photograph. Attribution required. |
| `support-petrochemical-*` | [Petron bataan refinery 2.jpg](https://commons.wikimedia.org/wiki/File:Petron_bataan_refinery_2.jpg) | Makubex1985 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | Supporting image. ShareAlike applies to adaptations. |
| `support-terminal-*` | [Buckeye Global Marine Terminal St. Lucia.jpg](https://commons.wikimedia.org/wiki/File:Buckeye_Global_Marine_Terminal_St._Lucia.jpg) | Paul Harrison | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | Supporting image. ShareAlike applies to adaptations. |

The footer of the page credits the photographs in use: Larry D. Moore (CC BY 4.0) and Makubex1985 (CC BY-SA 4.0), each linked to its Commons page and licence, with the note that they were resized. Another photograph needs its credit there before it is used; Paul Harrison (CC BY-SA 4.0) would be the credit of `support-terminal-*`. Derivatives were resized/recompressed for web delivery; CC BY-SA works remain under compatible ShareAlike terms.

## 6. Asset delivery observations

Essential homepage assets (CSS, fonts, logos, marketing JPEGs) are referenced as same-origin paths under the Main PWA. Edge proxy (`infra/nginx/edge.conf`) forwards `/` to the Next.js container without a separate static CDN requirement for these paths.

Reports of asset failures after domain configuration should be investigated with concrete evidence (response status, `Cache-Control`, HTML asset URLs, and whether requests hit the app origin or an external host). Do not assert a CDN root cause without that evidence. Repository-side work for this homepage keeps marketing assets on the app origin and uses optimized logo sizes to reduce oversized downloads.

Responsive marketing derivatives are committed as JPEG (`srcset` widths). WebP/AVIF variants were not generated in this delivery because a local encoder was unavailable on the Windows edit host; JPEG delivery is complete and origin-served.

## 7. Validation artifacts

Browser captures from the authorized development host for the callout product tour:

- `Docs/artifacts/homepage-2026-12-14/hamsu-homepage-desktop-1440.png` — full page placement after About
- `Docs/artifacts/homepage-2026-12-14/hamsu-homepage-mobile-390.png` — narrow viewport placement
- `Docs/artifacts/homepage-2026-12-14/hamsu-walk-tour.webm` — continuous browser recording of both tabs, callouts, and automatic restart (no Replay)

Development tip commit for the callout tour revision: `a31161fdaad4e4bc07ac6631fc87fad89b756991` on branch `homepage/product-tour` (tour implementation through `52f9186`, artifacts in `a31161f`). Hover-based playback (no Pause/Resume control) is recorded on `main` after that tip.

## 8. OPEN — Homepage demo visual alignment with product pages

**Status: OPEN** (do not mark complete; do not redesign the homepage demo visuals for this item until the dependency is met).

**Task:** After the actual product auction and tender pages are designed and approved, align the homepage demonstration elements with those pages.

**Scope of future alignment:** cards, offer rows, status indicators, typography, spacing, and other shared visual elements. Reuse the actual product components where practical rather than maintaining a divergent demo styling.

**Dependency:** Approved designs (and preferably shipped UI) for the real Main PWA auction and tender opportunity surfaces exist and are the reference for shared elements.

**Completion criteria (all required):**

1. Product auction and tender pages exist with approved visual design.
2. Homepage walkthrough demonstration elements are aligned to those pages for the shared elements listed above (or explicitly reuse the product components).
3. Alignment is verified on both `/` (fa) and `/en`.
4. This section is updated to record verification evidence and only then closed.

Until then, homepage tour presentation chrome remains illustrative and intentionally not claimed as product-UI-final.
