# Document lifecycle and retention — inventory and proposal

**Status:** DRAFT under D-207. The preservation and confidentiality rules of D-207 are approved. No retention period below is new or legally established. Final periods and deletion rules need legal review and a separate owner approval before production activation.

## Rules for every category

- Private storage (D-086), backend authorization on every retrieval, no public URL, bucket, repository, CI artifact or log content.
- Retention grants no disclosure. No new organizer or administrator access.
- No new automatic deletion. No deletion under a dispute, preservation duty or legal hold. No usable legal-hold function exists: the unmerged notification stack has hold code but no route or permission reaches it.
- Removal by the uploader hides a document and keeps its record; it is not deletion.
- Audit: upload, view, download, disclosure, denial, version change, archive, hold change, authorized deletion.
- Backup: object storage is recovery data (`operations-runbooks.md`, D-086); backup retention is open (D-194); object-storage restore is not verified.

## Inventory

Status legend: DEPLOYED (switched-off features included), NOT MERGED, NOT BUILT, UNVERIFIED (not checked in this inventory).

| Category | Purpose; service | Sensitivity | Access and disclosure | Retention starts | Approved period | Recommendation until legal review | References; status |
|---|---|---|---|---|---|---|---|
| KYC documents | identity check; identity | high, personal | subject; holders of KYC review keys | verification decision | none | keep | D-144; UNVERIFIED |
| KYB documents | company check; identity | high | company representative; KYC review keys | verification decision | none | keep | D-144, D-201; UNVERIFIED |
| Representative evidence | signing authority; identity | high | representative; KYC review keys | end of authority | none | keep | D-114, D-201; activation path NOT BUILT |
| Participant evidence (qualification and submitted) | eligibility; opportunity | high, commercial | the participant and authorized admin only; never the organizer or competitors, also after winning | competition closing | none | keep winners' and unsuccessful alike | D-148, D-207; DEPLOYED, switched off |
| Organizer documents and approved opportunity documents | publication; opportunity | medium to high | organizer and reviewer; participants only clean, approved, on a published opportunity, without file name | opportunity closing | none | keep | D-113, D-148; DEPLOYED, switched off |
| Competition records and offers | record; competition, opportunity | high, commercial | per competition and confidentiality rules | competition closing | rows never deleted | keep | D-105, `opportunity-publishing.md`; DEPLOYED, switched off |
| Reservation and allocation records | record; competition | high | parties concerned; authorized admin | final state | none | keep | D-108; DEPLOYED, switched off |
| Contracts and attachments | obligation; contract | high | contract parties; authorized admin | end of contract and obligations | none | keep | `commitment-contract-tracking.md`; UNVERIFIED |
| Financial documents, invoices, payment evidence | accounting; competition | high | liable party; finance keys | settlement | none | keep; ledger rows never edited | D-168, D-205; invoices DEPLOYED switched off, ledger NOT MERGED |
| Support tickets (whole ticket, messages, history, access rows, escalations, attachments) | support; notification | medium to high | ticket access rules | ticket closure | 2 years after closure, automatic, switch off | keep switch off until hold exists and activation is approved | D-178, D-207; NOT MERGED |
| Undertaking acceptance evidence | proof of acceptance; identity | high | the accepting party; authorized admin | end of related obligations | none | keep | D-198, D-202; NOT BUILT |
| Administrative and offboarding records | accountability; admin | high | central RBAC | offboarding | keep, no automatic deletion | keep | D-197; partly NOT BUILT |
| Security and audit records | accountability; audit | high | `audit:view`, `audit:export` | record timestamp | 1 year, then encrypted archive; no hard delete | unchanged | D-100, D-101; UNVERIFIED |

Related non-document records keep their own approved rules: registration e-mail delivery records, 180 days with automatic deletion (D-133, deployed); notification delivery records, 180 days from the final state, never deleted while the outcome is unknown (D-178, switch off).

## Gaps

1. Legal periods for every category without one.
2. No usable legal-hold function; required before any deletion is switched on.
3. Access, audit and backup controls of several categories need verification by their owners.
4. Deletion and anonymization method, including backups.

## Approved 2026-12-28, pending implementation

The Decision Log is canonical.

- **D-278, first part (built, not deployed):** a retention period in months per document category in the operational configuration, through the same draft, approval and publication as every other setting. No service reads a period, so publishing one deletes nothing. The cleanup of support tickets is closed in code (`DOCUMENT_DELETION_APPROVED`), whatever `RETENTION_CLEANUP_ENABLED` says. Only the support period has an approved value (24 months, D-178); the others wait for the legal review.
- **D-278, still missing:** a central legal hold with its routes, permission and page.
- **D-278 (requirement):** configurable retention policy per category (identity, corporate, commercial, contractual, financial and the other categories above), with legal holds. No automatic deletion, and no deletion at all, until the policy and the execution procedure are approved.
