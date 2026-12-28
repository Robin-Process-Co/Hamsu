# External digital-signature provider — requirements specification

**Status: PROPOSED requirements. No provider is chosen, contacted or paid; nothing is activated.** Prepared under Decision D-282 for the transaction commitment. It states what the platform needs from an external signature platform so that candidates can be asked the same questions. It describes no capability of any real provider: every item is a requirement or a question, to be confirmed by the provider in writing. Legal suitability is decided by the legal adviser, not by this document.

Owners: transaction commitment and the provider boundary — `contract-service` (Agent2). Secrets, network, callbacks at the edge, releases — Agent1. Screens — Agent4. Notices — Agent3.

## 1. What the platform will and will not do

- One transaction commitment per allocation, signed by the organizer and that winner on the same document version (D-111, D-282).
- A transaction is established only when both signatures are verified by the platform against the provider's evidence. A browser redirect, an unverified callback, a one-time code, a checkbox, an image, an upload or a manual status never counts. There is no fallback and no administrative override (D-045, D-282).
- The platform builds no signature engine, PKI or certificate authority and holds no signer's private key.
- The provider is reached only through one boundary, `DigitalSignatureProvider`. Until a provider is approved, only a simulator exists, for development and tests; it cannot be enabled where real users sign.

## 2. Requirements and questions for a provider

| # | Area | Requirement | To be answered by the provider |
|---|---|---|---|
| 1 | Certificates for persons | Each natural person signs with a certificate-based digital signature issued to that person | Which certificates are accepted, who issues them, how a signer obtains one, how long it takes, what it costs the signer |
| 2 | Certificates for companies | A legal entity is bound through its authorized representative | Whether the signature is the representative's personal certificate, an organizational certificate, or both; how the link between representative and company is evidenced |
| 3 | Representatives | The platform names the one verified signing representative of a company (D-201) | Whether the provider can restrict a signing request to a named person by national identifier; what happens when the representative changes while a request is open |
| 4 | Two signers | Two independent signers on one document, in any order, each with a separate status and evidence | Whether order can be free; whether each signature is independently verifiable |
| 5 | Version binding | Both sign exactly the same document version; the platform can prove which bytes were signed | Hash algorithm, where the hash appears in the evidence, whether a changed document invalidates open requests |
| 6 | Evidence | For each signature: signer identity as in the certificate, certificate chain and validity at signing time, time of signing, document hash, a unique evidence identifier | Evidence format, whether it is verifiable without the provider, time-stamping source, revocation checking at signing time |
| 7 | Retrieval | The platform can fetch the signed document and the evidence at any later time by identifier | Retention period at the provider, export format, retrieval after the contract ends |
| 8 | Callbacks | Status changes are sent to the platform, authenticated, each with a unique event identifier (D-073) | Authentication method, retry schedule, ordering guarantees, replay on request |
| 9 | Reconciliation | The platform can query the current status of any request, so a lost callback is recoverable | Status query interface, rate limits, the complete list of statuses and which are final |
| 10 | Failure and refusal | A provider failure must be distinguishable from a signer's refusal (D-282) | Distinct statuses for refusal, expiry, abandoned session, invalid signature and technical failure |
| 11 | Sandbox | A test environment with test certificates, no legal effect and no real identities | Availability, differences from production, test certificate issuance |
| 12 | Security | Transport security, access keys per environment, least-privilege keys, audit of the provider's own access | Certifications, penetration testing, incident notification, sub-processors |
| 13 | Data location and privacy | Which personal data the provider stores and where | Data location, deletion on request, access by provider staff |
| 14 | Retention | Signed documents and evidence remain available for the retention the platform's policy sets (D-278) | Maximum retention, cost of retention, behaviour at contract end |
| 15 | Availability | Signature deadlines depend on the provider being reachable | Availability commitment, maintenance windows, status page, outage notification |
| 16 | Legal suitability | The signature must have the legal effect the legal adviser requires | Legal basis claimed by the provider, accreditation, references; to be assessed by the legal adviser |
| 17 | Languages and devices | Signers use Persian and English interfaces on mobile and desktop | Supported languages, right-to-left display, devices and tokens needed by the signer |
| 18 | Pricing | To be asked, not assumed | Price per signature, per document, per verification, setup and monthly fees, sandbox cost |
| 19 | Replacement | The platform must be able to change provider without losing the validity or the retrievability of earlier signatures | Export of all evidence, verifiability without the provider, notice period |

## 3. What stays inside the platform

- The commitment record per allocation and a track per signer (`data-models.md` §5.1, §5.2), the deadlines (D-038, D-250), and the rule that establishment needs both verified signatures.
- Idempotent handling of provider events and an operator-triggered replay; never a second "mark as signed" path (D-073).
- Posting of each party's fee as debt at establishment (D-282), which is not a provider function.

## 4. Pending owner decisions that touch this boundary

- The start of the fee payment clock (OD-083).
- The outcomes of a missed signature deadline and whether a provider outage pauses it (OD-084).
- Which identity the commitment document shows before establishment, given that identities are disclosed only after it (OD-085).

## 5. Not authorized by this document

Choosing, contacting or paying a provider; sending a real document or real identity data to a provider; production use or activation; any change to the approved decisions it cites.
