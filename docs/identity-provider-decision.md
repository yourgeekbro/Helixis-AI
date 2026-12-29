# Identity provider and tenant membership decision record

## ADR-001 — Identity provider and membership authority

- **Status:** Proposed; decision blocked on institutional input
- **Date:** 2026-12-29
- **Owner:** Product / institutional security stakeholders
- **Related:** `docs/identity-and-tenant-authorization.md`, `docs/authentication-threat-model.md`

### Context

P9 establishes provider-neutral contracts for a cryptographically verified identity and tenant-scoped membership. A production adapter cannot be selected responsibly without knowing the participating institution's identity platform, application registration model, tenant boundaries, and authoritative membership system.

Choosing a vendor or inventing a local user directory now would create a false production-security boundary and likely require rework. No provider or membership source is selected in this ADR.

### Decision

**Defer provider selection.** Keep the application contracts provider-neutral until an institution confirms its identity and membership requirements.

The expected integration shape is:
- OIDC Authorization Code flow with PKCE for interactive sign-in, subject to provider and institutional review.
- Server-side token validation and a server-managed session; no tokens in browser storage.
- Membership resolution using verified issuer + subject + requested tenant against an authoritative server-side source.
- Capabilities derived from an institution-approved role/policy mapping.
- Deny-by-default behavior and no protected API until the complete trust chain is implemented and tested.

This is an architectural direction, not an implemented sign-in flow.

### Evaluation criteria

| Criterion | Questions to resolve |
|---|---|
| Institutional fit | Which IdP is already operated and supported by the hospital/health system? |
| OIDC support | Does it support required OIDC flows, metadata, signing algorithms, key rotation, and logout/revocation behavior? |
| Tenant model | Is each institution a separate issuer, organization/tenant in one issuer, or another supported model? |
| MFA / assurance | Can required authentication context and step-up policy be enforced and verified? |
| Membership authority | Which system owns clinician identity, employment/affiliation, tenant membership, suspension, and deprovisioning? |
| Lifecycle | How quickly do disablement and role changes propagate? Are SCIM or directory APIs available and approved? |
| Claims minimization | Can the adapter obtain stable issuer/subject without over-collecting identity attributes? |
| Operations | Who owns client registration, secrets/keys, certificates, incident response, and support? |
| Deployment | Are hosting region, network paths, data-processing terms, and availability compatible with the institution? |
| Testability | Is there a non-production tenant and a safe test account lifecycle? |

### Options to assess with the institution

Potential candidates may include the institution's existing Microsoft Entra ID, Okta, Keycloak, or another OIDC-compatible provider. This list is illustrative only; it is not a recommendation, shortlist, or claim of compatibility with a particular institution.

### Required decision inputs

1. Identity provider name and environment (development/test/production).
2. OIDC issuer URL and expected audience/client registration model (to be supplied through approved configuration, never committed as secrets).
3. Tenant representation and authoritative membership API/database owner.
4. Membership lifecycle and revocation expectations.
5. MFA/assurance and reauthentication requirements for review writes.
6. Approved role-to-capability mapping and policy owner.
7. Session and logout requirements.
8. Hosting, secret/key management, audit, retention, and incident-response constraints.

### Consequences

**Positive**
- Avoids selecting an unsupported provider or inventing institutional identity policy.
- Preserves reusable domain authorization contracts.
- Makes security and ownership decisions explicit before route exposure.

**Costs**
- No real sign-in or protected API can be delivered until institutional decisions are provided.
- A provider-specific adapter and integration test suite remain future work.

### Revisit trigger

Revisit this ADR when the first pilot institution confirms its identity provider, tenant model, membership authority, and security requirements. Record the selected provider, rejected alternatives, configuration ownership, and validation evidence in a superseding ADR.
