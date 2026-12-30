# Authentication and tenant-boundary threat model (P10)

## Status

**Status: design baseline; not a security assessment or approval.** This document scopes the threats that must be addressed before Helixis exposes a protected clinical review API or handles real clinical data. It builds on the P9 contracts in `lib/server/auth`.

No identity provider, production session system, tenant directory, API route, or live clinical-data connection is implemented by this document.

## Scope and security objectives

Initial protected capability: a clinician may read and submit a review decision for synthetic medication-reconciliation evidence within one explicitly authorized tenant.

Security objectives:

1. Authenticate a human principal through an institution-approved identity provider.
2. Bind the authenticated issuer and subject to an active membership in the requested tenant.
3. Authorize each operation using tenant-scoped capabilities, not client-supplied role labels.
4. Prevent cross-tenant data access, including through database queries, caches, background work, and audit retrieval.
5. Preserve review decisions as append-only, attributable records with tenant-scoped idempotency.
6. Minimize clinical data exposure and avoid putting tokens, patient data, or sensitive claims in browser storage and logs.
7. Fail closed when identity, membership, authorization, tenant context, or required audit persistence is unavailable.

## Assets

| Asset | Security requirement |
|---|---|
| Identity tokens and server session | Confidential; integrity-protected; short-lived/revocable |
| Issuer/subject identity binding | Must be verified and stable; never client asserted |
| Tenant membership and capabilities | Authoritative, current, tenant-scoped |
| Clinical evidence and review decisions | Confidential, integrity-protected, tenant-isolated |
| Audit events and idempotency keys | Attributable, append-only, scoped, replay-safe |
| Signing keys, client secrets, DB credentials | Secret-managed, least privilege, rotated |
| Security configuration | Reviewed, versioned, environment-specific |

## Trust boundaries

- **Browser → application:** all request fields, headers, route selectors, and browser state are untrusted. A tenant selector is only a lookup hint.
- **Identity provider → server adapter:** tokens and protocol responses become trusted only after signature, issuer, audience, time, nonce/state/PKCE, and configured assurance checks.
- **Server adapter → application services:** only a server-created verified principal may cross this boundary.
- **Application → membership directory:** membership must be resolved from an authoritative server-side source using issuer + subject + requested tenant.
- **Application → PostgreSQL:** tenant context must be set transaction-locally from the resolved membership; runtime DB credentials must not bypass RLS.
- **Application → audit repository:** review decisions are appended atomically and idempotently; failures must not be reported as success.

## Threats and required controls

| Threat | Example failure | Required controls / verification |
|---|---|---|
| Spoofed identity | Client posts a fabricated `VerifiedIdentity` | Keep identity construction inside server adapter; never deserialize identity from request data; module boundary tests |
| Token substitution | Token from another issuer/client is accepted | Exact issuer and audience allowlists; signature/key validation; algorithm allowlist; reject unknown keys/issuers |
| Replay / login CSRF | Reused authorization response or attacker-controlled login | OIDC state, nonce, PKCE; one-time transaction state; secure callback validation |
| Expired or revoked session | Stolen session remains usable | Bounded session lifetime, rotation, server-side revocation, logout invalidation, reauthentication policy |
| Weak authentication | Sensitive review action proceeds without required MFA | Institution-defined assurance policy; enforce authentication context and max authentication age for write capability |
| Tenant IDOR | User changes tenant path or request field | Resolve issuer + subject + tenant membership on every request; deny absent/inactive membership; negative cross-tenant tests |
| Capability escalation | Client sends `role=admin` or `canReview=true` | Capabilities from authoritative membership policy only; deny by default; server derives reviewer context |
| Stale membership | Suspended user retains access via cached claims | Define membership freshness/revocation SLA; bounded cache TTL or online check; invalidate on membership changes |
| RLS bypass | Application connects as table owner/superuser | Runtime role is non-owner, non-superuser, NOBYPASSRLS; SELECT/INSERT only where applicable; test effective grants and RLS |
| Tenant context leakage | Connection pool reuses prior tenant setting | Transaction-local `set_config(..., true)`; transaction pinned to one connection; test pooled/concurrent requests |
| Cross-tenant cache/job leak | Cache key or background task omits tenant | Tenant in every key/message/context; reauthorize at execution; no ambient tenant state |
| CSRF / origin abuse | Cookie-authenticated review request forged cross-site | SameSite cookies plus Origin/Host validation and anti-CSRF token where required; reject unsafe content types |
| XSS/session theft | Script reads bearer token in browser storage | No tokens in localStorage/sessionStorage; HttpOnly/Secure cookies; CSP, output encoding, dependency controls |
| Brute force / abuse | Login or review endpoint flooded | Provider protections, rate limits, anomaly alerts, bounded payloads and request timeouts |
| Audit tampering | Review history updated/deleted | Append-only DB trigger and restricted grants; privileged migration separation; monitor privileged access |
| Idempotency abuse | Key reused for another decision or actor | Tenant-scoped unique key; fingerprint includes actor and normalized request; reject mismatched replay |
| Sensitive log leakage | Tokens or patient details written to logs | Structured allowlisted events; redact secrets and clinical payloads; access-controlled retention |
| Secret compromise | DB/client credentials leaked | Managed secret store, rotation, no repository secrets, least privilege, incident rotation procedure |
| Availability dependency failure | IdP or directory outage causes unsafe fallback | Fail closed for protected actions; explicit unavailable response; no cached authorization beyond approved bound |
| Misconfiguration | Test issuer or permissive callback deployed | Environment-specific allowlists, startup validation, deployment checks, reviewed configuration |

## Minimum request authorization sequence

1. Validate request size, method, content type, and origin/CSRF requirements.
2. Validate the server-managed session and cryptographically verified identity.
3. Enforce session expiry, revocation, authentication age, and assurance requirements.
4. Resolve active membership for verified issuer + subject + requested tenant.
5. Derive capabilities from the authoritative membership/policy source.
6. Require the capability for the requested operation.
7. Begin a database transaction and set transaction-local tenant context from the resolved tenant.
8. Validate the request schema and referenced evidence group within that tenant.
9. Append the decision with server-derived actor and timestamp, tenant-scoped idempotency, and atomic persistence.
10. Emit a security audit event without logging tokens or unnecessary clinical payloads.

Any failed step must stop the operation. Do not fall back to a client-provided actor, tenant, role, or capability.

## Required verification before protected API launch

- [ ] Provider adapter protocol tests: signature, issuer, audience, expiry/not-before, key rotation, nonce/state/PKCE, algorithm rejection.
- [ ] Session tests: fixation resistance, cookie flags, rotation, expiry, revocation, logout, concurrent sessions.
- [ ] Assurance/MFA policy and step-up tests for review writes.
- [ ] Tenant membership tests: absent, suspended, revoked, wrong issuer/subject/tenant, stale membership.
- [ ] Authorization matrix reviewed by each participating institution.
- [ ] Cross-tenant route, repository, cache, background-job, and audit-read tests.
- [ ] PostgreSQL integration tests executed with production-equivalent runtime role and connection-pool topology.
- [ ] CSRF, origin, XSS/CSP, rate-limit, payload-boundary, and error-path tests.
- [ ] Audit failure and idempotency replay tests, including concurrent requests.
- [ ] Security logging, alerting, incident response, backup/recovery, retention, and deletion procedures reviewed.
- [ ] Independent security review and institutional approval documented.

## Open decisions (must not be guessed)

- Identity provider and tenant-specific issuer/client model.
- Authoritative membership source and provisioning/deprovisioning ownership.
- Required MFA/authentication assurance and maximum authentication age for write operations.
- Session lifetime, refresh/rotation, revocation, and emergency access.
- Role-to-capability mapping and who approves changes.
- Hosting region, key management, secret management, database topology, pooler, and operational ownership.
- Audit retention, access, export, correction, and incident response policy.
- Applicable privacy, regulatory, and institutional requirements.

## Explicit limitations

This is a threat-modeling starting point based on the current proposed architecture. It has not been validated by an institutional security team, penetration test, privacy review, or clinical safety review. It does not establish compliance, production readiness, or authorization to process patient data.
