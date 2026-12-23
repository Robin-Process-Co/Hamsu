# TASK 14J — opportunity product, delivery and attachment fields: business proposal

**Date:** 2026-12-23
**Status:** `RESOLVED` on 2026-12-23 — the owner answered the twelve questions in TASK 14K; the decisions are recorded as D-146 (catalog, attributes, version binding), D-147 (delivery and commercial terms) and D-148 (attachments) in `documentation-governance.md`. This file is kept as the record of the proposal and is not a requirement source. Original status: `DRAFT` — a proposal for the owner. Nothing here is an approved requirement, a ratified field catalog or a new decision. No field in this file is implemented, and none is mandatory until the owner decides it.
**Requested by:** TASK 14J §2 ("Prepare a consolidated business proposal for missing product, delivery and attachment fields").

## 1. What the authoritative documents settle today

| Topic | Source | What it says | Built in PR #33 |
|---|---|---|---|
| Title, type, divisibility | `data-models.md` §3, `competition-rules.md` §3 | Defined | Yes — stage 1 |
| Quantity cap, unit, minimum, step | `competition-rules.md` §3.1, §5 | Defined | Yes — stage 2 |
| Transaction currency, price unit, base price, steps | D-016, D-036, `competition-rules.md` §5 | Defined | Yes — stage 3 |
| Weights, allocation conditions, Automatic Extension | `competition-rules.md` §10, §12–13, D-008–D-010 | Defined | Yes — stage 4 |
| Start, end, withdrawal window | D-014, D-022, `competition-rules.md` §15.1 | Defined | Yes — stage 5 |
| Product categories, technical characteristics, units, templates, mandatory fields | `prd-mvp.md` §10.1, `admin-panel.md` §4 | The Admin Panel **manages** them. No category list, attribute schema or mandatory-field set is given. | No |
| Technical specifications and documents of an offer | `competition-rules.md` §4.2 | An offer must satisfy "required technical specifications and documents" and "acceptable goods or service characteristics". The requirements themselves are not listed. | No |
| Remainder opportunity | D-009, D-010, `state-machines.md` | Inherits "the same product terms, rules, and policies". | Inherits every implemented field |
| Delivery and commercial terms | — | Not defined in any owning document. The goods contract is external to the platform (`state-machines.md` §11). | No |
| Files | D-086, `architecture.md` §6 | Private MinIO buckets, antivirus scan, expiring signed URLs. Upload type and size limits and URL lifetimes are explicitly "not specified". | No |

The creation workflow therefore has six stages with real content and no empty stage. "Opportunity and product information" currently holds only title, type and divisibility; the product is described by the free-text title alone.

## 2. Why a decision is needed

A petroleum-product buyer cannot compare two "base oil" opportunities by title. The documents already expect a product model (Admin-managed catalog) and offer admission by specification (§4.2), but give no content for either. Building any of it now would mean inventing mandatory commercial rules, which the project instructions and the TASK 14 corrections forbid.

## 3. Proposal

Each item is a recommendation with its alternatives. "Required" means "the owner may choose to make it required"; nothing is required today.

### 3.1 Product identification (stage 1)

| Field | Proposed form | Recommendation |
|---|---|---|
| Product category | One value from an Admin-managed list (`admin-panel.md` §4) | Required once a catalog exists. Until then the title stays the only identifier. |
| Grade / commercial name | Short text, or a value constrained by the category | Optional |
| Technical characteristics | Attribute–value pairs defined per category by Admin (name, unit, value or range) | Optional per attribute; the category template marks which ones are mandatory |
| Standard or specification reference | Short text | Optional |
| Origin / producer | Short text | Optional. **Confidentiality question:** the producer name can reveal the organizer, who is otherwise anonymous to participants (D-113). Recommend hiding it from participants until allocation unless the owner decides otherwise. |
| Packaging | One value from an Admin-managed list (for example bulk, drum, flexitank) | Optional |

**Owner questions**

1. Which product categories exist on day one, and who maintains them — only Admin, as `admin-panel.md` §4 implies?
2. Is the attribute schema per category (recommended) or one global list?
3. Does a quantity unit and a price unit belong to the category (fixed by the catalog) or remain free text chosen by the organizer, as today?
4. May a category template make fields mandatory for submission? If yes, the mandatory set becomes configuration and must be bound to the opportunity at submission, like other versioned configuration.

### 3.2 Delivery and commercial terms (stage 2, with quantity)

| Field | Proposed form | Recommendation |
|---|---|---|
| Delivery basis | One value from an Admin-managed list | Optional. The platform would display it only; it does not enforce the goods contract. |
| Delivery place | Short text | Optional |
| Delivery window | Start and end date | Optional. Must not be confused with the competition schedule. |
| Partial delivery allowed | Yes / no | Optional |
| Payment terms of the goods contract | Short text | Optional, informational. Principal settlement is outside the platform. |
| Quantity tolerance | Percentage | **Not recommended for the MVP** — it would interact with the quantity grid and allocation arithmetic in `competition-rules.md` and needs its own rule. |
| Inspection or quality-certificate requirement | Short text | Optional |

**Owner questions**

5. Are delivery terms informational only (recommended), or should any of them restrict who may offer?
6. Should a delivery-basis list be the international trade terms, a domestic list, or both?
7. Are these terms locked at publication like the other essential terms (recommended, consistent with D-069)?

### 3.3 Attachments (stage 5, with schedule)

| Item | Proposal |
|---|---|
| Opportunity attachments | Organizer uploads specification sheets, analysis certificates and draft contract terms. Visible to eligible participants. |
| Offer attachments | Participant uploads the documents an opportunity requires (`competition-rules.md` §4.2). Visible to the organizer only after the competition ends, and to authorized Admin roles. |
| Storage | Private MinIO objects, antivirus scan before availability, expiring signed URLs (D-086, `architecture.md` §6). |
| Change after publication | No replacement or deletion after publication; a correction is a new, dated attachment. |

**Owner questions**

8. Allowed file types and the size limit per file and per opportunity (`architecture.md` §6 leaves them unspecified).
9. Signed-URL lifetime, and whether every download is a D-072 audit event.
10. May an attachment be required for submission, and may an opportunity require offer attachments? If yes, who checks them — the system (presence only) or a reviewer?
11. Attachments may name the organizer. Is the organizer responsible for removing identifying marks, or does Admin review attachments before publication?
12. Does a remainder opportunity inherit the parent's attachments (recommended, per D-009/D-010 "same product terms")?

## 4. Suggested order

1. Decide questions 1–4, then record the catalog and attribute model in `data-models.md` and `admin-panel.md`. This is the smallest step that makes opportunities comparable.
2. Decide questions 8–12 and add attachments. This depends on the file-upload limits that `architecture.md` leaves open and on a storage service that TASK 14 does not own.
3. Decide questions 5–7 and add delivery terms as display-only fields.

Each step needs an owner decision and a decision identifier before implementation. The staged form accepts new fields in an existing stage without a redesign.

## 5. Out of scope of this proposal

Goods-contract execution, shipment tracking, quality disputes and principal payment remain outside the platform (`state-machines.md` §11). Nothing here changes scoring, ranking, allocation or eligibility.
