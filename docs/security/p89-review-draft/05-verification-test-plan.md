# P88 adversarial verification test plan

**Status:** Test specification only — tests have not been created or run  
**Snapshot:** main e11a80de1b4c418148c75570b76ac30175bdb20d  
**Data:** Synthetic keys, certificates, tenants, users and XML only. No live IdP, real identities or patient data.

## 1. Current test-harness gap

No Java test source files were found under services/saml-java/src/test in the inspected main tree. The Java POM does not currently declare spring-boot-starter-test or another JUnit test dependency. The root Node test suite contains auth/identity tests but no SAML protocol tests. The test files below are proposed paths, not existing files.

Do not add a dependency or run an implementation change as part of this documentation draft. Once authorized, add the test framework in a separate implementation/test PR and retain exact test reports and dependency evidence.

## 2. Proposed exact test file layout

    services/saml-java/src/test/java/org/helixis/saml/protocol/HardenedSamlXmlParserTest.java
    services/saml-java/src/test/java/org/helixis/saml/protocol/SamlPostBindingDecoderTest.java
    services/saml-java/src/test/java/org/helixis/saml/protocol/SamlResponseSignatureVerifierTest.java
    services/saml-java/src/test/java/org/helixis/saml/protocol/SamlResponseSemanticValidatorTest.java
    services/saml-java/src/test/java/org/helixis/saml/protocol/SamlResponseProcessingServiceTest.java
    services/saml-java/src/test/java/org/helixis/saml/registry/JdbcSamlProtocolStateStoreIT.java
    services/saml-java/src/test/java/org/helixis/saml/registry/JdbcSamlProviderRegistryTenantIsolationIT.java
    services/saml-java/src/test/java/org/helixis/saml/api/SamlProviderAdminTenantIsolationIT.java
    tests/saml-oidc-session-boundary.test.cjs

Suggested command after the test framework and fixtures are added:

    mvn -B -ntp -f services/saml-java/pom.xml clean verify
    npm test

The Maven command is not expected to run a meaningful Java test suite today because the Java test source/dependency setup is absent. Do not report success until the proposed test classes exist and their reports are retained.

## 3. Cryptographic allowlist tests

Use synthetic RSA-2048 and RSA-3072 key pairs and trusted X.509 certificates. Generate valid fixtures using the exact allowed P88 profile, then mutate one property at a time and re-sign where needed so a test isolates algorithm policy rather than merely failing because the signature bytes are invalid.

| Test name | Mutation | Expected result |
|---|---|---|
| acceptsP88RsaSha256SignedAssertion | RSA-SHA256, SHA-256 digest, Exclusive C14N no comments, exact ordered transforms | Accept exact verified Assertion |
| rejectsSha1SignatureMethod | Set SignatureMethod to RSA-SHA1 and generate a valid SHA-1 signature | Reject before identity extraction |
| rejectsSha1DigestMethod | Use SHA-1 Reference DigestMethod with otherwise valid signature | Reject |
| rejectsUnknownSignatureMethod | Use unlisted URI, including ECDSA/HMAC variants | Reject |
| rejectsUnknownDigestMethod | Use unlisted digest URI | Reject |
| rejectsInclusiveCanonicalization | Replace Exclusive C14N with inclusive C14N | Reject |
| rejectsCanonicalizationWithComments | Use Exclusive C14N with comments | Reject |
| rejectsXPathTransform | Add XPath or XPath Filter 2.0 transform | Reject |
| rejectsXsltTransform | Add XSLT transform | Reject |
| rejectsXPointerOrExternalReference | Use XPointer or external/detached Reference URI | Reject |
| rejectsExtraOrReorderedTransforms | Add, remove, or reorder the exact two required transforms | Reject |
| rejectsTransformParameters | Add InclusiveNamespaces PrefixList or any unapproved parameter | Reject |
| rejectsRsa1024SigningKey | Use a trusted RSA-1024 key | Reject |
| rejectsNonRsaSigningKey | Use DSA, EC or HMAC key type | Reject |
| rejectsAlgorithmKeyMismatch | Declare RSA-SHA256 but provide a non-RSA or otherwise mismatched key | Reject |
| rejectsEmbeddedCertificateTrust | Embed an unconfigured certificate/key in KeyInfo | Reject; pinned provider cert remains sole trust source |
| rejectsInvalidAdditionalSignatureWithoutFallback | Include one valid permitted signature and one invalid/unexpected signature | Reject entire message |

Positive tests must also prove RSA-2048 and larger keys work when all other P88 conditions hold.

## 4. Destination and Recipient tests

Test both allowed signature modes separately.

### Directly signed Assertion; unsigned Response envelope

- Correct signed Assertion Recipient equal to registered ACS and signed SubjectConfirmationData.InResponseTo equal to server-held request: accept.
- Signed Assertion Recipient changed to another host/path: reject.
- Signed Assertion InResponseTo missing, stale, unknown or belonging to another tenant/provider: reject.
- Unsigned Response Destination missing or mismatched: reject as a P88 consistency failure.
- Unsigned Response InResponseTo missing or mismatched with signed Assertion correlation: reject as a consistency failure.
- Unsigned Response Issuer/Status mutation must never establish trust or route tenant/provider. Non-success status must reject; success status alone must never rescue a failed Assertion.
- Unsigned Response fields must never be used as authentication evidence.

### Signed Response covering the complete Response

- Correct signed Response Destination, InResponseTo, Success status, exact single Assertion and signed Assertion Recipient: accept.
- Tamper Destination, InResponseTo, Issuer, Status or Assertion after signing: reject.
- Signed Response with wrong Assertion Recipient or audience: reject.
- Verify that the consumed Assertion is the exact child Assertion inside the exact verified Response node.

## 5. DOCTYPE / XXE / malformed XML tests

Create parser fixtures under:

    services/saml-java/src/test/resources/saml/xxe/
    services/saml-java/src/test/resources/saml/malformed/
    services/saml-java/src/test/resources/saml/limits/

Required cases:

1. DOCTYPE with an external HTTP entity pointing to a local test HTTP canary — reject; canary receives zero requests.
2. DOCTYPE with file entity referencing a synthetic sentinel file — reject; sentinel contents never appear in parsed output, exception, logs or response.
3. External parameter entity and nested parameter entity — reject.
4. Internal entity expansion / exponential “billion laughs” payload — reject before expansion; bounded CPU/memory.
5. External DTD and external schema references — reject; no network or file access.
6. XInclude pointing to file and HTTP resources — reject; no resource resolution.
7. Malformed XML: unclosed tags, invalid nesting, truncated document, duplicate attributes, invalid encoding and illegal XML characters — reject, never parser-recover.
8. Deep nesting beyond configured depth — reject.
9. More than configured node count — reject.
10. More than configured attributes per element or attribute value size — reject.
11. Duplicate IDs, non-NCName IDs, multiple ID attributes and ambiguous Assertion IDs — reject.
12. EncryptedAssertion or nested Assertion — reject.

Use an in-process HTTP canary and temporary sentinel file. Assert zero outbound requests and no file disclosure. The test must observe parser behavior, not merely search the input for a DOCTYPE string.

## 6. Raw POST and resource-bound tests

Target SamlPostBindingDecoderTest and HardenedSamlXmlParserTest:

- Raw form body exactly at configured limit: process if otherwise valid.
- Raw form body one byte above limit: reject before Base64 decode or XML parse.
- Duplicate SAMLResponse or RelayState form keys: reject.
- Missing/oversized/malformed RelayState: reject.
- Base64 payload whose decoded XML exceeds maxXmlBytes: reject.
- XML at byte limit but over depth/node/attribute limits: reject.
- Transform count above two, excessive signature references, many certificates or pathological namespace/ID structures: reject.
- Slow body upload and aborted request: enforce ingress deadline and release buffers.
- CPU-heavy but byte-small XML/signature structures: bounded worker execution and timeout; do not rely only on a JavaScript timeout that cannot interrupt synchronous parsing.
- Verify reverse proxy/Next.js ingress rejects oversized raw body before framework form parsing and forwards original form bytes without parsing/logging.

## 7. Concurrent replay and transaction tests

Target JdbcSamlProtocolStateStoreIT using a real PostgreSQL integration database, not an in-memory substitute.

- Two independent connections consume the same outstanding request simultaneously: exactly one succeeds.
- Two service instances consume the same request simultaneously: exactly one succeeds.
- Same Response ID replayed against a new transaction: reject.
- Same Assertion ID replayed against a new transaction: reject.
- Duplicate Response insert succeeds but Assertion replay insert conflicts: whole transaction rolls back, including request consumption.
- Duplicate Assertion insert conflicts: whole transaction rolls back.
- Database disconnect during consume: no identity handoff is issued and transaction semantics remain deterministic.
- Process restart after request creation: outstanding transaction and replay state remain durable.
- Expired transaction or replay marker: reject; expiry cleanup cannot make a still-valid assertion replayable.
- Concurrent handoff consume using two connections: exactly one returns identity.
- Handoff consumed but Next.js session persistence fails: same handoff cannot be reused; new SP-initiated login required.

Use independent connections/processes and a barrier to start race contenders together. Assert exactly one accepted result, not merely that one insert eventually fails. Test with the actual non-owner, NOSUPERUSER, NOBYPASSRLS roles and the exact production-equivalent grants.

## 8. Cross-tenant isolation tests

Target JdbcSamlProviderRegistryTenantIsolationIT, SamlProviderAdminTenantIsolationIT and JdbcSamlProtocolStateStoreIT.

Seed synthetic tenants A and B, distinct provider IDs, certificates, requests, replay identifiers and handoffs.

- Tenant A cannot list, fetch, validate or mutate tenant B's provider or certificate.
- Tenant A cannot consume tenant B's RelayState, transaction, Response ID, Assertion ID or handoff.
- Tenant A callback cannot substitute tenant B provider ID, SP entity ID or ACS URL.
- A valid Assertion for provider B sent to provider A callback rejects.
- Tenant A cannot approve, disable, rotate, revoke or inspect provider B.
- A tenant administrator cannot approve their own enable request; a second authorized membership is required.
- Missing tenant context, malformed tenant ID or a database role with BYPASSRLS must fail deployment/startup policy.
- Verify tenant RLS is forced and the tested DB role is not table owner, superuser or BYPASSRLS.
- Verify transaction-local tenant context does not leak across pooled connections after commit, rollback or exception.
- Verify error responses do not reveal whether another tenant/provider/issuer/subject exists.

## 9. Identity and authorization tests

- Same email with different validated issuer/subject produces separate identities; no automatic account linking.
- Same issuer and exact NameID tuple resolves consistently.
- Different NameID Format, NameQualifier, SPNameQualifier or SPProvidedID produces a distinct canonical subject.
- Delimiter-like characters and Unicode in NameID fields cannot create encoding collisions.
- Transient or unsupported NameID rejects; email/UPN/displayName cannot substitute for subject.
- IdP group/role/permission claims never create a Helixis role, facility, product grant or clinical permission.
- A successfully validated identity with no active Helixis membership cannot access tenant or clinical resources.
- Provider disablement, certificate revocation or version change invalidates an outstanding transaction according to the documented policy.

## 10. OIDC/session/MFA non-bypass regression

The SAML integration must not change existing OIDC routes or semantics.

- Existing OIDC start/callback state, nonce, issuer, audience, signature and expiry tests remain green.
- Existing session creation, cookie attributes, expiry, logout and session revocation tests remain green.
- Existing recent-MFA and two-person approval checks remain required for SAML provider administration.
- SAML identity handoff cannot create a session until the private workload-authenticated consume boundary is complete.
- No fallback from SAML parser/signature/KMS/DB failure to unverified identity, email lookup or weaker session.
- A SAML identity with no Helixis membership is authenticated as an identity only and remains unauthorized for tenant/clinical operations.

## 11. Evidence required per test run

For each immutable candidate commit, retain:
- exact Java/Maven versions;
- effective POM and verbose dependency tree;
- full and runtime-only SCA/advisory and license reports;
- source commit and archive SHA-256;
- synthetic fixture generator source and fixture manifest/digests;
- raw Maven test output and Surefire XML reports;
- PostgreSQL version, migration revision, role/grant snapshot and concurrency logs;
- test environment attestation that no real identity, patient data, private institutional key or live IdP was used;
- reviewer distinction between personally reproduced tests and evidence inspected only.

A green test run is evidence for the tested revision and environment only. It is not independent security approval or production authorization.
