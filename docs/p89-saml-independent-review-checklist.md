# P89 SAML independent security review and residual-risk record

**Status:** Awaiting independent human security reviewer  
**Purpose:** Required before P89.4 selects a SAML library or any SAML implementation begins.

This review must be completed and personally attested by a qualified human security reviewer who did not implement the SAML library evaluation, candidate probes, or proposed Helixis adapter. An AI-generated assessment, automated workflow, or engineering-team self-review is supporting material only and does not satisfy this independent human gate. The reviewer must record relevant SAML/XML-signature security competence and a conflict-of-interest declaration. The author of the review cannot self-approve this record.

## Review package

- P88 SAML architecture and security contract.
- P89.1 comparative library evaluation.
- P89.2 exact Node-SAML v5.3.0 source review and Actions evidence artifact.
- P89.2 samlify 2.15.1 exact-release source review and its candidate test/audit artifact, when complete.
- Current Java Spring Security/OpenSAML implementation and P93.1–P93.6 synthetic, mTLS, PostgreSQL and session-boundary evidence for the exact immutable reviewed head.
- P94.1 tenant/provider/version/purpose-bound data-key wrapping contract and fail-closed composition.
- Helixis identity, tenant membership, facility scope, role, granular permission, and product-grant invariants.
- Explicit exclusions: IdP-initiated SSO, SLO, Artifact/SOAP/ECP, encrypted assertions, dynamic metadata trust, live patient data, clinical write operations and production enablement.

## Required independent review checklist

The reviewer should independently reproduce or challenge each result, not merely read the summary.

### Candidate implementation and XML security

- [ ] Exact package tarball/source commit and lockfile graph match the proposed version.
- [ ] Complete direct and transitive production dependency audit; advisories and licenses reviewed, including nested copies.
- [ ] XML parser rejects DOCTYPE, external and parameter entities, XInclude, malformed/ambiguous XML and parser differentials.
- [ ] No file, network, schema or external entity resolution can be triggered by untrusted XML.
- [ ] Raw POST form size, decoded XML size, depth, node count, attributes, transform count and processing budget are enforced before/at parser boundaries.
- [ ] Signature verification rejects duplicate IDs, multiple or ambiguous signatures/assertions, wrapping, unexpected reference targets, external references, and untrusted embedded certificates.
- [ ] Only the exact verified assertion node is used for identity extraction. Unsigned Response fields are never treated as authenticated.
- [ ] Exact initial SignatureMethod allowlist is enforced: RSA-SHA256 only (`http://www.w3.org/2001/04/xmldsig-more#rsa-sha256`).
- [ ] Exact initial DigestMethod allowlist is enforced: SHA-256 only (`http://www.w3.org/2001/04/xmlenc#sha256`).
- [ ] Exact initial SignedInfo CanonicalizationMethod allowlist is enforced: Exclusive C14N 1.0 without comments only (`http://www.w3.org/2001/10/xml-exc-c14n#`).
- [ ] Exact Reference Transform sequence is enforced in order: Enveloped Signature (`http://www.w3.org/2000/09/xmldsig#enveloped-signature`), then Exclusive C14N 1.0 without comments (`http://www.w3.org/2001/10/xml-exc-c14n#`); no parameters or additional transforms.
- [ ] XPath, XPath Filter 2.0, XSLT, XPointer, custom/unknown transforms, transform reordering, extra transforms, unapproved parameters, SHA-1 and all unlisted algorithms are rejected.
- [ ] Only RSA signing keys of at least 2048 bits are accepted in the initial profile; weak keys, other key families and algorithm/key mismatches are rejected.
- [ ] At least one valid signature cryptographically covers the exact Assertion consumed: either a signature referencing the exact Assertion ID, or a Response signature referencing the exact Response ID and covering the complete Response including that Assertion.
- [ ] A Response signature is not required when the exact Assertion is directly signed; an Assertion signature is not required when the complete Response including the exact Assertion is signed.
- [ ] If both signatures are present, both are independently validated. Any invalid, extra, unexpected, ambiguous or improperly targeted signature causes rejection; no fallback is allowed.
- [ ] In Assertion-only mode, only the signed Assertion supplies identity, issuer, subject, audience, conditions, authentication statement, signed bearer Recipient and signed SubjectConfirmationData.InResponseTo. Unsigned Response fields are never trusted for identity, correlation, routing, tenant/provider selection or authorization.
- [ ] In Assertion-only mode, Response-level Destination/InResponseTo/Issuer/Status are required consistency checks only; mismatches reject, but matching unsigned values do not establish trust. InResponseTo correlation must come from the signed Assertion and match the server-held transaction.
- [ ] In Response-signature mode, the verified Response signature covers the complete Response and the exact Assertion consumed; covered Response fields may be relied upon only after verification.
- [ ] Signed Assertion issuer, audience, Recipient, ACS, bearer SubjectConfirmation, NotBefore, NotOnOrAfter, authentication instant and maximum age are exact and fail closed when missing or ambiguous. Response-level fields are trusted only when covered by a verified Response signature; otherwise they are rejection-only consistency checks.
- [ ] SP-initiated InResponseTo is bound to a server-generated request transaction, tenant, provider, SP entity ID, ACS, browser correlation and expiry.
- [ ] Request consumption and assertion replay insertion are atomic and durable across processes, instances and restarts. Concurrent replay permits at most one success.
- [ ] Encrypted assertions, unsolicited responses and all out-of-profile bindings are rejected.

### Helixis authorization and operational boundaries

- [ ] A successful SAML authentication proves a person identity only; it grants no tenant, facility, product or clinical permission.
- [ ] Identity is keyed only by exact validated (issuer, subject); no email-based auto-linking occurs.
- [ ] Helixis membership, facility scope, roles, granular permissions and product grants remain authoritative.
- [ ] IdP groups/attributes do not create or elevate tenant membership or clinical access.
- [ ] Provider configuration, certificates, enablement and rollover remain institution-controlled, disabled by default, audited and independently approved.
- [ ] Secrets remain outside source control and outside browser-controlled state.
- [ ] Handoff data-key wrap and unwrap are scoped by exact tenant, provider, immutable provider version and purpose.
- [ ] Wrapped-key references identify immutable key versions; unwrap uses the exact persisted reference, never a mutable alias or current-key fallback.
- [ ] Missing, unreachable, denied, revoked, expired, unknown-reference, wrong-scope and wrong-version key operations fail closed; no local/software/environment-key or alternate-provider fallback exists.
- [ ] The institution has explicitly decided key custody ownership, isolation unit, approval/separation of duties, rotation, emergency revocation, recovery, availability and audit requirements before a production adapter is implemented.
- [ ] No SAML flow can bypass the existing OIDC/session/authz services or invoke clinical endpoints, connectors, write operations or autonomous decisions.
- [ ] Institution interoperability testing, security operations, backup/recovery and clinical governance gates are not inferred from CI.

## Candidate disposition

The current engineering assessment is no-go for Node-SAML 5.3.0 and not approved for samlify 2.15.1. The reviewer should either:

1. Confirm the no-go decision and require a different candidate or a remediated release; or
2. Identify exact, testable controls that close every mandatory P88/P89 gap for a specific immutable candidate version, with evidence and residual risks.

A residual-risk statement or owner acceptance cannot waive a mandatory P88 requirement, an invalid signature, an unsigned/incorrectly covered Assertion, weak or unapproved cryptographic algorithms, non-atomic replay/correlation, or another fail-closed authentication requirement. A candidate with any such unresolved failure remains NO-GO / NOT APPROVED.

Do not accept a warning, documentation promise, metadata flag, test-only fake cache, direct-dependency scan, or passing upstream unit suite as a substitute for a fail-closed security control.

## Independent reviewer decision (reviewer completes)

- Reviewer full name / organization:
- Relevant SAML, XML Signature and application-security competence / experience:
- Independence / conflict-of-interest declaration:
- Exact candidate package and version reviewed (or “no candidate approved”):
- Exact source commit and lockfile digest:
- Review date:
- Evidence artifact IDs / links:
- Unresolved findings and severity:
- Residual-risk acceptance (explicitly list each accepted risk and owner):
- Decision: APPROVE FOR P89.4 SELECTION / NO-GO / REQUIRES REMEDIATION
- Signature / ticket / report reference:

**Approval boundary:** Even a P89.4 library-selection approval does not authorize institutional IdP activation, production deployment, clinical access, clinical data import, or database migration. Those retain their independent institutional gates.


## Additional candidate submitted for review — Spring Security / OpenSAML

The engineering team has prepared a separate, unapproved Java candidate record: [P89 Spring Security/OpenSAML candidate review](p89-spring-opensaml-candidate-review.md). The proposed service topology and handoff are documented in [the Java service boundary](saml-java-service-boundary.md) and [the identity handoff contract](saml-java-identity-handoff.md).

This Java candidate is distinct from the previously reviewed Node-SAML 5.3.0 (NO-GO) and samlify 2.15.1 (NOT APPROVED) candidates. Those dispositions are not reversed. The Java proof harness currently has two local test source files, no production service source, and seven engineering-reported passing tests. Its POM overrides the OpenSAML module family to 5.3.0 although the Spring Security 7.2.1 SAML provider POM declares 5.2.3. The exact compatibility and security implications must be independently reviewed.

Additional Java-specific review items:

- [ ] Obtain the immutable proof-harness source archive/revision, POM, raw test output, Surefire reports, effective POM, full dependency tree and SHA-256 digests; independently reproduce all seven tests.
- [ ] Review Spring Security 7.2.1 and OpenSAML 5.3.0 exact source and complete dependency graph, including the 5.2.3-to-5.3.0 override and every OpenSAML module.
- [ ] Review current Spring/OpenSAML/XML-security advisories and licenses at the review date; archive machine-readable reports.
- [ ] Independently reproduce stock-provider SHA-1 signature, SHA-1 digest and trusted RSA-1024 acceptance, and assess the exact custom validator policies and their composition with defaults.
- [ ] Verify every present signature, exact verified-node identity, response/assertion cardinality, reference target, transforms and P88 algorithm/key policy.
- [ ] Review the Spring SAML filter chain, response converter, SecurityContext persistence and session behavior against the proposed stateless Java-to-Next.js handoff.
- [ ] Review parser hardening and ingress resource limits at a real HTTP boundary; fixture-level XML tests are insufficient.
- [ ] Review durable transaction consumption, Response/Assertion replay, browser correlation, mTLS, handoff issuance/consumption, service database roles and failure/race behavior.
- [ ] Confirm no SAML-derived identity can create membership, facility scope, role, permission, product grant or clinical access.

The reviewer must issue a separate scoped decision for this exact Java candidate. A positive decision may authorize only a bounded service implementation experiment if the reviewer explicitly says so. It does not approve production deployment, institutional IdP activation, database migration or clinical access. See the candidate review record for the requested decision categories and attestation fields.


## Owner authorization update — 2027-01-01

The project owner has authorized proceeding with implementation and has superseded prior candidate NO-GO/NOT-APPROVED dispositions as implementation blockers. The full SAML implementation may proceed. Consolidated validation is deferred until implementation completion, and independent testing/review is required before launch.

The checklist remains the planned pre-launch independent validation scope. Its existence does not mean validation has already occurred. The implementation team must retain the P88 invariants and use this checklist to organize the final independent assessment.


## P94.2 — institutional key-custody and lifecycle review

Use the signed, versioned [P94.2 institutional key-custody decision record](saml-institutional-key-custody-decision-record.md) as the source of institution-specific answers. The reviewer must verify the institution completed the record; do not treat the uncompleted template or this checklist as approval.

### Ownership and isolation

- [ ] Named institutional key custodian, security approver, infrastructure operator, incident commander, audit/records owner and Helixis service/runtime owners are assigned with backups and escalation routes.
- [ ] Requester, approver and executor separation is explicit; break-glass access has bounded authorization, alerting and retrospective review.
- [ ] The institution selected and justified the isolation unit (service, institution, tenant, provider or layered) and defined cross-scope denial.
- [ ] Institution-to-tenant/provider mapping is authoritative, access-controlled, auditable and independently tested where institution-level scope is selected.
- [ ] The reviewer confirmed whether P94.1 context is sufficient. It currently carries tenant/provider/provider-version/IDENTITY_HANDOFF only and no institution ID; any required extension is a separately reviewed change.
- [ ] Runtime principals have only scoped cryptographic use permissions; administration, export and audit read access are separated.

### Asset lifecycle and operational controls

- [ ] SP signing, IdP public verification certificates, handoff wrapping keys, transient DEKs and workload mTLS credentials have separate ownership, purpose and custody rules.
- [ ] Provisioning/generation/import, activation, approval, validation and rollback runbooks are approved and evidenced.
- [ ] Per-asset cryptoperiod, rotation triggers, overlap, immutable key-version references and historical unwrap policy are approved.
- [ ] Rotation never substitutes a mutable alias/current key for a stored immutable key reference and does not silently make stale SAML transactions valid.
- [ ] Revocation authority, emergency process, propagation, active transaction/handoff disposition, incident notifications and post-incident review are approved and tested.
- [ ] Backup, restore, key recoverability, irrecoverability, RTO/RPO, deletion and crypto-erasure decisions are explicit; database restore is not assumed to restore key access.
- [ ] Availability, bounded retries, outage fail-closed behavior, on-call ownership, monitoring and service objectives are approved.
- [ ] Audit events, integrity controls, retention, legal hold, evidence access and prohibited log content are defined.
- [ ] Residency, jurisdiction, contractual controls, support access, vendor exit and deletion attestations are reviewed by authorized institutional functions.

### Implementation and activation gates

- [ ] G0 institutional decision record is complete and signed by named institutional approvers.
- [ ] G1 contract-fit review confirms the isolation and purpose choices are represented by P94.1 or a separately approved contract amendment.
- [ ] G2 adapter design, threat model, permissions, errors, lifecycle integration and rollback have been reviewed.
- [ ] G3 independent review includes adversarial scope, wrong-version, revoked-reference, outage, concurrent-use, rotation and recovery testing.
- [ ] G4 production provisioning is performed using the approved institutional ceremony with evidence kept outside source control.
- [ ] G5 rotation, revocation, recovery, outage and audit exercises have passed and are retained.
- [ ] G6 the institution separately authorizes the exact deployment/configuration and SAML activation.

No CI result, repository owner authorization, completed markdown template or PR merge can satisfy an institutional approval gate. Missing ownership, evidence or approval leaves the candidate BLOCKED. No vendor, KMS/HSM, cloud topology or SDK is to be inferred from the implementation.


## P94.3 — key-provider consumer and adapter conformance

- [ ] Run `SamlDataKeyWrappingProviderConformanceTest` and tie the result to the exact immutable candidate commit.
- [ ] Verify the actual cipher sends tenant, provider, immutable provider version and `IDENTITY_HANDOFF` on both wrap and unwrap.
- [ ] Verify ciphertext decryption uses the exact stored immutable reference after rotation; no mutable alias/current-key lookup is accepted.
- [ ] Verify revoked and unknown references fail even when a newer active version exists.
- [ ] Verify wrong tenant/provider/provider version/reference cannot release plaintext, including when testing the AES-GCM associated-data boundary separately from adapter authorization.
- [ ] Verify no-backend wrap and unwrap fail at the cipher boundary and no local/software/environment-key/alternate-provider fallback exists.
- [ ] Verify a provider returning a malformed/non-AES-256 DEK cannot release identity plaintext.
- [ ] Do not treat the in-memory test fixtures as an implementation or cryptographic provider. Obtain separate implementation-specific evidence for the actual institution-approved adapter, exact access policy, outage/timeout/throttle, concurrency, rotation/revocation propagation, recovery, audit and least privilege.
- [ ] Confirm the institution's signed P94.2 isolation and lifecycle decisions are compatible with the P94.1 context or that a narrow separately reviewed contract amendment exists.


## P94.4 — plaintext data-key memory handling

- [ ] Confirm the provider treats wrap input as borrowed, read-only, and does not retain/mutate it.
- [ ] Confirm the cipher clears the borrowed wrap buffer after provider return and exception.
- [ ] Confirm any adapter-internal plaintext copies are bounded to the operation and cleared according to the approved runtime/cryptographic boundary.
- [ ] Confirm unwrap transfers a fresh mutable 32-byte buffer to the caller, not a shared/internal provider array.
- [ ] Confirm the cipher clears the unwrapped DEK after both successful AES-GCM decryption and authentication/key failure.
- [ ] Review JCE/runtime/diagnostic/crash-dump residual key exposure; do not interpret application array clearing as proof of complete JVM or hardware zeroization.
- [ ] Verify the institution-approved adapter's exact implementation and runtime evidence independently; the in-memory conformance fixtures do not prove provider-internal erasure.


## P94.5 — plaintext identity-envelope buffer handling

- [ ] Confirm the cipher's decrypted identity-envelope array is treated as a temporary owned buffer by SamlIdentityHandoffService.consume.
- [ ] Confirm the service clears that decrypt-result array after defensive snapshot creation, including exceptional snapshot-construction paths.
- [ ] Confirm ConsumedHandoff provides defensive access and an idempotent clear operation for its service-owned snapshot.
- [ ] Confirm the private controller transfers one defensive copy into the response DTO and clears the service-owned snapshot in a finally block.
- [ ] Confirm the response payload remains byte-for-byte compatible with the Next.js consumer and no handoff/API/session/authorization semantics change.
- [ ] Review Jackson/JVM/transport buffer handling separately; do not claim complete zeroization or assume application clearing erases framework/runtime copies.
- [ ] Review the receiving Next.js process's response parsing and plaintext-buffer lifecycle independently.


## P94.6 — Next.js plaintext handoff buffer review

- [ ] Verify the Node protocol client owns copies of incoming HTTP response chunks and clears them on response success, invalid content type, malformed JSON, stream abort/close and size-limit failure.
- [ ] Verify the assembled response-body Buffer is cleared after parsing on both success and failure.
- [ ] Verify the strict handoff parser clears the Base64-decoded plaintext-envelope Buffer after UTF-8/JSON parsing and after every subsequent schema/binding rejection.
- [ ] Verify ACS clears each bounded raw SAML POST stream chunk and the assembled request Buffer after forwarding, including request size and transport failures.
- [ ] Verify the mutable outer consume-response object's encoded envelope string reference is blanked immediately after strict parsing on both accepted and rejected envelopes.
- [ ] Verify the response schema, tenant/provider/version/ACS binding, identity-only claims, one-time consume and existing Helixis session behavior are byte/behavior compatible.
- [ ] Review immutable JavaScript strings, TextDecoder/JSON/V8 allocations, TLS/HTTP buffers, diagnostics, garbage collection and downstream session persistence as runtime residual-copy limitations; do not claim full Node.js zeroization.
- [ ] Verify no SAML-derived groups, roles, memberships, facilities, permissions or clinical grants enter the VerifiedIdentity/session contract.


## P94.7 — SAML request-side buffer ownership review

- [ ] Verify the ACS route treats Fetch ReadableStream chunks as borrowed and never mutates source chunks.
- [ ] Verify accepted form chunks are copied into application-owned Buffers and only those copies are cleared after bounded body assembly.
- [ ] Verify over-limit requests are rejected without retaining or mutating the overflowing source chunk; previously retained owned chunk copies are still cleared by finally.
- [ ] Verify the assembled form Buffer is cleared after mTLS validation success and failure.
- [ ] Verify the mTLS client leaves a caller-provided Buffer unchanged and documents that caller's ownership/cleanup responsibility.
- [ ] Verify JSON request bytes remain intact until the write callback or terminal close (or pre-submission rejection), and both successful and failed calls settle only after transport release. Verify early response, timeout, write error and synchronous submission failure cannot release borrowed bytes prematurely.
- [ ] Verify request bytes received by the synthetic mTLS server remain exact and request content types/headers and protocol paths are unchanged.
- [ ] Review Node TLS/socket/kernel buffering and immutable JS request strings/objects as runtime residual copies; do not claim complete transport or V8 zeroization.
