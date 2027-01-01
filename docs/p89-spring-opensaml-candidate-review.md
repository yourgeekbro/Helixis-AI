# P89 — Spring Security / OpenSAML Java SAML service candidate

**Status:** NOT APPROVED — candidate proof only; independent review package prepared, executable source bundle not yet attached  
**Assessment date:** 2027-01-01  
**Candidate versions:** Spring Security 7.2.1; OpenSAML 5.3.0; Java 21  
**Related documents:** docs/saml-federation-architecture.md, docs/saml-java-service-boundary.md, docs/saml-java-identity-handoff.md, docs/p89-saml-independent-review-checklist.md

## 1. Decision boundary

This document submits a new Java service-stack candidate for independent security and architecture review. It does not reverse the P89.2 no-go for Node-SAML 5.3.0 or the not-approved disposition for samlify 2.15.1. It does not select Spring Security/OpenSAML, authorize a production service, or claim that the SAML authentication component exists.

The candidate is an isolated proof of the Spring Security OpenSaml5AuthenticationProvider and OpenSAML APIs. It is not yet a runnable Java HTTP service, a complete SAML Service Provider deployment, or an integration with the Helixis Next.js session runtime.

The independent reviewer is asked to determine whether this exact stack merits a bounded service implementation experiment, what conditions must be met first, and whether the proposed service boundary is sound. A positive decision at this gate would not be production or institutional approval.

## 2. Evidence currently available

The local proof project is named p88-stock-provider-proof, version 0.1.0-SNAPSHOT. Its POM declares:

- Java compiler release 21;
- Spring Security BOM 7.2.1;
- spring-security-saml2-service-provider;
- OpenSAML BOM 5.3.0, plus opensaml-saml-api and runtime opensaml-saml-impl;
- JUnit Jupiter 5.12.2;
- Maven Enforcer dependency convergence and Java 21 checks.

The POM comment records that the Spring Security 7.2.1 SAML provider POM declares OpenSAML 5.2.3 and this proof deliberately overrides the OpenSAML module family to 5.3.0. That version-family override is a material compatibility-review item. The reviewer must inspect the effective POM, complete Maven dependency tree, all OpenSAML modules and all transitive dependencies; the convergence rule passing is not a substitute for source and compatibility review.

The local Windows workspace currently contains two test source files under src/test/java and no production Java service source. It does not declare a Spring Boot application, web server, servlet container, production routes, SAML provider registry, transaction repository, replay store, handoff API, mTLS configuration or Helixis session integration. The POM and test sources have not yet been attached to this Helixis repository branch. Until an immutable archive/revision and its hashes are supplied, the reviewer cannot independently reproduce the local evidence from this PR.

### Reported local build evidence

The engineering run on 2027-01-01 reported:

- Eclipse Temurin 21.0.13.1 and Apache Maven 3.10.3;
- mvn -B -ntp clean test completed with BUILD SUCCESS;
- DependencyCompatibilitySmokeTest: 3 tests;
- OpenSamlFixtureBootstrapTest: 4 tests;
- total: 7 passed, 0 failures, 0 errors, 0 skipped;
- Maven dependency convergence and the Java-version Enforcer rule passed.

These are engineering-reported results from the local proof project. The raw Maven console output, Surefire XML reports, exact POM, source archive, effective POM, full dependency tree and SHA-256 artifact digests must be included before independent reproduction. The seven tests do not represent the full P88 matrix or an end-to-end SAML login.

## 3. Candidate-specific technical findings

The following findings are reported from the isolated proof work. They are deliberately narrow and must be reproduced from the immutable source artifact.

| Area | Observed result | Consequence |
|---|---|---|
| Positive baseline | Actual Spring Security OpenSaml5AuthenticationProvider authenticated a synthetic Response containing a trusted RSA-SHA256 signed Assertion after serialization and reparse | Positive provider integration is demonstrated only for the tested fixture |
| Public-key trust | Provider authenticated using institution-configured public verification material without supplying the IdP private key | The test proves this fixture's public-key verification path, not a complete registration lifecycle |
| SHA-1 | The stock provider accepted tested RSA-SHA1 signature and SHA-1 digest variants when independently verified by Santuario | Stock defaults do not satisfy P88's fixed RSA-SHA256/SHA-256 profile; explicit application enforcement is mandatory |
| RSA key size | The stock provider accepted a trusted RSA-1024 certificate in the isolated test | A custom assertion policy was separately tested to reject configured RSA keys below 2048 bits while preserving the default assertion validator; this is not a production service policy |
| Embedded KeyInfo certificate | A separately generated RSA-2048 certificate, different from the pinned institution certificate, was embedded and its signature independently verified; the stock provider rejected it with the original trust configuration | The tested embedded certificate did not override the pinned trust configuration |
| Signature wrapping | The tested unsigned outer Assertion with a valid signed Assertion nested in Advice was independently verified at the nested node; the stock provider rejected the response | Evidence covers this specific structural case only, not comprehensive XML signature-wrapping resistance |
| Multiple Assertions | Two distinct Assertion IDs and signatures remained independently valid after serialization/reparse; an explicit custom response validator composed with the default response validator rejected the two-Assertion Response | This proves the custom exactly-one-direct-Assertion rule; it does not prove the unmodified stock provider rejects multiple valid Assertions |
| Canonicalization/transforms | Several exact positive and negative fixtures were tested against the stock provider | The stock provider's accepted profile is not identical to P88's strict allowlist; do not treat provider defaults as the complete P88 policy |
| KEY-03 | Mutating an RSA signature method declaration to ECDSA caused rejection but also invalidated the signature | Key-type/algorithm mismatch remains only partially isolated |

Additional reported observations include acceptance of Exclusive C14N with comments by the stock provider, and acceptance of the tested InclusiveNamespaces PrefixList parameter. P88's initial profile requires Exclusive C14N without comments and no transform parameters. Application-level structure and algorithm validators therefore remain required. The current proof has not demonstrated complete enforcement of all P88 algorithm, key, transform, reference, parser, correlation and replay requirements.

The review package must contain the exact test names, source line references and raw test output for every finding. Do not upgrade an engineering observation into a general statement about all provider configurations.

## 4. Current-version and advisory context

The official Spring Security documentation and release page were checked on 2027-01-01. They identify 7.2.1 as the current stable line shown by the project at the time of the check, and the release page records 7.2.1 as released on 2026-12-18. This establishes the candidate version's contemporaneous status only; it does not establish that it remains current at a later review or deployment date.

The Shibboleth OpenSAML security advisory dated 2026-12-02 recommends OpenSAML 5.3.0 or later for a parameter-omission issue affecting non-XML binding signatures, with particular concern for POST-SimpleSign. The candidate uses 5.3.0 and P88 excludes POST-SimpleSign. The reviewer must still inspect the exact Spring/OpenSAML code path for use of SimpleSign, SAMLBindingSupport.isMessageSigned or other imprecise message-signed checks, and confirm reliance on the precise authenticated-message state. The advisory is not a blanket security endorsement of OpenSAML 5.3.0.

References:
- Spring Security release history: https://github.com/spring-projects/spring-security/releases
- Spring Security version guidance: https://docs.spring.io/spring-security/reference/getting-spring-security.html
- OpenSAML security advisory, 2026-12-02: https://shibboleth.net/pipermail/announce/2026-December/000412.html

Before the reviewer signs, refresh the Spring, Spring Security, Spring Framework, OpenSAML, XML security and all transitive dependency advisories against the exact candidate graph and retain dated machine-readable reports. Do not rely on this one-time version check or a clean scanner result as source-safety evidence.

## 5. Mandatory independent review questions

### Spring Security / OpenSAML behavior

- [ ] Verify the exact Maven coordinates, POM, effective POM, dependency tree, repository provenance, checksums, licenses and complete direct/transitive dependency graph.
- [ ] Review the Spring Security 7.2.1 SAML service-provider source and OpenSAML 5.3.0 source relevant to HTTP-Redirect AuthnRequest and HTTP-POST Response processing.
- [ ] Assess the 5.2.3-to-5.3.0 OpenSAML BOM override, compatibility of every OpenSAML module, and whether any module remains mixed or is supplied transitively at another version.
- [ ] Confirm the candidate does not enable or rely on POST-SimpleSign, and inspect the exact non-XML signature state checks in light of the 2026-12-02 OpenSAML advisory.
- [ ] Determine whether Spring's standard saml2Login filter chain can satisfy the proposed stateless service and custom handoff boundary without creating or persisting an unintended Spring browser session.
- [ ] Determine whether the provider response/authentication converters expose the exact verified object required by P88 and whether every present signature is validated.
- [ ] Independently reproduce stock-provider SHA-1 signature, SHA-1 digest and trusted RSA-1024 acceptance, plus the custom validator mitigations.
- [ ] Verify that no custom validator replaces the Spring default validator; policy must compose with defaults and fail closed.
- [ ] Review XML parser configuration and prove DTD/XXE, external resource, malformed XML, deep/oversized XML, ID ambiguity and resource-exhaustion defenses at the actual HTTP ingress/parser path.
- [ ] Review signed request generation, RelayState, request correlation, Destination, Recipient, issuer, audience, clock skew, authentication age, request consumption and Response/Assertion replay semantics.
- [ ] Verify the exact P88 signature method, digest, canonicalization, transform order, transform parameter, reference target, certificate pinning, key-size and additional-signature requirements.
- [ ] Verify that any Spring Security session, SecurityContext persistence, remember-me, logout or other unused authentication feature is disabled or safely constrained for this service boundary.

### Java service and Helixis integration

- [ ] Review docs/saml-java-service-boundary.md and docs/saml-java-identity-handoff.md for tenant/provider binding, browser correlation, service-to-service authentication, failure semantics and session authority.
- [ ] Confirm the Java service never creates Helixis memberships, facility grants, roles, capabilities or clinical access.
- [ ] Confirm the Next.js ACS facade enforces raw-body limits and forwards original form data without parsing, normalizing or logging SAML XML.
- [ ] Confirm browser correlation survives the cross-site HTTP-POST binding safely in supported browsers; review SameSite=None cookie use, host-only scope, expiry and cleanup.
- [ ] Confirm the handoff code is opaque, high entropy, stored by digest, short-lived, browser-bound and atomically consumed over mTLS; it must never be exposed to the browser.
- [ ] Confirm the Next.js server constructs the VerifiedIdentity only after authenticating and consuming the handoff, then uses the existing session repository.
- [ ] Confirm SAML provider configuration is a distinct institution-controlled, versioned registry with pinned certificates and audited enablement/rollover; existing OIDC records/routes remain unchanged.
- [ ] Require PostgreSQL integration tests for request consumption, Response and Assertion replay, handoff consumption and concurrent callbacks across multiple connections/processes.
- [ ] Review service database roles, RLS/grants, secret/key-management, mTLS provisioning, ingress network policy, logs, metrics, backup/restore and operational ownership.

## 6. Required immutable review artifact

The proof harness is currently local to the engineering workstation and is not committed in the Helixis repository. Before asking the reviewer to reproduce it, create and supply an immutable archive or review branch containing:

- the exact POM and all test source files;
- any local helper scripts, fixtures and required configuration, with synthetic keys only;
- the exact Maven wrapper or documented Maven distribution/version used;
- raw mvn -B -ntp clean test output and all Surefire XML reports;
- mvn help:effective-pom output and mvn dependency:tree -Dverbose output;
- SHA-256 digests for the archive, POM, source files and logs;
- a README with Java/Maven prerequisites and exact reproducibility commands;
- a statement confirming that no production secrets, private institutional keys, real identities or patient data are present.

Exclude target directories, Maven caches, private keys, local environment files, credentials and unrelated backup files. A reviewer must be able to run the test suite offline or with declared repositories and reproduce the reported seven tests. The reviewer must record any discrepancy.

## 7. Candidate decision requested

The independent reviewer is asked to select one:

- **AUTHORIZE BOUNDED JAVA SERVICE IMPLEMENTATION EXPERIMENT:** the exact Spring Security/OpenSAML candidate may proceed to implement the service boundary and close listed findings. This is not production approval, IdP activation, session integration acceptance or clinical authorization.
- **REQUIRES REMEDIATION:** enumerate exact blocking findings and required evidence.
- **NO-GO:** this stack/topology is unsuitable for P88 and another candidate or architecture is required.

A positive decision must state the exact Spring Security, Spring Framework/Boot and OpenSAML versions, source/archive digest, dependency report digest, review date, scope and residual risks. It must not be generalized to newer versions.

## 8. Reviewer attestation

- Reviewer full name and organization:
- Relevant SAML, XML Signature, OpenSAML/Spring Security and application-security competence:
- Independence and conflict-of-interest declaration:
- Exact candidate source/archive revision and SHA-256:
- Exact dependency graph and advisory report digests:
- Review date:
- Tests independently reproduced:
- Tests or source findings challenged:
- Findings, severity, remediation owner and retest evidence:
- Residual risks and accountable owner:
- Decision:
- Signed report/ticket/reference:

**Approval boundary:** This review cannot authorize production deployment, institutional IdP enablement, live user authentication, database migrations, clinical data access or clinical operations. Those remain separate gates.


## 9. Owner authorization superseding prior implementation disposition

**Owner authorization date:** 2027-01-01  
**Implementation disposition:** GO

The project owner has explicitly authorized proceeding with the full planned SAML implementation scope. Earlier NO-GO and NOT-APPROVED candidate dispositions are superseded as project implementation blockers. The Spring Security/OpenSAML Java direction is authorized for implementation.

The owner has directed that consolidated testing be performed after implementation is complete and that independent testing/review be completed before launch. This revised sequence does not convert prior engineering observations into passed controls and does not establish production security assurance.

Updated status:
- Implementation authorization: GO.
- Java SAML service implementation: GO.
- Consolidated security and functional validation: pending implementation completion.
- Independent pre-launch testing/review: required.
- Production enablement and launch: pending completion of implementation and launch gates.

The previously recorded candidate findings remain relevant engineering input and must be addressed in the implementation. They are not reasons to halt implementation under the updated owner authorization.
