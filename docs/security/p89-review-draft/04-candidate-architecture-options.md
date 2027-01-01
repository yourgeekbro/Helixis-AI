# Candidate and architecture options memo

**Status:** Decision support only — no candidate approval  
**Snapshot:** main e11a80de1b4c418148c75570b76ac30175bdb20d

## Executive recommendation

Do not install or enable Node-SAML 5.3.0 or samlify 2.15.1. Their P89.2 dispositions remain NO-GO and NOT APPROVED.

The repository already contains a Java SAML service implementation slice using Spring Boot 4.0.1, Spring Security 7.2.1, OpenSAML 5.3.0 and Java 21. P88 records owner authorization to proceed with Java implementation, but this is not independent security approval. The service README states that KMS integration, mTLS workload authentication, and Next.js session handoff are incomplete; no Java test source files were found. The next rational step is to complete an exact-version, P88-driven test/evidence package for this existing Java direction and obtain external human review before launch. Do not assume implementation source is secure because it compiles or exists.

## Option A — Re-test a newer or alternative SAML implementation against P88

### Scope

Evaluate the exact Spring Security/OpenSAML Java candidate already in the repository, or a separately selected maintained candidate, against every mandatory P88 requirement. Do not select by popularity or upstream test count. Review immutable source, exact Maven/Node dependency graph, XML parser configuration, signature coverage, algorithm enforcement, request correlation, replay, and resource bounds.

Current Java coordinates declared by services/saml-java/pom.xml:
- Spring Boot 4.0.1
- Spring Security 7.2.1
- OpenSAML 5.3.0
- Java 21

The Spring Security/OpenSAML BOM relationship and all resolved OpenSAML module versions must be checked using the effective POM and dependency tree. The previous candidate report notes that Spring Security's provider POM used OpenSAML 5.2.3 while the proof intentionally overrode the OpenSAML family to 5.3.0. The current POM pins 5.3.0, but the resolved graph is not present in the repository snapshot.

### Advantages

- Keeps SAML protocol processing within a Helixis-controlled service boundary.
- Allows exact P88 profile enforcement, tenant/provider binding, durable replay state and source-linked audit.
- Avoids sending SAML assertions to a third-party broker if deployment and operations are controlled properly.
- Reuses the current Java parser/verifier, registry and protocol-state implementation work.

### Costs and risks

- Helixis owns XML Signature/parser security, dependency updates, certificate lifecycle, replay storage, service isolation, KMS, mTLS, monitoring and incident response.
- The current Java source has no committed SAML test suite in the inspected tree.
- KMS, mTLS workload authentication and Next.js handoff integration are incomplete per the service README.
- Spring/OpenSAML stock behavior must not be assumed to satisfy P88. The earlier candidate report records SHA-1 and RSA-1024 acceptance by stock-provider fixtures and the need for custom policy composition; every mitigation must be re-tested against current source.
- Full Maven dependency graph, SCA/advisory and license reports are NOT IN REPO.

### Mandatory harness

- Synthetic RSA-2048+ certificates and fixture IdP/SP metadata.
- Both permitted signature coverage modes: directly signed Assertion and signed Response.
- Exact cryptographic allowlist and negative algorithm/transform fixtures.
- Parser XXE/DOCTYPE/malformed/resource-limit corpus.
- PostgreSQL integration harness with multiple independent connections/processes.
- Cross-tenant RLS and provider substitution harness using non-owner, NOBYPASSRLS roles.
- Browser/Next.js-to-private-service handoff tests with mTLS and KMS fakes, then production-grade adapters before launch.
- OIDC/session/MFA regression suite proving no behavior change.

### Gate

The candidate may continue only within the owner-authorized implementation scope. Security approval requires exact-version independent human review and demonstrated P88 test evidence. No production/IdP enablement follows automatically.

## Option B — External federation broker / IdP gateway that issues OIDC to Helixis

### Topology

Institution IdP (SAML) → independently operated federation broker / identity gateway (SAML SP) → signed OIDC ID token and authorization-code flow → Helixis existing OIDC provider boundary.

This does not mean “trust any broker token.” The broker must enforce the relevant P88 SAML semantics before issuing tokens. Helixis must validate the broker's OIDC issuer, audience, signature, nonce, state, authorized party, authentication time and approved assurance claims under the existing OIDC trust model. The broker's OIDC subject must be stable and tenant/provider-bound. The identity mapping must remain exact (issuer, subject), with no email auto-linking and no group-to-role grants.

### Advantages

- Moves XML parsing, signature verification and much of the SAML interoperability burden to a specialist identity platform.
- Can reduce the amount of custom SAML protocol code Helixis must own.
- Helixis may retain its existing OIDC session boundary if the broker is represented as an additional, explicitly approved OIDC identity provider and no existing OIDC semantics are weakened.
- May provide managed metadata/certificate lifecycle and operational monitoring.

### Costs and risks

- Does not eliminate SAML risk; it relocates the SAML trust boundary to the broker. Helixis must obtain evidence of the broker's parser, signature, algorithm, correlation, replay and certificate controls.
- Adds a critical external dependency, vendor/subprocessor, outage mode, cost, data-residency and contractual/privacy review.
- The broker may normalize NameID, issuer, attributes or assurance claims in ways that break P88 identity semantics.
- Token subject stability, tenant isolation, key rotation, incident notification and audit export must be contractually and technically verified.
- A broker outage or misconfiguration can affect every institution using that federation path.
- A broker that maps groups to roles or auto-links by email is unacceptable.

### Mandatory harness

- Conformance suite run against the broker's SAML SP behavior using P88 synthetic fixtures, including SHA-1 rejection, signature coverage, Destination/Recipient, DTD/XXE, request correlation, replay races and resource limits.
- OIDC token validation tests for issuer/audience/azp/nonce/state/signature/exp/iat/auth_time and key rollover.
- Cross-tenant provider routing and issuer-subject isolation tests.
- Account-linking tests proving no email/UPN/display-name auto-link.
- Authorization tests proving token claims cannot create membership, facility scope, role or clinical access.
- Vendor security review, SOC/ISO evidence as applicable, DPA/subprocessor/data-residency review, incident-response and availability review.
- OIDC regression tests. Any broker integration must be a separately approved provider configuration, not a rewrite or relaxation of the existing OIDC/session/MFA flow.

### Gate

Treat the broker as a new identity trust provider. It requires architecture/security approval and a P88-equivalence mapping before use. No broker is selected by this memo.

## Option C — Defer SAML

### Scope

Keep the current supported OIDC sign-in path. Do not expose SAML login, activate provider registrations, provision SAML secrets, or connect institutional IdPs. Preserve existing SAML source and migrations as disabled/unlaunched work unless the owner separately authorizes a rollback or removal.

### Advantages

- Avoids introducing an unverified authentication path into a healthcare platform.
- Keeps current identity/session/MFA behavior stable.
- Avoids new XML parser, signing, replay, certificate and external trust operational risk.
- Gives the team time to complete independent review and clinical/security priorities without creating a false “SAML supported” claim.

### Costs and risks

- Delays enterprise customers that require SAML SSO.
- Leaves the existing Java implementation investment unused until the gates are satisfied.
- Provider-admin code and schema already exist in main; deferral must be enforced operationally through disabled defaults, no credentials, no public ACS route and no deployment enablement. A code-level feature flag alone is not sufficient evidence if the service is exposed or privileged DB roles are provisioned.

### Harness / checks

- Assert all SAML flags remain false/empty and service binds only to loopback/private interface.
- Assert no SAML ACS or callback route is reachable from the public app.
- Assert no IdP metadata, certificate, private key, KMS key or production SAML secret is provisioned.
- Assert SAML provider tables remain empty/disabled in the target environment.
- Keep existing OIDC login, callback, logout, session, membership and MFA regression tests green.
- Monitor for accidental SAML dependency additions or route exposure in CI.

### Gate

This is the safest fallback if the Java candidate cannot demonstrate P88 conformance or independent review is unavailable. Deferral is not a waiver; it preserves the requirement.

## Comparison

| Criterion | A: Re-test implementation | B: External broker | C: Defer |
|---|---|---|---|
| SAML protocol ownership | Helixis | Broker, with Helixis relying-party verification | None active |
| P88 assurance | Directly test every requirement | Require broker evidence plus Helixis OIDC mapping tests | No SAML path to approve |
| Operational burden | Highest internal burden | Vendor and integration burden | Lowest |
| OIDC/session changes | Must remain unchanged | Existing OIDC flow reused only through separately approved provider config | None |
| Main risk | Incorrect custom protocol/security implementation | Vendor trust, token mapping and availability | SSO feature delay |
| Current evidence | Java source exists; tests and integrations incomplete | No broker selected or assessed | OIDC routes exist; SAML disabled by default per README |
| Recommendation | Continue bounded work; no approval yet | Evaluate if internal service cost/risk becomes unacceptable | Fallback / safe default |

## Exact regression tests required regardless of option

1. Existing OIDC authorization-code start/callback state and nonce validation remain unchanged.
2. Existing OIDC issuer/audience/signature/key-rotation validation remains unchanged.
3. Existing OIDC session creation, cookie flags, expiry and logout remain unchanged.
4. Existing recent-MFA and two-person approval requirements for provider administration remain enforced.
5. A federated identity with matching email but different issuer/subject does not auto-link.
6. A valid external identity without an active Helixis membership cannot access any tenant, facility, patient, clinical, billing or administrative resource.
7. IdP groups/roles/claims cannot create Helixis permissions or product grants.
8. Tenant/provider/ACS substitution and callback replay fail closed.
9. Provider disablement, certificate revocation and version change invalidate outstanding authentication transactions according to the documented policy.
10. No SAML failure falls back to a weaker OIDC/session or local authentication path.

## Decision

No library or broker is approved by this memo. Continue only the already owner-authorized Java implementation work behind disabled defaults, with no production enablement. If the implementation cannot pass the complete P88 matrix and external human review, defer SAML or evaluate a broker under a separate review.
