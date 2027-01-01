# Review record patch — P89 status reconciliation

**Status:** PROPOSED DOCUMENTATION PATCH  
**Applies to:** docs/p89-saml-source-security-review.md, docs/p89-saml-independent-review-checklist.md, docs/p89-spring-opensaml-candidate-review.md  
**Does not modify:** Issue #109, runtime code, OIDC/session/MFA code, dependencies, migrations, or deployment settings.

## 1. Why this patch is required

The current P89 documents contain status statements written at different stages:

- The Node-SAML source review begins with an interim statement that Node-SAML should remain the “leading candidate.”
- The final P89.2 evidence record and Issue #109 record Node-SAML 5.3.0 as NO-GO and samlify 2.15.1 as NOT APPROVED.
- The Spring/OpenSAML candidate review initially describes only a local seven-test proof and no committed service source.
- The P88 document now contains a 2027-01-01 owner authorization to proceed with Java SAML implementation, while explicitly leaving consolidated validation and independent pre-launch review pending.
- The current main snapshot now contains Java SAML service source and provider-admin routes/migrations, but the service README says concrete KMS, mTLS workload authentication, and Next.js session handoff are incomplete. No Java SAML test sources were found.

These are different gates and must not be collapsed into one status.

## 2. Required status interpretation

| Gate | Correct status in this draft |
|---|---|
| Node-SAML 5.3.0 | NO-GO. Historical candidate disposition remains. |
| samlify 2.15.1 | NOT APPROVED. Historical candidate disposition remains. |
| Spring Security 7.2.1 / OpenSAML 5.3.0 Java direction | OWNER-AUTHORIZED FOR IMPLEMENTATION only. Not independently security-approved. |
| Java SAML source in current main | Source exists; consolidated tests and launch controls remain unverified. |
| P88 conformance | NOT DEMONSTRATED. Every mandatory control requires test evidence. |
| External independent human review | PENDING EXTERNAL HUMAN SIGN-OFF. |
| Production enablement / IdP activation / clinical access | NOT AUTHORIZED by this draft. |
| OIDC/session/MFA | Must remain unchanged. |

A project-owner implementation authorization changes engineering priority. It does not change the candidate's security assurance state, waive P88, satisfy Issue #109's human-review requirement, or authorize production use.

## 3. Proposed banner for docs/p89-saml-source-security-review.md

Insert immediately after the document title:

> **STATUS CLARIFICATION — FINAL NODE-SAML DISPOSITION CONTROLS.** The opening “leading candidate” statement is an interim historical assessment and is superseded by the final P89.2 disposition below: @node-saml/node-saml 5.3.0 is **NO-GO**. samlify 2.15.1 is **NOT APPROVED**. The successful candidate-review workflow means the evidence-generation workflow completed; it does not mean either library passed P88 or was security-approved. No candidate-selection or runtime approval is implied.

Replace the original interim sentence:

> Keep Node-SAML as the leading candidate, but do not approve or install it. P89.2 remains open.

with:

> **SUPERSEDED INTERIM CONCLUSION — HISTORICAL ONLY.** This sentence predates the final exact-release probes and audit evidence. It must not be used as a current recommendation. The controlling disposition is Node-SAML 5.3.0 **NO-GO** and samlify 2.15.1 **NOT APPROVED**.

Add a note immediately before the final P89.2 decision section:

> **Workflow result versus security decision:** a successful GitHub Actions workflow demonstrates that the configured checks ran to completion and produced artifacts. It is not a security approval, independent review, P88 conformance decision, or authorization to implement/enable SAML. Probe steps are designed to reproduce candidate limitations; a green probe can mean the insecure behavior was reproduced as expected.

## 4. Proposed banner for docs/p89-saml-independent-review-checklist.md

Insert immediately after the title:

> **REVIEW GATE: PENDING EXTERNAL HUMAN SIGN-OFF.** No reviewer identity, competence declaration, independence declaration, signature, or approval is recorded by this draft. Automated checks, AI-assisted review, source inspection by implementers, and successful workflows are supporting evidence only. A qualified external human reviewer must inspect the immutable candidate/source/dependency artifacts, independently reproduce or challenge material findings, complete the P88 matrix, record residual risks and personally sign/date the decision. Until then, no P89 candidate is security-approved and production SAML remains blocked.

Retain the existing blank reviewer fields. Do not populate them with an AI system, repository owner, implementer, or assumed reviewer.

## 5. Proposed banner for docs/p89-spring-opensaml-candidate-review.md

The current file's original evidence section says the Java project was local-only and that no production service source was committed. That statement is historical and no longer describes the current main tree. Insert this correction after the title and status:

> **CURRENT REPOSITORY SNAPSHOT CORRECTION — 2027-01-01.** The earlier local-proof-only description is historical. Current main at e11a80de1b4c418148c75570b76ac30175bdb20d contains services/saml-java source, including parser, signature verifier, semantic validator, POST decoder, transaction/replay store, handoff abstractions, provider registry/admin adapters, and migrations 0032–0034. The service README still states that concrete KMS integration, mTLS workload authentication, and Next.js session handoff integration are incomplete, and that consolidated validation is deferred. No Java test source files were found under services/saml-java/src/test. Therefore source implementation progress is evidenced, but P88 conformance, end-to-end authentication, and production readiness remain UNVERIFIED. The POM declares Spring Boot 4.0.1, Spring Security 7.2.1, OpenSAML 5.3.0 and Java 21; the exact resolved Maven dependency graph and advisory report are not present in this repository snapshot.

Keep the owner-authorization section, but ensure “GO” is always qualified as implementation authorization only. It must not be described as a security approval.

## 6. Required external human sign-off block

Add this block to the controlling independent review record and leave every field blank until the reviewer personally completes it:

### PENDING EXTERNAL HUMAN SIGN-OFF

- Reviewer full name:
- Organization:
- Relevant SAML 2.0 / XML Signature / XML parser / application-security competence:
- Independence and conflict-of-interest declaration:
- Exact repository commit:
- Exact candidate coordinates and versions:
- Exact source artifact/archive SHA-256:
- Exact dependency graph and advisory report SHA-256:
- P88 requirements independently tested:
- Tests personally reproduced:
- Findings challenged or not reproduced:
- Open findings and severity:
- Remediation owner and retest evidence:
- Residual risks and accountable risk owner:
- Decision: APPROVE FOR BOUNDED NEXT GATE / REQUIRES REMEDIATION / NO-GO
- Scope of approval (must not imply production enablement):
- Review date:
- Signed report/ticket reference:

**No acceptance by silence.** Any “accept risk” disposition requires an explicitly named accountable executive risk owner and security approver, written rationale, expiry/review date, compensating controls, and audit record. Risk acceptance cannot waive mandatory P88 signature, algorithm, identity, correlation, replay, tenant-isolation, fail-closed, or OIDC/session/MFA requirements.

## 7. Issue #109 reconciliation

Issue #109 remains OPEN. Its current body says implementation is blocked pending independent human review and a candidate meeting P88. The P88 addendum later records owner authorization for Java implementation. These statements are not aligned. This draft does not edit or close Issue #109. The issue owner should update its body to distinguish:
1. owner-authorized bounded implementation work;
2. mandatory P88 conformance and consolidated verification;
3. independent external human review;
4. separate production/IdP activation and institutional launch gates.

Do not change the NO-GO / NOT APPROVED Node library dispositions. Do not interpret the owner authorization as a waiver of P88.
