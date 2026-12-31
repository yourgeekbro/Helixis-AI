# P89.2 — Node-SAML exact-release source and dependency review

**Assessment date:** 2026-12-31  
**Candidate inspected:** `@node-saml/node-saml@5.3.0`, immutable source tag `v5.3.0`  
**Scope:** Static review of the published package manifest/lockfile and selected implementation paths in Node-SAML, xml-crypto and xmldom. This is not a penetration test, runtime test, complete audit of every dependency source file, or approval to integrate the package.

## Interim decision

**Keep Node-SAML as the leading candidate, but do not approve or install it. P89.2 remains open.**

The exact release is MIT-licensed and declares Node.js `>=18`. Its signature-verification path has meaningful protections: it requires a single same-document signature reference, checks that the referenced element is the signature's parent, rejects duplicate referenced `ID` values and multiple signatures, limits transform count, and returns the XML bytes actually covered by the verified signature. The response-validation path can require both a signed Response and a signed Assertion.

However, source inspection found several controls that Helixis must not assume the library enforces:

1. The default `validateInResponseTo` is `never`; assertion replay rejection is disabled by default.
2. A custom cache's atomic `consumeAsync` method is optional. Without it, request consumption falls back to separate read and delete operations, which are race-prone.
3. The signed Response Destination and bearer SubjectConfirmation Recipient checks currently emit deprecation warnings for missing/mismatched values; they are not fail-closed rejections in this release.
4. No inbound signature/digest algorithm allowlist option was found in the reviewed Node-SAML constructor options. Outbound signing options do not prove that inbound signatures are restricted to Helixis-approved algorithms.
5. The POST response method base64-decodes and parses the supplied response without an internal POST payload-size limit or absolute processing deadline. The Redirect binding has a separate `maxRedirectMessageBytes` option; that is not a POST-body limit.
6. The XML parser helper does not explicitly reject a document type declaration. Helixis must reject DTD-bearing input before parsing and test DTD/entity/XInclude behavior at the adapter boundary.

These gaps may be addressable by a narrow Helixis validation adapter and strict route/cache controls, but that must be proven with adversarial tests before selection.

## Exact release and dependency inventory

The source was inspected from the upstream `v5.3.0` tag, and the published package lockfile was traversed using npm lockfile package paths (including nested dependency copies).

- Package version: `5.3.0`
- Upstream release publication: 2026-12-28
- Package license: MIT
- Declared runtime: Node.js `>=18`
- Runtime dependency graph: **17 resolved package entries** (including nested duplicate versions)
- No package was installed in Helixis, imported, executed, or added to its lockfile.

Resolved production package entries:

| Package path | Version | License |
|---|---:|---|
| `@types/qs` | 6.15.1 | MIT |
| `@types/xml-encryption` | 1.2.4 | MIT |
| `@types/node` | 18.19.130 | MIT |
| `undici-types` | 5.26.5 | MIT |
| `@types/xml2js` | 0.4.14 | MIT |
| `@xmldom/is-dom-node` | 1.0.1 | MIT |
| `@xmldom/xmldom` | 0.8.15 | MIT |
| `xml-crypto` | 6.4.0 | MIT |
| `xml-crypto/node_modules/xpath` | 0.0.33 | MIT |
| `xml-encryption` | 3.1.0 | MIT |
| `escape-html` | 1.0.3 | MIT |
| `xml-encryption/node_modules/xpath` | 0.0.32 | MIT |
| `xml2js` | 0.6.2 | MIT |
| `sax` | 1.6.1 | BlueOak-1.0.0 |
| `xml2js/node_modules/xmlbuilder` | 11.0.1 | MIT |
| `xmlbuilder` | 15.1.1 | MIT |
| `xpath` | 0.0.35 | MIT |

The two nested XPath versions and the nested xmlbuilder version are intentional lockfile resolutions, not interchangeable with the top-level copies. Any future update must regenerate and review the complete lockfile rather than infer the tree from package.json ranges.

The package includes `xml-encryption` and supports encrypted assertions when a decryption key is configured. P88 excludes encrypted assertions. Helixis must not configure `decryptionPvk`; encrypted assertions must be rejected, not silently brought into scope.

## Source review findings

### 1. XML parser and document-type handling

Reviewed source:

- `src/xml.ts`: `parseDomFromString`, `parseXml2JsFromString`
- `@xmldom/xmldom@0.8.15`: DOM parser implementation

Positive findings:

- Node-SAML creates the DOM parser with explicit `error` and `fatalError` callbacks that reject parsing. This is relevant because xmldom 0.8.15 reports some malformed constructs as recoverable parser errors.
- The reviewed path does not configure an external entity resolver, schema loader, or XInclude processor.
- The exact xmldom 0.8.15 version includes fixes for the published 0.8.x parser issues affecting earlier releases, including malformed end-tag acceptance, XML-injection, quadratic-time parsing and namespace/attribute resource-exhaustion cases. The upstream 0.8.15 release notes list the fixes; this is evidence of patched known issues, not proof that DTD/entity or all resource-exhaustion risks are eliminated.

Residual requirements:

- Node-SAML's parser helper does not pass an explicit option that forbids DTDs, nor does it reject `DocumentType` after parsing. xmldom's parser source handles a DTD event and creates a document type node. xml-crypto 6.4.0 documents that it does not process a document type declaration and warns that signing/verifying documents containing one is deprecated, but this is not a substitute for rejecting it at the ingress boundary.
- No schema validation is performed by the reviewed Node-SAML path; parsing XML into a DOM or xml2js object is not SAML schema validation.
- The absence of a configured external resolver is encouraging but does not complete the P88 proof for external general/parameter entities, internal entity expansion, or XInclude.

**Required Helixis controls:** reject any `DOCTYPE` before handing input to Node-SAML; never enable decryption; use no network-backed schema/entity resolver; cap the raw POST body and decoded XML size; test external and internal entity, parameter entity, XInclude, deep nesting, high attribute count, malformed XML, and document-type fixtures. All must fail closed without outbound network access.

### 2. XML signature verification and verified-node extraction

Reviewed source:

- Node-SAML `src/xml.ts`: `getVerifiedXml`
- Node-SAML `src/saml.ts`: `validatePostResponseAsync`
- xml-crypto `v6.4.0`: `SignedXml` verification path

Positive findings:

- A target element with multiple XMLDSig Signature children is rejected.
- A signature must contain exactly one reference.
- The reference must be a same-document fragment reference; external or bare resource references are rejected.
- The referenced `ID` must resolve to exactly one element and that element must be the signature's parent.
- Quote characters in the reference ID are rejected before XPath construction.
- Transform counting deliberately counts Transform elements by local name, regardless of namespace, because xml-crypto executes transforms without checking their namespace; more than two are rejected.
- After cryptographic verification, Node-SAML returns `getSignedReferences()[0]`. The response path builds the assertion profile from verified XML rather than re-reading an untrusted assertion from the original document.
- The response path rejects multiple assertions and separately verifies the assertion when `wantAssertionsSigned` is enabled.
- The current 5.3.0 package documentation explicitly warns that `getSamlResponseXml()` returns the original, unverified Response document. Helixis must not use that method or inspect unsigned Response-level fields as authenticated when only the Assertion is signed; consume only fields proven to be covered by the verified signature and independently enforce the P88 response profile.
- The exact xml-crypto 6.4.0 dependency is above the fixed version 6.0.1 for the critical multiple-reference signature-verification bypass disclosed in 2025.

Residual requirements:

- Helixis must use only the public `SAML` response-validation API and the verified assertion returned by its profile. Do not import internal `lib/xml` helpers, call deprecated `validateSignature()`, subclass validation methods, or extract identity fields from the original `SAMLResponse`.
- Keep both Response and Assertion signatures required explicitly, even where a library default currently happens to be secure.
- Add Helixis tests for duplicate IDs across supported ID spellings, nested/ambiguous signatures, duplicate assertions, multiple references, wrong reference target, wrapping attempts, and signature verification against the wrong pinned certificate.

### 3. Issuer, audience, destination, recipient and time conditions

Source inspection confirms that the library has checks for issuer, audience, time conditions and request correlation. But defaults and warning-only checks matter:

- `validateInResponseTo` defaults to `never`; configure `always`.
- `idpIssuer` is optional and can explicitly be disabled; Helixis must supply the exact institution-configured IdP entity ID.
- `audience` has a fallback to the SP issuer; Helixis must set the exact expected SP entity ID explicitly.
- `wantAuthnResponseSigned` currently defaults to true, while `wantAssertionsSigned` uses a library constant. Set both to true explicitly.
- `maxAssertionAgeMs` defaults to zero (no additional maximum age cap). Set a finite maximum consistent with the institution's approved profile.
- `acceptedClockSkewMs` defaults to zero. Set an explicit small, institution-approved value.
- In this release, the Destination and bearer Recipient helpers issue deprecation warnings for missing or mismatched values. They do not themselves reject those values. This does not meet P88's strict Destination/Recipient requirement without an independent Helixis check over the verified Response/Assertion.
- The exact count and values of Assertion Issuer and SubjectConfirmation entries must be checked against the P88 profile by Helixis. A library warning is not an authorization decision.

**Required Helixis controls:** after library verification, independently enforce exact issuer, audience, response Destination, ACS/Recipient, bearer SubjectConfirmation, status, subject, NotBefore/NotOnOrAfter, authentication instant and maximum age against the verified XML. Missing or ambiguous required fields must reject the callback.

### 4. Request correlation and replay protection

The source exposes two atomic cache hooks:

- `consumeAsync(key)` atomically removes and returns a request ID.
- `saveIfAbsentAsync(key, value, expiresAtMs)` atomically stores an assertion replay marker only if absent.

Important behavior:

- The custom cache interface makes both methods optional.
- If `consumeAsync` is absent, request consumption falls back to `getAsync` followed by `removeAsync`; two concurrent callbacks can race.
- `rejectReplayedAssertions` defaults to false. Enabling it requires `saveIfAbsentAsync`.
- The built-in cache is in-memory and process-local. It is not sufficient for multi-instance deployment, restart survival or durable institutional replay controls.

**Required Helixis controls:** implement a tenant/provider-scoped persistent cache with atomic consume and atomic insert-if-absent operations; reject construction if either capability is unavailable; set `validateInResponseTo: "always"` and `rejectReplayedAssertions: true`; prove concurrent duplicate callbacks allow at most one success across multiple service instances. Request IDs must be bound to the tenant, provider, SP entity ID, ACS, browser correlation and expiry in Helixis' transaction layer.

### 5. Algorithms and processing limits

- The package exposes outbound `signatureAlgorithm` and `digestAlgorithm` options. The reviewed constructor options do not expose an equivalent inbound signature/digest allowlist.
- The current 5.3.0 package documentation says some non-profile inbound signature algorithm identifiers (including RSA-SHA224 and a bare `RSA-SHA256` identifier) can still verify in 5.x with deprecation warnings; the next major release is intended to reject them. Therefore, a deprecation warning is not enforcement and the current parser/verifier must be wrapped by a strict allowlist over the verified signature structure.
- The same documentation lists SHA-1 as the default for outbound `signatureAlgorithm` and `digestAlgorithm`. If Helixis ever signs AuthnRequests or metadata, both values must be explicitly configured to approved modern algorithms (for example SHA-256); never rely on defaults or accept an unrecognized spelling that can fall back to SHA-1.
- xml-crypto supports multiple XML signature algorithms; relying on its supported set is not equivalent to the narrow P88 modern-algorithm policy.
- The Redirect binding has `maxRedirectMessageBytes`, but `validatePostResponseAsync` decodes the supplied Base64 response and parses it without a corresponding internal POST response-size limit.
- Parsing and XML signature verification are synchronous CPU work in the Node.js process. The library does not provide an absolute wall-clock processing deadline for POST validation.

**Required Helixis controls:** enforce a strict HTTP body limit before form parsing, a decoded XML byte limit before library invocation, and a bounded request lifecycle. Independently reject SHA-1 and every signature/digest/canonicalization/transform algorithm not explicitly approved by the institution. Test oversized, compressed/expanded, deeply nested, transform-heavy and slow/aborted requests. A JavaScript request timeout alone cannot interrupt synchronous CPU work; size and structural limits are mandatory.

### 6. Certificate trust and rollover

- The library verifies against the configured `idpCert` values; it does not need to trust a certificate embedded in the SAML message.
- It supports a certificate array or callback. Helixis should use only a server-controlled, versioned certificate set from the institution-controlled provider record; do not fetch or trust replacement certificates from assertion contents or browser input.
- Rollover must remain an independently approved provider configuration change with audit history. No trust-on-first-use or automatic metadata trust changes.

## Advisory and release review

- Node-SAML 5.3.0's release notes include changes for transform counting, replay-key separation, safer Redirect signature-algorithm lookup and other hardening. The npm package page documents the corresponding current behavior.
- The Node-SAML critical signature-verification issue affecting versions through 5.0.1 was fixed in 5.1.0.
- The 2025 xml-crypto multiple-reference signature bypass affected versions below 6.0.1; Node-SAML 5.3.0's lockfile resolves xml-crypto 6.4.0.
- xmldom 0.8.15 is the patched 0.8.x release for the published 2026 parser issues affecting versions through 0.8.14.
- The 2026 Node-SAML advisories affecting versions through 5.2.0 were reviewed in P89.1; 5.3.0 is the first version identified as fixing the transform-counting and Redirect SigAlg issues. This still requires rechecking immediately before any future package pin.

- The 2026-12-29 advisory set includes three additional fixes first present in 5.3.0: non-XMLDSig-namespace Transform elements could bypass transform counting and cause unauthenticated CPU denial of service (GHSA-595x-9cv7-rg8f); attacker-controlled Redirect `SigAlg` could trigger catastrophic regular-expression backtracking (GHSA-5v8g-mvp7-q3pr); and a replay-cache collision involving `InResponseTo` could undo assertion replay rejection (GHSA-p963-3f26-437m). The reviewed 5.3.0 candidate is above the reported affected range, but the exact tagged source and lockfile must still be rechecked before any future pin. The first two issues also reinforce independent message-size, algorithm, and CPU-boundary controls.

This is a version-specific advisory screen, not a guarantee that no unknown or newly disclosed issue exists. Re-run the advisory review and inspect the exact lockfile again before P89.4 selection.

## Helixis repository baseline issue discovered

The current Helixis `main` branch's `package.json` declares `openid-client`, `pg` and `@types/pg`, but the current `package-lock.json` root metadata does not list them and contains no corresponding package entries. The manifest and lockfile are therefore inconsistent in the inspected main revision.

This is not changed by P89.2 and is not attributed to Node-SAML. It must be reconciled in a separate baseline dependency-hygiene change before adding any SAML package, so the final dependency tree and CI installation behavior are reproducible.

## P89.2 exit status

| Review gate | Status |
|---|---|
| Exact Node-SAML release and package lock inspected | Complete |
| Production dependency tree and declared licenses enumerated | Complete |
| Node-SAML signature verification and verified-node flow inspected | Complete |
| Parser/DTD/external entity behavior proven with adversarial tests | Pending |
| Full transitive dependency source/advisory review | Pending |
| Inbound algorithm restrictions demonstrated | Pending |
| Destination/Recipient strict fail-closed adapter demonstrated | Pending |
| Durable atomic replay cache and concurrent multi-instance tests | Pending |
| POST size/deadline and CPU-abuse controls tested | Pending |
| Exact-version Helixis adversarial fixture suite | Pending |
| Independent security review and residual-risk acceptance | Pending |

**No library selection is made in P89.2.** P89.3 interface work and P89.4 final dependency decision remain blocked on the unresolved P89.2 gates. OIDC remains unchanged. No dependency, application route, migration, provider record, secret, live IdP or production setting was added or changed. No live patient data or institutional infrastructure was used. DBM-007 remains pending.


## P89.2 follow-up — current package documentation and post-merge validation

A follow-up review of the current npm package documentation for the exact 5.3.0 release identified additional operational warnings that must be treated as explicit Helixis requirements:

- **Unverified response accessor:** `getSamlResponseXml()` returns the response XML as received, not necessarily the signed/verified response. It is deprecated. Never use it for identity, authorization, issuer, status, timestamp, or destination decisions. Use only the verified assertion/profile and separately validate any required response-level field against signature coverage.
- **Inbound algorithm compatibility:** the 5.x line may still accept non-profile algorithm identifiers with deprecation warnings; the next major version plans stricter rejection. Helixis must reject unsupported signature, digest, canonicalization and transform algorithms itself. Warnings are not a security control.
- **Outbound signing defaults:** the package documents SHA-1 defaults for outbound signing options. If outbound request or metadata signing is enabled, Helixis must set explicit approved signature and digest algorithms and test invalid/misspelled configuration fails closed at startup.
- **Encrypted assertions:** package documentation describes legacy encrypted assertion/name identifier support and migration behavior. P88 explicitly excludes encrypted assertions; Helixis must not configure `decryptionPvk`, and fixtures must prove encrypted assertion input is rejected.
- **XML parser fixes:** the exact `@xmldom/xmldom@0.8.15` release includes published fixes for malformed end-tag handling, parser denial-of-service and XML injection issues in earlier 0.8.x versions. These fixes do not establish DTD prohibition, schema validation, or safe resource bounds for Helixis' complete SAML ingress path.

### Post-merge repository validation

- PR #102 merged as `b6f631e4a166ba5e5c883a5810517cef746a6b61`.
- Post-merge GitHub Actions CI run #52829243743 completed successfully.
- This validates the documentation change against repository lint/typecheck/unit/build and PostgreSQL/migration CI gates; it does not validate SAML runtime behavior or close any P89.2 security gate.

The package remains a candidate only. The full dependency advisory/source review, parser adversarial tests, strict algorithm/field adapter, durable atomic replay store, ingress limits, exact-version fixture suite and independent security review remain open.

### Additional 2026-12-29 Node-SAML advisory cross-check

The current advisory index identifies three additional issues fixed in 5.3.0, all reported as affecting versions through 5.2.0:

| Advisory | Affected behavior | Candidate implication |
|---|---|---|
| [GHSA-595x-9cv7-rg8f](https://github.com/node-saml/node-saml/security/advisories/GHSA-595x-9cv7-rg8f) | Transform counting could ignore Transform elements outside the XMLDSig namespace while the XML signature engine still processed them, enabling CPU exhaustion. | Keep exact 5.3.0+ pin; retain strict XML size/transform limits and CPU abuse tests. |
| [GHSA-5v8g-mvp7-q3pr](https://github.com/node-saml/node-saml/security/advisories/GHSA-5v8g-mvp7-q3pr) | Attacker-controlled Redirect `SigAlg` could trigger catastrophic regex backtracking. | Keep exact 5.3.0+ pin; independently constrain accepted Redirect algorithm identifiers and input lengths. |
| [GHSA-p963-3f26-437m](https://github.com/node-saml/node-saml/security/advisories/GHSA-p963-3f26-437m) | In 5.2.0, an `InResponseTo`/assertion replay-cache key collision could undo replay rejection. | Require the fixed release and Helixis-specific replay-cache isolation, namespacing and concurrency tests. |

This advisory cross-check is based on the current public advisory index and package documentation, not an independent exploit reproduction. It does not replace inspection of the exact tagged source or adversarial tests. Node-SAML 5.3.0 remains only a candidate; the dependency is not installed or selected.


## P89.2 exact-tag source recheck — 2026-12-31

The immutable upstream v5.3.0 source was re-read directly for package.json, src/xml.ts, src/saml.ts, src/types.ts, src/algorithms.ts, src/in-memory-cache-provider.ts, and the package README. This is a targeted source recheck, not a complete line-by-line audit of every source file or a runtime test.

### Confirmed implementation details and precise limitations

- **Request replay cache is a real fail-open configuration risk.** CacheProvider.consumeAsync and saveIfAbsentAsync are optional in the public TypeScript interface. With validateInResponseTo enabled but no consumeAsync, v5.3.0 emits a deprecation warning and falls back to separate getAsync then removeAsync calls; the constructor does not reject that configuration. Concurrent callbacks can race. With rejectReplayedAssertions: true, the constructor does reject a cache lacking saveIfAbsentAsync. Helixis must fail startup unless both atomic methods exist; the database implementation must prove atomicity across processes.
- **The built-in cache does implement both methods atomically within one process**, but its own source explicitly says it cannot share request IDs across servers/processes. It is not a multi-instance deployment solution. A per-IdP cache instance is required to avoid cross-IdP request substitution; Helixis must also namespace tenant/provider/request/replay keys.
- **Issuer/correlation options are not enforced by defaults.** idpIssuer unset only warns and means issuer checking is skipped. validateInResponseTo defaults to never; replay rejection defaults to false; maxAssertionAgeMs defaults to 0 (no extra maximum age); clock skew defaults to 0. Helixis must set explicit institution-approved values and reject absent/ambiguous issuer and correlation fields.
- **Destination and Recipient are warning-only in this exact release.** The verified Response Destination and timely bearer Recipient helpers call the deprecation warning path for absent or mismatched values. A warning is not rejection. Helixis must enforce exact Destination and bearer Recipient against the verified Response/Assertion, and reject missing or mismatched values.
- **POST processing limits are outside the package.** validatePostResponseAsync base64-decodes the supplied SAMLResponse and parses it directly. maxRedirectMessageBytes is specifically a Redirect-binding limit; it does not cap POST form body or decoded XML. Parsing and signature verification include synchronous CPU work. Helixis needs pre-parser HTTP body and decoded-byte caps, structural bounds, and isolation/availability tests; an asynchronous request timeout alone cannot interrupt synchronous parsing.
- **Inbound algorithm restrictions are not an option in SamlConstructorConfig.** The signing helper's outbound allowlist is not an inbound verification allowlist. src/algorithms.ts also confirms outbound SHA-1 fallback for omitted or unrecognized signature/digest option values (including spelling errors); warnings do not make a bad value safe. If outbound signing is ever enabled, require explicit approved values and independently reject unknown configuration at startup. On inbound messages, inspect the verified XML signature structure and reject any unapproved signature, digest, canonicalization, and transform algorithm before trusting the assertion.
- **Only verified assertion material is suitable for identity.** The public API documentation and implementation distinguish getAssertionXml()/getAssertion() from getSamlResponseXml(), which returns the original unverified Response. Do not use the deprecated Response accessor, do not use deprecated validateSignature(), and do not subclass/override protected validation paths. The verified assertion is the only identity-bearing input. Response-level fields are trusted only if a verified Response signature covers them.
- **Encrypted assertions remain out of profile.** The library has XML-encryption support. P88 excludes encrypted assertions; Helixis must not set decryptionPvk and must reject encrypted assertion input explicitly rather than allow library decryption paths.
- **Parser behavior needs stronger evidence than a patched version label.** parseDomFromString installs an error handler that rejects reported parser errors, but it does not explicitly reject a DocumentType node before returning the DOM. The 0.8.15 release fixes published 0.8.14 parser issues, but some fixes report malformed-input conditions as recoverable errors; strict rejection depends on the caller escalating parser errors. Test the exact Node-SAML parser path for malformed end tags, DTD/internal and external entities, parameter entities, XInclude, duplicate IDs, deep nesting, namespace expansion, huge attributes, and parser differential cases. No claim of XXE/DTD safety is made without those tests.

### Advisory review boundary

The targeted advisory cross-check confirms the candidate's locked xml-crypto@6.4.0 is above the published fixes for the 2025 multiple-reference and DigestValue-comment signature-bypass advisories (patched at 6.0.1), and above the 6.0.0 fix for untrusted KeyInfo certificate selection. The locked @xmldom/xmldom@0.8.15 is the patched 0.8.x release for the 2026 parser advisories affecting versions through 0.8.14. These are version-range checks, not proof that all dependency advisories, all transitive source, or unknown vulnerabilities have been exhausted.

Before P89.2 can close, produce a machine-generated advisory report against the exact 17-entry production lock graph using a current advisory database (including transitive/nested copies), archive the exact report/date, and review every result. The previous static list of package versions and licenses is not a substitute for that scan. Re-run it immediately before any future pin.

### Updated P89.2 disposition

| Gate | Status after exact-tag recheck |
|---|---|
| Exact 5.3.0 source paths and package manifest rechecked | Complete (targeted; not a full source audit) |
| XMLDSig verification / verified assertion accessor reviewed | Static review complete; adversarial proof pending |
| Cache default/atomic-operation behavior clarified | Static review complete; Helixis durable implementation and race tests pending |
| Full production lock-graph advisory scan | Pending |
| Full transitive source review and license-policy approval | Pending |
| DTD/entity, malformed XML and parser-resource adversarial tests | Pending |
| Inbound algorithm allowlist and Destination/Recipient fail-closed enforcement proof | Pending |
| POST size/structural bounds and CPU-abuse tests | Pending |
| Exact-version candidate fixture suite, including concurrent/multi-instance replay | Pending |
| Independent SAML security review and residual-risk acceptance | Pending |

**P89.2 remains open. Node-SAML 5.3.0 remains an unapproved candidate, not a selected dependency.** The exact-tag source review narrowed several claims and confirmed that some protections are warnings rather than enforcement. No SAML dependency, route, adapter, provider setting, migration, secret, or live IdP was added. P89.3/P89.4 and all SAML implementation work remain blocked.


### Additional transitive dependency finding — xml2js 0.6.2

A subsequent advisory cross-check identified CVE-2026-142213 affecting xml2js versions through 0.6.2. The affected behavior is in Builder CDATA serialization: when Builder is explicitly configured with cdata: true, escapeCDATA replaces only the first `]]>` sequence, so a value containing multiple sequences can corrupt output or inject XML. The advisory lists 0.6.2 as affected; the upstream proposed fix is PR #724, which was still open at the time of this review.

**Reachability assessment for Node-SAML v5.3.0:** the reviewed Node-SAML wrapper constructs xml2js.Builder with only rootName and headless options; it does not enable cdata. The package source search found no cdata: true builder configuration. The SAML response path uses xml2js.Parser for inbound XML. Therefore, the specific CDATA builder path is not currently demonstrated reachable through Node-SAML's default wrapper. This is a conditional dependency risk, not a claim that Node-SAML is directly exploitable by this CVE. Keep it in the dependency inventory; test that Helixis never enables CDATA builder mode for untrusted values, and recheck whether an upstream fixed release exists before any future pin. The finding reinforces why a machine-generated scan must be paired with reachability/source analysis.

References: CVE-2026-142213 advisory (VulnCheck / OSV) and upstream xml2js PR #724. The PR's proposed fix uses a global replacement and adds a multiple-sequence round-trip test; it was open and not merged in the checked upstream state.



## P89.2 — reproducible exact-version candidate test harness

A review-only CI harness has been added on the isolated branch `test/p89-candidate-security-repro`. It checks out Helixis and upstream Node-SAML separately; Node-SAML is pinned to the immutable `v5.3.0` tag and is installed only in the separate candidate checkout. It is not added to the Helixis package manifest or lockfile and is not imported by application code.

When this PR's candidate-review workflow runs, it will:

- Run `npm ci` against the candidate's own lockfile and execute the complete upstream Node-SAML test suite.
- Generate a production dependency inventory containing each lockfile path, exact version, declared license, package source and engine constraint.
- Run current `npm audit --omit=dev` and full-graph `npm audit`, preserve both machine-readable reports and their exit codes, and upload the raw evidence.
- Exercise the upstream signed Response+Assertion fixture with the configured callback deliberately different from its signed Destination and bearer Recipient, and verify the exact signature/digest algorithms contained in that fixture.
- Probe the candidate XML parser's document-type and malformed-XML behavior, the conditional xml2js multi-CDATA round-trip case, and a deterministic concurrent request-ID test contrasting the optional get/remove fallback with atomic `consumeAsync`.

The Helixis probe is deliberately a **reproduction harness**, not a compliance test: a green result means that the candidate's known limitations were reproduced as expected. It must not be interpreted as security approval. If the probe or upstream suite shows behavior different from the source review, the discrepancy must be investigated before changing the candidate disposition.

**Current status:** the workflow and scripts are committed to a review branch; their first CI execution and audit artifacts are pending. No runtime SAML dependency, route, adapter, migration, provider setting, secret, live IdP or clinical-data connection has been added. P89.2 remains open. Independent security review and written residual-risk acceptance remain external exit gates.


## P89.2 — exact Node-SAML v5.3.0 CI evidence and technical disposition — 2026-12-31

### Reproducible upstream and Helixis checks

The isolated review workflow checked out upstream tag v5.3.0 at commit 5157a14e85df395e8a6fc906fab70668f9f31bd0. It installed only inside that separate checkout and ran the complete upstream Node-SAML suite:

- **806 upstream tests passed**; reported statement coverage 93.49%.
- npm audit --omit=dev: **0 production vulnerabilities**. npm's audit metadata reported 18 production dependency nodes; the separate lock-path inventory found 17 package paths (excluding the root package), with no missing license declarations: 16 MIT and one BlueOak-1.0.0.
- Full npm audit: **9 vulnerable development dependency packages** (2 high, 6 moderate, 1 low), all vulnerable lockfile nodes marked dev-only. High findings included js-yaml 4.3.2 / 3.15.2 resource-consumption advisory GHSA-2xrw-5p2q-h55j and serialize-javascript 6.0.2 advisories including GHSA-5c6j-r48x-rmvq. Other reported dev tooling packages included diff, glob, minimatch, mocha, nyc, rimraf and test-exclude. Preserve the full machine-readable audit artifact for package-by-package follow-up; this full-graph report does not describe the runtime production graph.
- Helixis-owned candidate probes reproduced the expected candidate limitations:
  - A validly signed Response and Assertion using RSA-SHA1 / SHA-1 digest were accepted even though the configured callback URL differed from both the signed Response Destination and bearer Recipient.
  - The Node-SAML XML parser returned a DOM containing a DocumentType for a DOCTYPE input, and did not throw for the malformed XML probe.
  - With the optional custom-cache consumeAsync missing, a deterministic two-callback race accepted both copies. With atomic consumeAsync, exactly one was accepted.
  - xml2js 0.6.2 lost data in a value with multiple ]]> sequences when Builder cdata: true was enabled. The Node-SAML wrapper reviewed in v5.3.0 does not enable that option, so this is a conditional dependency risk rather than proven reachable through its default wrapper.

The complete upstream tests being green means the library's own suite passes. It does **not** override these independently reproduced profile gaps or imply P88 compliance. Raw reports, lockfile and logs are retained in the PR #105 Actions artifact.

### P89.2 technical disposition — Node-SAML 5.3.0: NO-GO

The candidate is not suitable for a Helixis P88 implementation as reviewed. The reproduced SHA-1 acceptance, missing/mismatched Destination/Recipient acceptance, parser acceptance of DTD/malformed input, and concurrent double-acceptance under the supported fallback cache configuration are direct blockers. Several are not fixed by setting the documented constructor options. A Helixis wrapper would need to reject before any session creation, but the present public API does not expose a verified full Response in a way that makes all required Response-level policy checks straightforward. We will not install or integrate this release.

The clean production audit and passing upstream test suite are positive evidence about the locked production dependency graph and regression baseline, not security approval. The full dev-only audit findings should be tracked separately if this package is ever reconsidered. The xml2js CDATA bug was reproduced locally in the isolated candidate checkout; CVE-2026-142213 describes the affected path as Builder CDATA serialization with multiple terminators. Static source inspection found that Node-SAML's wrapper does not enable cdata mode, so do not claim this exact path is exploitable through Node-SAML defaults.

### Secondary candidate source review — samlify 2.15.1: NOT APPROVED

The alternative was inspected at npm version 2.15.1 / upstream release commit be4a2cd5c0a54ebf76e1da0d10fd52a5d3baa734. The static source review found useful strengths: the default DOM parser routes parser errors to a throwing handler; schema validation is required and isValidXml rejects when no validator is registered; AudienceRestriction is checked against the SP entity ID by default; the response flow can require a signed Response; signature verification returns the signed assertion fragment and matches embedded certificates against the peer metadata; the API has per-response InResponseTo comparison and an optional atomic replayCache contract.

However, the following P88 gaps remain unclosed in the exact reviewed source:

1. Response@Destination is accepted when absent (not destination OR exact location); bearer SubjectConfirmationData@Recipient is accepted when absent with a warning. Mismatches are rejected. P88 requires missing as well as mismatched fields to fail closed.
2. The inbound XML algorithm allowlist checks SignatureMethod and DigestMethod. It does not check CanonicalizationMethod or Transform algorithms, which P88 explicitly requires.
3. The receive path passes a requireMessageSignature option but does not expose an equivalent requireAssertionSignature option in SignatureVerifierOptions. The reviewed flow does not contain a receive-side wantAssertionsSigned enforcement check; the docs describe the metadata flag, but this needs exact fixture proof before the package could be considered. We do not infer enforcement from metadata advertisement.
4. POST parsing base64-decodes the form field before any library-level byte cap or CPU budget; ingress body/decoded XML limits remain a Helixis responsibility.
5. Request correlation and assertion replay require application-supplied request/session state and a shared atomic replayCache. The library does not provide durable transaction storage.
6. Schema validation is deliberately mandatory, but the package's documented validator module is a separate dev dependency, @authenio/samlify-xsd-schema-validator@1.0.5, and must be separately installed and security-reviewed. npm metadata lists MIT license and the package's publish date as three years old; its documented underlying XSD validator requires Java. No validator dependency was added to Helixis.

Advisory screening for samlify records CVE-2025-47949 fixed in 2.10.0, CVE-2026-46490 fixed in 2.13.0, and the maintainer's GHSA-63ch-w8pw-4mf2 report fixed in 2.15.0. Version 2.15.1 is above those reported fixed versions, and a direct-package scanner reports no known direct vulnerabilities; that is not a complete transitive audit or a proof that the P88 controls above are satisfied.

**Secondary candidate disposition: not approved.** It is not being added to the Helixis application. The exact-version test suite, full dependency audit and independent security review are not yet complete for this secondary candidate; those remain required before it could be reconsidered.

### P89.2 decision

**No library is selected.** The P89.2 technical comparison has reached a no-go result for both reviewed candidates. Do not begin P89.3/P89.4 or any SAML runtime implementation against either package. A future candidate must first demonstrate the P88 strict profile in exact-version tests, not rely on warnings, metadata advertisement or default behavior.

The independent security review and written residual-risk acceptance are deliberately not self-attested by this engineering pass. They require a reviewer independent of this implementation work. A reviewer checklist is provided in docs/p89-saml-independent-review-checklist.md. Until that review is recorded for a future candidate, P89.2 approval remains open.

No SAML package, route, adapter, provider setting, migration, secret, live IdP or clinical data path was added or changed. OIDC remains unchanged. DBM-007 remains pending.


### Probe correction — samlify parser evidence

The first P89.2 candidate artifact's samlify DOCTYPE probe was invalid: it attempted to load `build/api.js`, but the exact release TypeScript configuration emits the API module at `build/src/api.js`. The caught module-resolution error was incorrectly serialized as `doctypeAccepted: false`. That value is **not** evidence that samlify rejected a DOCTYPE.

The corrected probe loads the API module from the exact emitted path, records direct DOM-parser behavior separately from the SAML ingress guard, and records whether the default parser rejects malformed XML. The source review also confirms that `assertPlainXml` checks for the XML DOCTYPE token before parsing; this source guard is distinct from the underlying DOM parser's own behavior. The corrected workflow must pass before its result is used.

The samlify security probe remains a source-inspection aid, not a complete exploit harness. Its regex checks do not prove end-to-end enforcement. The upstream 481-test suite is regression evidence only. Missing Destination/Recipient, incomplete XMLDSig algorithm coverage, signature requirements, POST resource limits, transaction storage, and assertion replay must be reviewed against exact source and dedicated fixtures before any future candidate can be approved.

The candidate workflow now also records a production transitive dependency/license inventory for samlify's generated npm lockfile. A zero-vulnerability npm audit is time-stamped screening evidence, not proof of source safety or absence of unknown vulnerabilities.


### Full graph evidence boundary

The exact Node-SAML artifact contains a full npm audit of its lock graph (including development dependencies) and a production lockfile/license inventory. The initial samlify artifact contains only a generated production npm audit; it does not constitute a full samlify development/transitive audit or complete license inventory. The corrected workflow now adds Yarn's full-lock audit and a full installed-tree license inventory for samlify. Audit commands are allowed to report findings without failing the reproduction job; every finding must be triaged and retained in the artifact. A clean scanner result is not a source audit and does not prove absence of unknown vulnerabilities.
