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
| 2a | Foreign signers | Foreign persons and companies may be parties (D-279) | Whether a foreign natural person or a foreign company's representative can obtain a certificate the provider accepts, and how |
| 3 | Representatives | The platform names the one verified signing representative of a company (D-201) | Whether the provider can restrict a signing request to a named person by national identifier; what happens when the representative changes while a request is open |
| 4 | Two signers | Two independent signers on one document, in any order, each with a separate status and evidence | Whether order can be free; whether each signature is independently verifiable |
| 5 | Version binding | Both sign exactly the same document version; the platform can prove which bytes were signed | Hash algorithm, where the hash appears in the evidence, whether a changed document invalidates open requests |
| 5a | Replacing a request | The platform can cancel a pending request and open a new one for a new document version; a signature given on the old version never counts for the new | Whether a pending request can be cancelled, what the signer sees, whether a partly signed request can be cancelled |
| 6 | Evidence | For each signature: signer identity as in the certificate, certificate chain and validity at signing time, time of signing, document hash, a unique evidence identifier | Evidence format, whether it is verifiable without the provider, the source of the signing time (trusted time stamp or the provider's own clock), revocation checking at signing time |
| 7 | Retrieval | The platform can fetch the signed document and the evidence at any later time by identifier | Retention period at the provider, export format, retrieval after the contract ends |
| 8 | Callbacks | Status changes are sent to the platform, authenticated, each with a unique event identifier (D-073) | Authentication method, retry schedule, ordering guarantees, replay on request |
| 9 | Reconciliation | The platform can query the current status of any request, so a lost callback is recoverable | Status query interface, rate limits, the complete list of statuses and which are final |
| 10 | Failure and refusal | A provider failure must be distinguishable from a signer's refusal (D-282) | Distinct statuses for refusal, expiry, abandoned session, invalid signature and technical failure |
| 11 | Sandbox | A test environment with test certificates, no legal effect and no real identities | Availability, differences from production, test certificate issuance |
| 12 | Security | Transport security, access keys per environment, least-privilege keys, audit of the provider's own access | Certifications, penetration testing, incident notification, sub-processors |
| 13 | Data location and privacy | Which personal data the provider stores and where | Data location, deletion on request, access by provider staff |
| 14 | Retention | Signed documents and evidence remain available for the retention the platform's policy sets (D-278) | Maximum retention, cost of retention, behaviour at contract end |
| 15 | Availability | A confirmed provider outage pauses the signing deadline (D-284), so an outage must be provable | Availability commitment, maintenance windows, status page, outage notification with start and end times |
| 15a | Hidden identities | Only aliases are visible to the other party until both signatures are verified (D-285) | Whether the signing screens, the document, the certificate details and notices can hide one signer from the other throughout signing; if not, what is shown |
| 16 | Legal suitability | The signature must have the legal effect the legal adviser requires | Legal basis claimed by the provider, accreditation, references; to be assessed by the legal adviser |
| 17 | Languages and devices | Signers use Persian and English interfaces on mobile and desktop | Supported languages, right-to-left display, devices and tokens needed by the signer |
| 18 | Pricing | To be asked, not assumed | Price per signature, per document, per verification, setup and monthly fees, sandbox cost |
| 19 | Replacement | The platform must be able to change provider without losing the validity or the retrievability of earlier signatures | Export of all evidence, verifiability without the provider, notice period |

## 3. What stays inside the platform

- The commitment record per allocation and a track per signer (`data-models.md` §5.1, §5.2), the deadlines (D-038, D-250), and the rule that establishment needs both verified signatures.
- Idempotent handling of provider events and an operator-triggered replay; never a second "mark as signed" path (D-073).
- Posting of each party's fee as debt at establishment (D-282), which is not a provider function.

## 4. Security requirements (agreed with the platform security owner, Agent1)

**A provider qualifies only if:**

1. Signatures are made on the provider's platform. The platform never receives a private key, PIN or signing code.
2. Per signatory it returns: certificate subject, a national identifier or another agreed identity match, serial, issuer, validity, revocation status at signing time, and a trusted time of signing.
3. The signed file is verifiable independently of the provider, with its hash and the evidence record.
4. It offers an authenticated status read by request identifier. That read decides; a callback only tells the platform to read.
5. Callbacks are signed over the raw body (HMAC or asymmetric), with a timestamp, a unique event identifier and the platform's request identifier.
6. Creation is idempotent under the platform's own reference; completed, refused, expired and cancelled are terminal states; the platform can cancel an open request.
7. Test and live environments and credentials are separate, rights are limited per credential, and rotation allows an overlap.
8. Retention of documents and evidence, data location, deletion after the agreement and incident notice are stated.
9. It can sign without showing one party's name, certificate or contact details to the other before both signatures are verified (D-285): not on the signing page, in the document, in its messages, in file properties or in the certificate panel of a downloaded file. This is assessed in writing and by a trial in its test environment before any activation. If it cannot, the platform gives no party access to the signed file and the provider sends nothing to the other party until the disclosure gate opens; if that is not possible either, the provider does not qualify.
10. It confirms outages in writing or on a status page, with start and end times (D-284).

**On the platform side (`contract-service`), as requirements for the later build:**

1. Callback checked on the raw body in constant time, with a size limit, a short time window and two secrets during rotation; no session or cookie. An unauthenticated call gets a neutral refusal and changes nothing.
2. The event identifier is a unique row in PostgreSQL, written in the transaction that changes the state; Redis (D-062) is a fast path only. States move forward only; a late or older event is recorded and changes nothing; completed is final.
3. A party counts as signed only when all hold: the status read says completed; request, allocation and party are the platform's own; the hash signed equals the hash sent; the signatory is the expected person; the certificate was valid and not revoked at signing time; the signing fell inside the deadline. One party never counts for the other. Any mismatch or missing answer means not signed, and is visible to staff.
4. The transaction is established once, in one database transaction, when both parties are signed.
5. Before a request is created and again before completion is accepted, `contract-service` asks `identity-service` who may sign for the party now. A signature that was valid when given stands if the representative is replaced afterwards: the later check never voids it. If the authority ended before a signature was given, no request is created for that person. Where the signer's identity verification is revoked the case is held for legal review (D-237 item 2) and staff see it.
6. No route, permission or status edit marks a party as signed. An operator may only ask for a new status read or cancel an open request.
7. Credentials live only in Vault, readable by `contract-service` alone, and never appear in panel answers, logs or Git. The provider address comes from an allowlist; redirects are not followed; every call has a time limit.
8. Signed documents are kept in private storage of their own, written once, with the hash in the database, short-lived access after a rights check, and every access recorded. Neither party may open a file that shows the other party's identity or certificate before the disclosure gate (D-017).
9. Logs carry request identifier, event identifier, state and result; never the body, a certificate, a national identifier, a signing link or a token.
10. Open requests are read periodically and before a deadline expires, so a lost callback does not release a signed allocation. An unknown outcome stays unknown and is never sent again blindly.
11. The signing deadline pauses only on an outage confirmed by evidence: the platform's own failed status reads, or the provider's confirmation. Start, end, source and confirmer are kept. During the pause nothing is released; when it ends the status is read first, then the remaining time resumes (D-284).
12. The deadline is for signing: a signature whose verified signing time is inside it counts even when verification arrives later. A completed status that arrives during "wait" wins. A completion that arrives after another outcome was chosen is recorded, changes nothing and is shown to staff.
13. `contract-service` sends the identifier from the certificate to `identity-service` and receives match or no match; no national identifier leaves `identity-service`.

**Question from item 8 (Decision D-285).** Both parties sign the same authoritative document version, and only aliases are shown until both signatures are verified. Each candidate must say whether it can keep one party's identity and certificate hidden from the other throughout signing, and how. A technical or legal conflict is reported to the owner before activation. The platform model keeps the document version and its hash on the commitment and the signed file or files on each party's signing record, so that either one shared file or one file per party fits. In the simulator both parties sign a file that shows aliases only; the organizer needs an alias for this, which D-113 defines for participants only. The legal effect of signing a document that names aliases, and the provider's ability to do it, are conditions of activation.

## 5. Owner decisions that touch this boundary

- Decided: payment period from establishment (D-283); signing-deadline pause and outcomes (D-284); aliases until both signatures are verified (D-285).
- Pending: what a new version of the standing undertaking, a replaced representative or a renewed verification does to a standing acceptance (OD-082); offers and the automatic remainder under a debt (OD-087).

## 6. Not authorized by this document

Choosing, contacting or paying a provider; sending a real document or real identity data to a provider; production use or activation; any change to the approved decisions it cites.
