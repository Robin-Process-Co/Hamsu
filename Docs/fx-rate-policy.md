# FX Rate Policy

## Source, scope, and ownership

- **Working authority:** This Markdown file under `Docs/`, subject to `documentation-governance.md` Decisions D-001 and D-016.
- **Historical provenance (non-authoritative):** Earlier regeneration cited `Final v4.9.docx`, `Final v4.9.pdf`, and `Docs v2.0.zip/fx-rate-policy.md`.
- **Related documents:** `opportunity-publishing.md`, `fees-invoices-payment.md`, `commitment-contract-tracking.md`, `rbac.md`, `admin-panel.md`, `audit-log.md`, `architecture.md`, `glossary.md`, and `prd-mvp.md`.

This document owns executable rules for FX sourcing, rate validity, fixing, reuse, fallback, corrections, and financial rounding configuration used for **platform-fee conversion to IRR**. It also defines the currency and FX governance split confirmed in Decision D-016.

Other documents retain their own authority:

- `opportunity-publishing.md`: publication workflow and enforcement of locked opportunity fields.
- `fees-invoices-payment.md`: fee calculation, invoice and payment behavior, and financial deadlines.
- `commitment-contract-tracking.md`: commitment and identity-disclosure workflow.
- `rbac.md`: permission assignments and separation of duties.
- `admin-panel.md`: administrative configuration and review interfaces.
- `audit-log.md`: shared audit fields, access, retention, and export rules.
- `architecture.md`: service boundaries, transactions, and integration events.

Source conflicts and missing values remain explicit below. Configurability does not establish a default value or resolve an undefined workflow.

## 1. Pricing currency and accounting basis

**Decision D-016 (2026-12-03) — Custom FX and fee settlement split:**

- Organizers may configure an opportunity in their preferred **transaction currency** (for example USD, within currencies permitted by admin product policy).
- Participants bid, compete, and settle **principal transactions** (the underlying buyer–seller amounts) in that same opportunity transaction currency.
- **Platform fee** calculation and settlement must be converted to and settled in **Rial (`IRR`)** for local regulatory and tax-reporting requirements.
- FX rates used for that fee conversion follow **system-wide admin FX governance** under this document. Organizers do not configure FX sources, formulas, aggregation, fallback, or rounding.

For fee conversion, the source amount of an allocation in transaction currency is:

`allocation amount in transaction currency = accepted quantity × participant's submitted unit price`

Use exact decimal arithmetic. Each winning participant's allocation uses that participant's submitted price. Do not replace individual submitted prices with a common winning price through FX processing.

When the opportunity transaction currency is already `IRR`, fee conversion still uses the fee workflow in `fees-invoices-payment.md`; no cross-currency FX fix is required for that fee path beyond any admin-configured IRR handling.

When the opportunity transaction currency is not `IRR`, the financial workflow consumes the exchange rate fixed for the opportunity under Section 3 to convert the fee basis into `IRR`. Subsequent market movements do not create a new opportunity rate for that fee conversion.

**Decision D-036 — Transaction-currency allowlist and FX feed integration:**

- Organizers may select an opportunity transaction currency **only** from the **active allowlist** maintained by authorized administrators in the Admin Panel.
- The allowlist **must always include at least `IRR`**.
- These documents do **not** invent a closed enumeration beyond that minimum; additional codes are Admin Panel configuration.
- Rate quotation units and amount units must be explicit in configuration; no undocumented Toman/IRR conversion parameter is supplied here.

Principal-transaction settlement between buyer and seller remains outside platform fee accounting and is not forced into `IRR` by Decision D-016.

## 2. System-wide governance and opportunity locking

**System-wide (admin-governed):** FX rate sources, validity rules, aggregation, fallback, emergency rates, correction workflow, and financial rounding used for platform-fee conversion to `IRR`. Organizers cannot configure, modify, or override those FX governance controls per opportunity.

**Organizer-selected (within admin-permitted options):** The opportunity **transaction currency** in which bidding, competition, and principal settlement are denominated.

The opportunity transaction currency is locked immediately upon **publication**. Organizers cannot change it after publication. Locking the currency is separate from fixing the numeric exchange rate used for fee conversion. Publication does not fix the numeric rate; Section 3 defines that time.

Earlier conflict wording that treated “organizer selects FX policy” as permission to edit system-wide FX governance is superseded by Decision D-016: organizers select transaction currency; fee FX governance remains system-wide.

The binding between an opportunity and the version of system-wide FX configuration effective for its fee-rate fix must remain distinguishable from the numeric rate snapshot itself. A complete configuration-version binding schema remains to be specified without inventing fields here.

## 3. Fixing time and reuse

The reference exchange rate used for **platform-fee conversion to IRR** is fixed at the **actual end of competition** (the scheduled end under Decision D-025; competition-time extensions are not utilized).

One fixed rate applies uniformly to fee conversion for all allocations within the opportunity, including reserve replacements and secondary winners under the same opportunity.

The following do not establish a new fixing time:

- Delayed allocation processing.
- Selection or invitation of a reserve participant.
- Later financial processing or invoice processing.
- Restoration of a failed rate source.

Late processing and replacement allocations retain the original fixed rate. The processing timestamp must not replace the actual competition-end timestamp.

When rate acquisition fails, automatically substituting the market rate available at outage recovery is prohibited. The outage and correction provisions govern resolution; they do not authorize a new fixing basis.

## 4. Rate sources and validity

**Decision D-036 — External FX API feeds and aggregation:**

- The Admin Panel must provide an **integration mechanism via API** to external FX rate sources/providers to fetch conversion rates for fee FX governance (collection for use at the Section 3 fixing time; Decision D-034 still forbids retroactive rewrite of already-invoiced fees).
- Rates are collected from administratively configured approved sources. The historical “at least two independent primary sources” requirement remains the baseline collection design unless a later decision narrows it; provider names and credentials are configuration, not invented here.
- **Configurable aggregation rule:** Authorized administrators configure the operational FX rate across reporting sources as one of:
  - **Average** (arithmetic mean),
  - **Minimum**, or
  - **Maximum**
  of the reporting sources’ rates at the applicable collection/fix evaluation.
- **Decision D-037 — Documented MVP default:** **Average** (arithmetic mean across available and responsive external feeds). An authorized administrator may explicitly switch the aggregation strategy to **Minimum** or **Maximum** in the Admin Panel at any time.
- Every fetched rate and its exact collection timestamp must be recorded in the Audit Log.
- Source configuration and validity settings must be available to the fixing process so that it can apply the approved policy at the competition-end reference time.

Additional configuration may still cover reference-rate type, endpoints/credentials, and collection frequency where those controls remain in the panel.

**Decision D-093 — Documented MVP validity thresholds (Admin-overridable):**

- **Maximum valid age** for a fetched rate used in competition-end fee FX fixation: documented default **15 minutes**. Configurable in the Admin Panel without application redeployment.
- **Maximum relative discrepancy** among reporting active FX sources: documented default **1.0%** (relative deviation). Similarly Admin-configurable.
- A fetched rate **older than** the configured maximum age, or a source set whose discrepancy **exceeds** the configured threshold, is **invalid** for automated fee fixation and immediately triggers the documented **hold / fallback / alert** workflows (Sections 5 / D-078).

**Decision D-099 — Discrepancy formula:** Among sources that are **age-valid** at fixation, relative discrepancy = `(max − min) / ((max + min) / 2)`. The set is invalid for automated fee fixation when this value **exceeds** the configured discrepancy threshold (default **1.0%**). If fewer than two age-valid sources remain, discrepancy cannot be computed from a pair—apply the outage/fallback policy (Sections 5 / D-036 / D-078) rather than inventing a single-source discrepancy pass.

A configured source is not automatically evidence that a fetched rate is valid. Validity depends on the applicable age, discrepancy, and outage rules.

Provider names and credentials remain configuration. Exact interaction of source publication time vs observation time vs collection time for age measurement remains operational detail; age is assessed against the recorded collection timestamp used for fixation unless a later decision refines that clock.

## 5. Outages and missing or invalid rates

**Decision D-036 — Fallback / floor rate:**

- For each relevant currency pair used in fee conversion, authorized administrators configure a **fallback / floor rate**: a default rate used **safely when external sources are unavailable or disconnected** (or otherwise cannot supply a valid rate under the outage policy).
- This fallback/floor does **not** authorize unrestricted manual replacement of an **already fixed** opportunity rate outside the Decision D-034 / Section 6 correction rules.
- If primary sources fail, or their discrepancy exceeds the configured threshold at the fixing moment, apply the approved administrative outage policy, using the configured fallback/floor where that policy so directs.

If neither a valid aggregated source rate nor an applicable configured fallback/floor is available:

- Pause financial finalization temporarily (**FX financial hold**).
- Preserve all submitted bids and competition results.
- Send an immediate operational alert to `super_admin` and `finance`.

The pause does not authorize discarding results, resetting the competition, choosing an arbitrary unconfigured rate, or automatically cancelling the opportunity.

**Decision D-078 — Hold resolution, fallback baseline, and pinning:**

- **Hold resolution:** The hold is resolved by `super_admin` holding permission **`fx:resolve_hold`**. The entered/selected rate is stamped strictly as the **competition-end valuation rate**; the **competition-end valuation timestamp remains intact and is never rewritten**.
- **Day-one baseline fallback:** A default baseline fallback rate of **3,000,000 IRR** is established at day one.
- **Dynamic auto-update:** When external price sources are active and connected, the system fallback rate **dynamically updates** over time to mirror the **aggregated arithmetic mean** of the connected sources (aligned with Decision D-037 Average default).
- **Manual override / pin (`lock_rate` / `is_pinned`):** Admin Panel toggle:
  - **Unchecked (default):** fallback continues to auto-update from the rolling average of active feeds.
  - **Checked (pinned):** fallback remains fixed at the value manually specified or confirmed by `super_admin`, suspending automated background updates until explicitly unpinned.
- **Downstream protection (Decision D-034):** Unholding or adjusting the fallback applies **only** to pending fixation; already-invoiced fees and closed valuations are **not** retroactively recalculated.
- All interventions, toggles, and manual values are recorded in the append-only Audit Log.

No new opportunity, allocation, invoice, or payment status is introduced by this document to represent the pause.

## 6. Administrative corrections

An already fixed rate may change only through the official administrative correction workflow.

**Decision D-034 — No retroactive FX effect on existing fees/invoices (MVP):**

- The fee FX rate applied to an allocation is locked for that financial record at **fee calculation / invoice generation**, using the active fee FX rate determined for that opportunity at that moment (opportunity fix under Section 3, where applicable).
- Any subsequent FX rate updates or official corrections have **strictly no retroactive effect** on existing invoices—whether issued, outstanding, or settled.
- A newly updated or corrected FX rate applies **only** to opportunities/allocations whose fee FX rate has **not yet** been determined/fixed for fee calculation.
- An **audit log entry** is recorded for the rate-correction event **without** altering historical financial records, settled amounts, or Decision D-028 volume ledgers.
- This decision does not create a platform refund, credit note, or debt rewrite path (Decisions D-031 / D-032).

Each correction requires:

- A mandatory recorded justification.
- Preservation of the original uncorrected rate record.
- Independent approval by an authorized `super_admin` or `finance` role.
- Formal notification to affected parties where applicable.
- An append-only audit record.

The primary source describes this process for proven FX errors. Routine market movement, delayed processing, or reserve replacement is not such an error.

Role eligibility does not remove the independent-approval requirement. Permission assignment and separation of duties remain governed by `rbac.md`.

Correction thresholds and operational time limits for entering the correction workflow remain configuration/detail items. **Financial remediation of already-calculated fees is settled by Decision D-034:** no retroactive change to existing invoices or volume ledgers; forward-only application to not-yet-fixed fee FX determinations.

## 7. Precision and rounding

**Decision D-035 — Round half up to whole IRR at final fee line only:**

- Use **exact / full-precision** decimal arithmetic for allocation valuation, FX conversion, and fee calculations through all **intermediate** steps. **Do not round intermediate values.**
- Apply **round half up** **once**, only to the **final fee amount** for each party’s **allocation invoice line** (per party per allocation), producing a **whole-IRR (integer Rial)** amount.
- Do not round at intermediate conversion stages, and do not apply a separate aggregation round that changes already-finalized per-line whole-IRR amounts.
- Ranking calculations remain exact under their owner; this financial rounding rule must not round ranking inputs or scores.

Admin Panel may still expose related financial-display settings, but it must not override Decision D-035’s MVP settlement rounding rule for platform-fee invoice lines.

Reconciliation treatment of any residual difference between bank-received funds and the whole-IRR invoice amount remains an operational finance matter under the receipt/confirmation workflow; it does not authorize a second rounding algorithm here.

## 8. Financial and disclosure dependencies

The financial workflow consumes the opportunity's fixed rate to determine applicable **platform-fee** Rial values under Decision D-016. Reserve replacement must not cause that workflow to fetch a new valuation rate for the same opportunity.

`fees-invoices-payment.md` owns fee tariffs, per-side calculations, separate invoices, payment confirmation, and related deadlines. Rate fixing itself does not establish invoice creation time, payment completion, or financial approval.

An FX pause must be handled within the existing financial and allocation transaction boundaries defined in `architecture.md`. This document does not define an alternative transaction sequence or an additional event contract.

A valid or corrected exchange rate does not itself authorize disclosure of counterpart identities. The financial and commitment rule owners determine completion of the required fee confirmations and valid commitment signatures.

## 9. Authority and audit

Under the canonical baseline, FX source configuration, collection parameters, aggregation methods, fallback rates, and financial rounding configuration are restricted to `super_admin` and `finance`, subject to the authoritative RBAC specification.

Organizers have no permission to configure, modify, or override these FX parameters. Unspecified access is denied.

Record the following as append-only audit entries:

- Fetched rates and exact collection timestamps.
- Rate events and source switches.
- Discrepancy warnings.
- Fallback activation.
- Administrative corrections, their reasons, approvals, and preserved original records.

Use the common audit requirements in `audit-log.md`; do not create a competing retention or access policy here.

The inspected architecture places FX-related billing responsibilities in `competition-service`. It does not define a dedicated FX event name or a complete rate-snapshot schema. Neither is invented in this document.

## 10. Outstanding decisions and verification limits

Decision D-016 resolves the organizer-versus-system-wide FX governance split for transaction currency versus fee FX controls, and confirms that principal settlement stays in the opportunity currency while platform fees settle in `IRR`.

The following still require explicit specification:

- ~~Complete admin-permitted transaction-currency enumeration.~~ **Resolved by Decision D-036: Admin allowlist (must include `IRR`); no invented closed list.**
- Opportunity binding to a particular FX-configuration version at rate fix.
- Rate quotation units and any Toman/IRR normalization details.
- Provider identities and all numeric collection, validity, and discrepancy settings.
- ~~Aggregation method family.~~ **Resolved by Decisions D-036 / D-037: Average, Minimum, or Maximum; documented MVP default is Average (arithmetic mean); Admin may switch to Minimum or Maximum.**
- Complete outage-policy branch detail beyond fallback/floor availability (Decision D-036).
- Recovery of a missing competition-end rate without using recovery-time market substitution (recovery-time auto-substitution remains prohibited under Section 3).
- ~~Financial precision and rounding stage for fee invoice lines.~~ **Resolved by Decision D-035 (half-up whole IRR at final line; full precision intermediates).** Residual bank-vs-invoice reconciliation detail remains operational.
- ~~Correction effects on issued invoices and completed payments.~~ **Resolved by Decision D-034: no retroactive change; audit only.**
- Rate-snapshot schema field list and dedicated FX integration event names.

The canonical FX file was inspected in full. Relevant passages of the primary DOCX, corroborating PDF, and related canonical documents were inspected; this is not a claim of cover-to-cover verification of every source or related file. Embedded equations and tables in `Appex1 v4.9.docx` were not used to validate this policy.
