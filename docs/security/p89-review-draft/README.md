# P89 independent security review draft

**Repository:** yourgeekbro/Helixis-AI  
**Base snapshot:** main at e11a80de1b4c418148c75570b76ac30175bdb20d (2027-01-01)  
**Branch:** docs/p89-independent-review-draft-20270101  
**Status:** DRAFT — NOT AN INDEPENDENT SECURITY APPROVAL

This draft is documentation-only. It does not add or enable a SAML dependency, SAML authentication route, deployment setting, secret, migration, provider, or IdP connection. It does not modify OIDC, session, MFA, membership, or authorization runtime code. Issue #109 remains open.

## Contents

1. 01-review-record-patch.md — proposed supersession banners and explicit external human sign-off block for existing P89 records.
2. 02-artifact-dependency-triage.md — exact artifact digest verification and package-level advisory triage.
3. 03-p88-traceability-matrix.md — P88 requirement mapping to repository evidence, gaps, owners, and disposition.
4. 04-candidate-architecture-options.md — library re-test, external federation broker, and deferral options.
5. 05-verification-test-plan.md — concrete adversarial cases and proposed test file layout.

## Evidence boundary

The review used the GitHub main snapshot identified above, the P88 and P89 documents, repository tree, package manifests/lockfile, Java service source files, migrations, and the P89.2 artifact ID 18311992109. The artifact was downloaded and its ZIP SHA-256 independently calculated in the working environment.

Source-code presence is not proof that a control works. No Java SAML test source files were found under services/saml-java/src/test, no SAML authentication ACS/callback route was found under app/api/auth, and the service README says KMS, mTLS workload authentication, and Next.js session-handoff integration are incomplete. Those items remain UNVERIFIED.

## Current implementation state observed

- Root package.json and package-lock.json contain neither @node-saml/node-saml nor samlify. No root yarn.lock was found.
- The repository contains a Java SAML service source tree with Spring Boot 4.0.1, Spring Security 7.2.1, OpenSAML 5.3.0 and Java 21 declared in services/saml-java/pom.xml.
- The repository contains SAML provider administration API/UI code and migrations 0032–0034.
- The Java source includes XML parser, signature verifier, semantic validator, POST decoder, transaction/replay store, and encrypted handoff abstractions.
- The service README explicitly states that concrete KMS integration, mTLS workload authentication, and Next.js session handoff integration are not implemented; validation is deferred.
- Existing app/api/auth routes are OIDC start/callback and logout routes; no SAML ACS or callback route is present in the main tree.
- No Java test source files are present in services/saml-java/src/test.

Do not interpret the Java source tree or owner implementation authorization as P88 security approval or production readiness.
