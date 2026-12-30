# Unified identity, organization and product access foundation (P47–P57)

## Product rule
A person has one identity-provider subject. Organizations (tenants), facilities, memberships, roles and permissions are separate records. A person may join several organizations using the same identity. Registration does not create a membership, and membership does not imply access to every facility or product area.

## P47 — Shared identity and access architecture
- One identity issuer+subject is the global person key.
- Organization/tenant, facility, membership, role and product grants are separate entities.
- Authentication provider is an adapter; no provider is selected by this change.
- Existing P9 tenant authorization contracts remain and are extended by a generic permission/facility access resolver.

## P48 — Account lifecycle
- Provider-neutral server contract covers account registration, sign-in, MFA challenge result, email verification, password recovery and sign-out.
- The provider owns password hashing, credential storage, account uniqueness and recovery-token generation. Helixis persists no password or bearer recovery token.
- Email normalization occurs before provider calls; sign-in errors are generic; password recovery always returns an accepted response to avoid account enumeration.
- **Activation blocker:** no identity provider, tenant configuration, callback URLs, email delivery, secret references or production environment has been selected/configured. The web UI communicates this rather than collecting credentials into an inert form.

## P49 — Organizations and facilities
- Organization creation requires a verified personal identity and atomically creates a PENDING_REVIEW organization plus its initial owner membership.
- Pending-review organizations grant no product access.
- Facility creation is separately permissioned. Repository adapters must ensure tenant scoping and persist facility/owner linkage atomically where required.
- Organization creation policy/activation remains an operator-controlled onboarding decision.

## P50 — Membership, invitations and RBAC
- One user may hold multiple tenant memberships and multiple roles in each tenant.
- Roles expand only into a closed permission vocabulary. Integration permissions do not grant clinical permissions and vice versa.
- Membership binds explicit facility IDs; clinical authorization requires a facility selector inside that scope.
- Invitations bind normalized verified email, tenant, role set and facility set. The bearer token is returned once; only SHA-256 digest is persisted. Acceptance requires verified matching email and atomic one-time consumption.
- Membership status and roles must be resolved server-side on every request; browser role/tenant claims are never authorization evidence.

## P51 — Sessions, MFA and account security
- Opaque sessions are resolved by the configured provider adapter. Session cookies are HttpOnly, Secure and SameSite=Lax.
- High-impact operations require fresh MFA/step-up (10-minute policy default in this contract).
- Offboarding must revoke memberships/authorization grants and proactively revoke sessions; all protected requests still re-resolve active membership to prevent stale-session access.
- Provider-specific MFA enrollment, recovery codes, risk scoring and abuse controls need provider selection and deployment configuration.

## P52 — Shared web application shell
- Adds public landing, sign-in, sign-up, email verification, password recovery and invitation acceptance routes plus a shared organization dashboard shell.
- Existing clinical dashboard is retained at /demo and remains synthetic fixture data only.
- Pages clearly show provider-not-configured state. No fake sign-in, localStorage identity, client-created roles or mock protected session is used.

## P53 — Integration Console authorization
- A shared server-side policy authorizes only integration/developer permissions.
- Connection authorization, credential rotation and connector administration are distinct permissions; facility targets must remain within membership scope.
- Personal login sessions are not permanent API credentials. Future integrations require scoped service identities/tokens.

## P54 — Clinical Workspace authorization
- A separate server-side policy authorizes clinical permissions only and requires an explicit facility inside the membership scope.
- An integration-only membership cannot access clinical product capabilities; a clinical role does not receive integration credential privileges.
- No clinical HTTP endpoint, patient data source or chart-writing operation is exposed by this milestone.

## Storage and provider posture
Firestore is still a candidate control-plane metadata store, not selected. The repository interfaces are provider-neutral. Clinical evidence, claim proofs and immutable audit remain on the PostgreSQL side of the existing architecture. Never store identity-provider passwords, session bearer tokens, API secrets or connector private keys in general organization metadata.

## Required before real account activation
1. Select an institutional identity provider and approve user registration policy, domains, email verification and recovery process.
2. Configure issuer/client identifiers, redirect URIs, client secrets or secret references, cookie/session keys, trusted domains and email delivery.
3. Implement and test the concrete provider adapter, callback/PKCE or provider session validation, CSRF protections, MFA and logout/revocation behavior.
4. Apply and provision the P56 PostgreSQL membership/role store and atomic invitation repository in the institution's deployment, with tenant/facility isolation and approved operational controls.
5. Add protected route/API middleware to each real product endpoint; run authorization tests across tenants/facilities and verify audit events.
6. Complete institutional security/privacy review and operational readiness.

Until these gates pass, the account screens are intentionally non-submitting and no clinical or integration data endpoint should rely on this foundation as though live authentication were established.


## P56 — Durable PostgreSQL tenant authorization runtime

- Added migration 0009 for tenant-scoped organizations, facilities, fixed system roles, memberships, role/facility assignments and invitation records.
- Forced RLS is enabled on every tenant directory table. Repository operations set transaction-local tenant context and use a non-owner, non-superuser, NOBYPASSRLS runtime role.
- Organization creation atomically seeds the owner membership and fixed role templates while leaving the organization in PENDING_REVIEW. Pending organizations grant no product access.
- Facility creation atomically grants the creator membership to the new facility. Invitation creation re-resolves the inviter, requires organization member/role-management permissions, restricts facilities to the inviter's scope and blocks owner-role delegation.
- Invitation acceptance compares a verified email and consumes the invitation once in the same transaction that creates membership, role and facility grants. Only a token digest is stored.
- Existing access resolvers can now use the PostgreSQL membership and role repositories. Integration and clinical permissions remain distinct.
- Migration 0009 and the least-privilege runtime grants are CI-tested only; they are not applied to a deployed database. Organization admin APIs/UI, invitation email delivery, membership suspension/offboarding routes, production IdP configuration and product data routes remain unimplemented.
- No clinical API, patient data, EHR/HIS integration, chart write or autonomous clinical decision capability is enabled.


## P57 — Organization administration and offboarding

- Added server-side API handlers for invitation creation/acceptance/revocation, membership listing and suspension/revocation, and access-event reads.
- Mutations require the current authenticated session, current active tenant membership, the relevant organization permission, exact Origin validation and same-site fetch checks.
- Membership offboarding denies self-change and owner changes, atomically revokes the person's sessions, and automatically revokes their pending invitations.
- Added an append-only, tenant-RLS access event table for invitation and membership lifecycle events. The event stream is database append-only, not a cryptographically signed ledger.
- Migration 0010 and its column-level runtime grants are CI-tested only, not applied to a deployed database. Invitation email delivery and administrator UI remain unimplemented.


## P58 — Organization Administrator Console

- Replaced the organization workspace placeholder with a server-authorized access console at /organizations/{tenantId}.
- Page rendering resolves the current person, organization membership, active organization and role permissions before returning administrative content.
- Member and invitation views require organization.members.manage; invitation creation additionally requires organization.roles.manage; access history requires organization.audit.read.
- Facility options are restricted on the server to active facilities in the current member's facility grant.
- The interface identifies the current member and organization owner and does not offer self-removal or owner-removal controls; P57 remains the independent enforcement layer.
- Added bounded invitation listing without exposing token digests, organization/facility summary retrieval and owner identification in member-list results.
- Invitation bearer tokens are displayed only after creation and are not re-fetched or persisted after page navigation. Email delivery and recipient-facing invitation acceptance UX remain unconfigured.
- The console is limited to organization control-plane metadata; it does not expose patient or clinical data.


## P59 — Facility scope lifecycle

P59 adds server-authorized facility creation, suspension/reactivation and membership facility grant changes. Person identity remains shared across tenants; facility scope remains a separate membership grant. Each facility change re-resolves the actor's active membership, permissions and own facility scope inside the PostgreSQL transaction. Suspended facilities retain assignment records but are rejected by facility-scoped access resolution. Audit changes are appended to the tenant-scoped access event stream; this ledger is not cryptographically anchored. See `docs/facility-administration-scope-management.md`.

Migration 0011 and the two additional runtime grants are CI-tested only and have not been applied to a deployed database. No clinical data endpoint or patient-data integration is enabled.
