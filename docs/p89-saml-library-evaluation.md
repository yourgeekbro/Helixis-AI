# P89.1 — Node.js SAML library security evaluation

**Assessment date:** 2026-12-31  
**Scope:** Public package/repository documentation and published security-advisory review. This is a preliminary dependency assessment, not a penetration test, source-code audit, compatibility proof or library selection.

## Decision summary

Do not add a SAML dependency in P89.1. Keep two candidates for the deeper P89.2 review:

1. **Primary candidate for further evaluation:** `@node-saml/node-saml` 5.3.0.
2. **Alternative candidate:** `samlify` 2.15.1.

The Node-SAML core is the better architectural fit at first glance because it is a framework-agnostic Service Provider library, rather than a combined IdP/SP toolkit. It supports the narrow Redirect AuthnRequest / POST response flow in P88 and exposes explicit request-correlation and replay-cache controls. However, 5.3.0 was published very recently and the project disclosed multiple security issues in the preceding days. That history, the recent patch window and the need for a durable atomic cache mean it is **not approved for implementation yet**.

Samlify is actively developed and has broad SAML functionality, but its wider IdP/SP surface is unnecessary for Helixis' first SP-only profile. Its documented defaults require explicit hardening, and it has a history of signature-wrapping and XML-injection vulnerabilities. It remains an alternative, not a selected dependency.

No candidate has passed the full P89.2 source/configuration, dependency-tree, runtime compatibility and adversarial proof review. P89.3 interface design and P89.4 final selection remain separate gates.

## Repository compatibility baseline

The current application is a TypeScript/Next.js server application. Its package manifest includes `openid-client` 6.9.1 and PostgreSQL access through `pg`; it does not currently include Passport or a SAML/XML package. The SAML adapter should therefore integrate with the existing server route/session boundary directly, without introducing Passport solely as a wrapper.

The current package manifest does not establish the full production Node.js runtime policy by itself. P89.2 must compare the candidate's declared `engines` with the Node version used by CI and the intended deployment runtime before pinning anything.

## Candidate comparison

| Criterion | `@node-saml/node-saml` | `samlify` |
|---|---|---|
| Snapshot version | 5.3.0 | 2.15.1 |
| Package license | MIT | MIT |
| Role | SAML Service Provider core | SAML IdP and SP |
| Framework coupling | Framework/transport agnostic | Framework agnostic API |
| P88 Redirect/POST profile | Supports Redirect AuthnRequest and POST response | Supports SP-initiated SSO and POST response parsing |
| TypeScript | Types included | TypeScript project / types published |
| Security history reviewed | Critical signature-verification flaw; recent replay, issuer, XPath and denial-of-service advisories | Critical signature-wrapping flaw; high XML-injection flaw; later request/logout signature-wrapping report |
| Important configuration risks | `validateInResponseTo` defaults to `never`; must set `always`. Distributed use needs a shared, atomic cache provider. | Signature requirements default off in documented SP configuration; schema validation must be deliberately configured and must not be bypassed. |
| Preliminary disposition | Preferred for deeper review; not approved | Keep as fallback; not approved |

Package metadata snapshots: [Node-SAML on npm](https://www.npmjs.com/package/@node-saml/node-saml) and [samlify on npm](https://www.npmjs.com/package/samlify). Versions and advisory status must be refreshed immediately before any dependency is pinned.

## Candidate 1 — `@node-saml/node-saml` 5.3.0

### Fit and strengths

- The library is explicitly the Service Provider half of SAML and does not require Passport or a specific HTTP framework.
- Its documented flow matches P88: generate an HTTP-Redirect AuthnRequest, receive an HTTP-POST response and validate it in the application route.
- The project documents that downstream profile extraction uses the verified XML content, and rejects ambiguous signature/assertion structures rather than resolving ambiguity.
- It exposes explicit `validateInResponseTo`, assertion replay rejection and cache-provider extension points. The documented `always` mode consumes request IDs and rejects unsolicited responses; custom shared caches must provide atomic consumption.
- Package metadata reports MIT licensing and bundled TypeScript types.

### Security history and mandatory configuration

The maintainers disclosed a critical signature-verification flaw in versions through 5.0.1 (GHSA-m837-g268-mmv7). The vulnerable implementation verified one part of a response but extracted assertion data from the original document. The fix was to use only verified/authenticated contents; the advisory identifies 5.1.0 as the first patched release.

The advisory list also records several issues disclosed in December 2026:

- GHSA-595x-9cv7-rg8f: unauthenticated transform processing could cause CPU denial of service; affected through 5.2.0, fixed in 5.3.0.
- GHSA-5v8g-mvp7-q3pr: attacker-controlled Redirect `SigAlg` could trigger ReDoS; affected through 5.2.0, fixed in 5.3.0.
- GHSA-p963-3f26-437m: a replay-cache record could be removed under a specific `InResponseTo` configuration; affected 5.2.0, fixed in 5.3.0.
- GHSA-v222-w73p-c27v: SubjectConfirmation expiry was not enforced in the default `validateInResponseTo: "never"` mode; fixed in 5.2.0. The P88 profile should use `"always"`.
- GHSA-frwq-8m45-7g2w: concurrent response handling could allow duplicate decisions; fixed in 5.2.0, with an atomic `consumeAsync` requirement for custom cache providers.
- GHSA-458c-f92h-38wv: request IDs were not consumed in a missing SubjectConfirmation `InResponseTo` case; fixed in 5.2.0.
- GHSA-x5xx-8856-9ff2: login did not enforce configured `idpIssuer`; fixed in 5.2.0. The adapter must set the exact configured IdP issuer.
- GHSA-hhgv-8pjw-7436: XPath injection via an unfiltered XML ID; fixed in 5.2.0.
- GHSA-mxch-wmh9-v79p: Redirect-binding logout signature/message mismatch; fixed in 5.2.0. Logout is out of scope for the first Helixis profile, but must remain disabled.
- GHSA-5xwr-37hx-p342: POST-binding logout validation gaps; logout is out of scope and must remain disabled.

The current 5.3.0 package metadata was visible on npm at the assessment date. These reviewed advisories identify fixes in 5.2.0 or 5.3.0, but the recency of the 5.3.0 release means this document does not treat that fact as a substitute for a fresh advisory and release review before adoption.

**Configuration constraints if it advances:**

- Set `validateInResponseTo: "always"`; never rely on the library default.
- Set the exact expected `idpIssuer`, IdP signing certificate(s), SP issuer and ACS URL from the institution-controlled provider record.
- Explicitly require signed assertions and signed responses, and explicitly allow only approved modern signature/digest algorithms.
- Enable assertion replay rejection as defense in depth, even with SP-initiated request correlation.
- Use a persistent shared cache implementation with atomic consume semantics across processes/instances. Do not use a per-instance in-memory cache in a horizontally scaled or restarted deployment.
- Implement the cache contract with atomic one-time operations in PostgreSQL or another institution-approved store; prove race behavior in integration tests. Do not assume the library's in-memory implementation satisfies cross-process replay protection.
- Apply request-body size and absolute processing-time limits at the route boundary; library-level validation does not replace ingress limits.
- Pin an exact reviewed version and lockfile; re-review the complete transitive dependency tree and its advisories.

Sources:
- [Node-SAML repository and security behavior](https://github.com/node-saml/node-saml)
- [Critical signature-verification advisory GHSA-m837-g268-mmv7](https://github.com/node-saml/node-saml/security/advisories/GHSA-m837-g268-mmv7)
- [Recent advisory: transform-processing denial of service](https://github.com/node-saml/node-saml/security/advisories/GHSA-595x-9cv7-rg8f)
- [Recent advisory: Redirect SigAlg ReDoS](https://github.com/node-saml/node-saml/security/advisories/GHSA-5v8g-mvp7-q3pr)
- [Recent advisory: replay-cache manipulation](https://github.com/node-saml/node-saml/security/advisories/GHSA-p963-3f26-437m)
- [Node-SAML README: request correlation, replay and configuration](https://github.com/node-saml/node-saml/blob/master/README.md)

## Candidate 2 — `samlify` 2.15.1

### Fit and strengths

- Supports SP-initiated SSO and HTTP-POST response parsing.
- Has configurable SP metadata, signing certificates and allowed signature algorithms.
- Is MIT licensed and has current npm releases.
- Recent repository activity includes security fixes and regression tests.

### Security history and mandatory configuration

- CVE-2025-47949 / GHSA-r683-v43c-6xqv: signature-wrapping flaw before 2.10.0 could permit forged SAML responses.
- CVE-2026-46490 / GHSA-34r5-q4jw-r36m: versions before 2.13.0 failed to escape XML element text in generated attribute values, allowing injected attributes to be included in signed assertions.
- GHSA-63ch-w8pw-4mf2: signature-wrapping bypass involving AuthnRequest and LogoutRequest validation was reported in 2026 and fixed in 2.15.0. The first Helixis profile does not consume inbound AuthnRequest or logout messages, but this is relevant evidence for the library's XML/signature boundary.

The documentation states that SP-side `wantAssertionsSigned` and `wantMessageSigned` default to false. Both must be explicitly enabled for the approved profile. Its documented schema-validator setup also makes the validator a deliberate configuration dependency; suppressing validation is explicitly described as accepting malicious-response risk.

**Configuration constraints if it advances:**

- Set `wantAssertionsSigned: true` and `wantMessageSigned: true`.
- Explicitly allow only modern signature and digest algorithms; do not inherit the full supported-algorithm set.
- Configure a concrete, maintained schema validator and prove that invalid/oversized XML fails closed. Never use a no-op validator.
- Pin institution-approved certificates and validate exact issuer, audience, destination, recipient, ACS and request correlation independently.
- Prove that only the exact verified assertion node is used for identity extraction.
- Review XML parser hardening, ID uniqueness, XPath handling, entity resolution, message size/depth and CPU bounds from source and adversarial tests.
- Keep IdP functionality and all unused bindings/features out of the Helixis adapter.

Sources:
- [samlify documentation](https://samlify.js.org/)
- [CVE-2025-47949 signature-wrapping advisory](https://github.com/advisories/GHSA-r683-v43c-6xqv)
- [CVE-2026-46490 XML-injection advisory](https://github.com/advisories/GHSA-34r5-q4jw-r36m)
- [samlify request/logout signature-wrapping issue and fix](https://github.com/tngan/samlify/issues/634)
- [SP configuration and signature defaults](https://github.com/tngan/samlify/blob/master/docs/sp-configuration.md)
- [Signed response and algorithm configuration](https://github.com/tngan/samlify/blob/master/docs/signed-saml-response.md)

## Explicit exclusions

- The deprecated unscoped `node-saml` package is not a candidate; npm directs consumers to `@node-saml/node-saml`.
- The legacy unscoped `passport-saml` package is not a candidate; the maintained project directs users to the scoped Node-SAML packages. Helixis does not currently use Passport.
- No library is installed, imported, configured or executed by this milestone.
- No SAML endpoint, migration, database table, provider UI, secret, IdP, test fixture containing real identity data or production setting is added.
- No AWS, Firebase, paid service or hosted infrastructure is needed.

## P89.2 exit criteria

Before a final selection or dependency addition:

1. Refresh package versions, release dates and all maintainer/GitHub/npm advisories.
2. Inspect exact release source and full transitive dependency graph, including licenses and runtime engine constraints.
3. Verify XML parser configuration and prohibit DTD, external entity, XInclude, external schema and network resolution.
4. Demonstrate verified-node extraction and reject signature wrapping, duplicate IDs, multiple assertions/signatures and ambiguous references.
5. Demonstrate strict issuer, audience, recipient, destination, ACS, status, SubjectConfirmation and time validation.
6. Demonstrate strict SP-initiated `InResponseTo` validation and atomic, durable replay behavior under concurrent callbacks and multiple application instances.
7. Demonstrate certificate pinning and controlled rollover without trust-on-first-use or metadata-driven silent trust changes.
8. Verify modern algorithm allowlists, request/response size limits, absolute processing deadlines and fail-closed behavior.
9. Run the candidate's tests plus Helixis-owned adversarial fixtures against the exact pinned version.
10. Record any residual risk and obtain explicit review before P89.4 selects a dependency.

**P89.1 result:** comparative research recorded; two candidates retained for deeper review; no dependency selected or added. P89.2–P89.4 remain open.


## P89.2 final technical update — 2026-12-31

The P89.2 exact-source review supersedes the preliminary P89.1 preference above.

### Node-SAML 5.3.0

The separate candidate review workflow completed successfully:

- Exact upstream tag commit: 5157a14e85df395e8a6fc906fab70668f9f31bd0.
- Upstream suite: 806 passing tests.
- Production dependency audit: 0 reported vulnerabilities.
- Full graph audit: 9 vulnerable development dependency packages (2 high, 6 moderate, 1 low); the affected lockfile nodes were marked dev-only.
- Helixis probes accepted a SHA-1-signed Response/Assertion with mismatched Destination and Recipient; parsed a DOCTYPE and malformed XML without throwing; and reproduced two concurrent acceptances when the optional atomic request-consume cache method was absent.

**Revised disposition: NO-GO.** These are direct P88 blockers. Node-SAML 5.3.0 is not approved or installed.

### samlify 2.15.1

A targeted review of the exact 2.15.1 release source found stronger fail-closed parser/schema-validator behavior, audience restriction checks, verified-assertion extraction and explicit replay/request-correlation hooks. It also found material gaps: absent Destination/Recipient values are accepted, the inbound allowlist does not cover canonicalization or Transform algorithms, a receive-side requirement for a signed Assertion was not established by the reviewed flow, POST size/CPU limits remain external, and both request correlation and atomic replay state must be supplied by Helixis. Its schema validator is an additional dependency requiring separate review; the documented validator is old and Java-backed.

The package is above the published fixed versions for CVE-2025-47949 (2.10.0), CVE-2026-46490 (2.13.0), and the maintainer-reported GHSA-63ch-w8pw-4mf2 fix (2.15.0). That does not close the P88 source gaps or substitute for a full transitive audit.

**Revised disposition: NOT APPROVED.** No SAML library is selected.

### Decision and gates

P89.2 technical assessment is complete as a **no-go for both candidates**. The prior primary preference for Node-SAML is withdrawn. No SAML dependency, route, adapter, migration, provider record, secret, IdP connection, or production setting has been added. P89.3/P89.4 and all SAML implementation remain blocked until a different candidate (or a properly remediated release) passes exact-version adversarial tests and independent security review. The independent review must be performed by a reviewer not responsible for this implementation; it is not self-certified here.

See docs/p89-saml-source-security-review.md and docs/p89-saml-independent-review-checklist.md for full evidence and review criteria.
