# Identity and tenant authorization boundary (P9)

## Status and scope

P9 defines provider-neutral server contracts and deterministic tenant authorization helpers. It does not implement sign-in, token verification, session cookies, a user directory, tenant database, API route, or a production identity provider. No identity-provider vendor is selected.

The code under `lib/server/auth` is server-only by architectural convention and must never be imported by Client Components. A future route handler must call the verified authentication adapter first, resolve membership second, check a capability third, and only then invoke a clinical service.

## Trust boundary

The only trusted identity input is a `VerifiedIdentity` produced by a future server authentication adapter after cryptographic and protocol validation. Request JSON, query parameters, headers, browser state, unsigned cookies, and display names supplied by a client are not verified identity.

A production adapter must validate at minimum:
- signature using issuer-published keys and safe key-rotation behavior;
- exact issuer allowlist and intended audience/client;
- expiration and not-before claims with bounded clock skew;
- nonce, state, and PKCE for an interactive authorization-code flow;
- authentication time and configured assurance/MFA requirements;
- session revocation/expiry and logout semantics.

The P9 interface checks basic identity timestamps as defense in depth. It does not verify signatures, issuer metadata, audience, nonce, state, PKCE, MFA, or session revocation.

## Tenant membership

A tenant ID from a route segment or selector is an untrusted requested scope, not authorization. `TenantMembershipRepository` must resolve a membership using the verified issuer + subject + requested tenant ID from an authoritative server-side directory. The resolver denies missing, suspended, revoked, expired/invalid identity, and mismatched issuer/subject/tenant records.

Membership status, tenant-scoped role, display name, and capabilities come from the membership directory—not from client request fields or a global role-name assumption. Capabilities are explicit and deny-by-default. Role-to-capability assignment must be defined with each institution; this repository contract does not invent a role matrix.

## Medication review capability

`createMedicationReviewerContext` returns a domain reviewer context only when the resolved tenant membership contains `clinical:medication-review:write`. The resulting actor ID is namespaced by issuer and subject to avoid collisions between identity providers. Display name and role come from the tenant directory.

A route must not accept `actorId`, `displayName`, `role`, `tenantId`, or `canReviewMedicationEvidence` from its request body. Tenant selection may be supplied as an untrusted selector, but it must be resolved against the verified identity before use. The database RLS context must use only the resolved tenant ID.

## Proposed session architecture (not implemented)

A provider-neutral starting point for review:
1. OIDC Authorization Code flow with PKCE for browser sign-in.
2. Server-managed session in a secure, HttpOnly, SameSite cookie; no access or refresh token in localStorage/sessionStorage.
3. Server-side session validation on every protected request, with bounded lifetime, rotation, revocation, and logout invalidation.
4. CSRF defenses for cookie-authenticated state-changing requests: SameSite plus Origin/Host validation and an anti-CSRF token where required by the chosen framework/provider.
5. Explicit issuer and audience allowlists, key rotation, rate limits, security event logging, and reauthentication for sensitive actions.
6. MFA/assurance requirements, session duration, and emergency access policy approved by institutional security owners.

This is a proposed baseline, not a claim that the application currently implements it. Provider selection should follow institutional identity requirements, deployment constraints, data-processing agreements, and a threat model.

## Tests

`tests/server-auth.test.cjs` verifies:
- active tenant membership and subject/tenant scope binding;
- missing and inactive membership denial;
- mismatched subject and tenant denial;
- expired and future-authentication timestamp rejection;
- capability-based reviewer context creation and read-only denial.

Tests use synthetic identities and an in-memory membership repository. They do not prove token verification, session security, real tenant directory integrity, or production authorization.

## Not in scope / blockers before an API

- Identity provider and OIDC client implementation.
- Session persistence, cookie configuration, CSRF/origin middleware, logout/revocation, MFA and assurance policy.
- Authoritative tenant membership store and provisioning/deprovisioning workflow.
- Institution-approved role-to-capability mapping and supersession policy.
- Server API route, request schema validation, rate limiting, security audit events and monitoring.
- Real database runtime configuration and operational controls.
- Clinical, privacy, legal, and institutional security review.

No API route is exposed in P9. No live patient data, EHR/HIS connection, chart write, or autonomous clinical action is introduced.
