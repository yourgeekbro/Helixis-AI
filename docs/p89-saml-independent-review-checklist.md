# P89 SAML independent security review and residual-risk record

**Status:** Awaiting independent reviewer  
**Purpose:** Required before P89.4 selects a SAML library or any SAML implementation begins.

This review must be completed by a security reviewer who did not implement the SAML library evaluation, candidate probes, or proposed Helixis adapter. The author of the review cannot self-approve this record.

## Review package

- P88 SAML architecture and security contract.
- P89.1 comparative library evaluation.
- P89.2 exact Node-SAML v5.3.0 source review and Actions evidence artifact.
- P89.2 samlify 2.15.1 exact-release source review and its candidate test/audit artifact, when complete.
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
- [ ] Strict inbound allowlists cover SignatureMethod, DigestMethod, CanonicalizationMethod and every Transform algorithm; SHA-1 and unknown/weak algorithms are rejected.
- [ ] Signed Response and signed Assertion requirements are both enforced fail closed.
- [ ] Issuer, audience, status, Destination, Recipient, ACS, bearer SubjectConfirmation, NotBefore, NotOnOrAfter, authentication instant and maximum age are exact and fail closed when missing or ambiguous.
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
- [ ] No SAML flow can bypass the existing OIDC/session/authz services or invoke clinical endpoints, connectors, write operations or autonomous decisions.
- [ ] Institution interoperability testing, security operations, backup/recovery and clinical governance gates are not inferred from CI.

## Candidate disposition

The current engineering assessment is no-go for Node-SAML 5.3.0 and not approved for samlify 2.15.1. The reviewer should either:

1. Confirm the no-go decision and require a different candidate or a remediated release; or
2. Identify exact, testable controls that close every P88/P89 gap for a specific immutable candidate version, with evidence and residual risks.

Do not accept a warning, documentation promise, metadata flag, test-only fake cache, direct-dependency scan, or passing upstream unit suite as a substitute for a fail-closed security control.

## Independent reviewer decision (reviewer completes)

- Reviewer name / organization:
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
