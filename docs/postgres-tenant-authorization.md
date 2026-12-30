# P56 — PostgreSQL tenant authorization runtime

## Scope

P56 adds a durable implementation of the P47–P54 organization, membership, facility, role and invitation contracts. It uses PostgreSQL for the tenant authorization directory and remains provider-neutral at the human-authentication boundary. An OIDC issuer is not selected by this milestone.

The schema stores identity references (issuer + subject), organization metadata, facility metadata, fixed role templates, membership status and scope, invitation metadata, and SHA-256 invitation-token digests. It does not store passwords, OIDC tokens, API secrets, connector credentials or clinical content.

## Data model

Migration db/migrations/0009_tenant_authorization.sql creates:

- helixis_organizations: tenant identity, owner identity reference and onboarding status.
- helixis_organization_facilities: facility records within a tenant.
- helixis_organization_roles: tenant-bound system roles and a closed permission vocabulary.
- helixis_organization_memberships: one membership per issuer+subject per tenant, with independently revocable status.
- helixis_membership_roles and helixis_membership_facilities: many-to-many role and facility grants.
- helixis_organization_invitations, helixis_invitation_roles and helixis_invitation_facilities: normalized-email invitations and the grants accepted with them.

All tenant relations include tenant_id and have forced row-level security. The only RLS scope is the transaction-local helixis.tenant_id setting. Repository methods set this value inside the same transaction as every query; pooled connections do not retain the scope after commit or rollback. Without a verified server-derived tenant scope, these tables return no rows and reject writes.

## Runtime behavior

PostgresOrganizationAccessRepository implements the existing membership, role, organization-creation, facility and invitation repository contracts.

- Organization creation atomically inserts a PENDING_REVIEW organization, a single owner membership, and the fixed system-role templates. Pending organizations are denied by the normal access resolver.
- Fixed role templates are seeded per tenant. The owner role uses the caller-provided owner role ID; other IDs are stable slugs such as clinician, clinical-reviewer, integration-admin, developer, organization-admin and auditor.
- Facility creation and the creator's initial facility grant commit in one transaction. The repository independently checks that the membership and organization are active.
- Invitation creation re-resolves the inviter's active membership in PostgreSQL, requires both member-management and role-management permissions, limits requested facilities to the inviter's own facility scope, and permits only active system-managed roles. The owner role cannot be delegated.
- Invitation acceptance locks the invitation row, compares the verified email, checks tenant and organization state, and atomically changes the invitation to accepted while inserting the new active membership and its role/facility grants. Concurrent and replayed acceptance attempts cannot create multiple memberships.
- Invitation bearer tokens are returned once by the existing service and only their SHA-256 digest is stored. Email mismatch does not consume the invitation.
- Existing resolveOrganizationAccess, authorizeIntegrationConsole and authorizeClinicalWorkspace functions consume the PostgreSQL repositories. Each authorization decision re-reads current membership, role, organization and facility state; it never trusts browser role claims.

System-role templates remain capability-separated. For example, the clinician template has clinical permissions but no integration credential permissions; the integration administrator template has integration permissions but no clinical patient-context permission. Organization role managers may assign only the fixed system-managed role templates, not create arbitrary permission arrays. Custom roles and owner transfer require a separately reviewed policy and workflow.

## Least-privilege database grants

Apply migration 0009 with a privileged migration identity. The application role must be a non-owner, non-superuser, NOBYPASSRLS role. The migration comments include the exact example grants. In summary, the identity runtime requires SELECT, INSERT on the nine tenant directory tables and column-level UPDATE(status, accepted_at, accepted_issuer, accepted_subject) on invitations only. It does not receive UPDATE/DELETE on memberships, role templates, organizations or facilities, nor DELETE/TRUNCATE/ownership on any P56 table.

The application runtime must use transaction-local tenant context for every query. Never use a client-supplied tenant ID as a trusted RLS identity; the server must bind the requested tenant to the OIDC-verified person and the current request.

## Validation

The PostgreSQL integration test creates a non-owner, non-superuser, NOBYPASSRLS runtime role with only the documented grants and verifies:

- pending-review organization denial and active organization membership resolution;
- atomic creation of an organization owner and fixed system role templates;
- atomic facility creation and owner facility grant;
- verified-email invitation acceptance, mismatch non-consumption, digest-only token storage and replay rejection;
- concurrent single-use invitation acceptance;
- tenant isolation under forced RLS and transaction-local tenant scoping;
- facility-scope denial, integration/clinical permission separation and absence of membership UPDATE privilege;
- a single person identity holding distinct memberships in two tenants.

## Explicit limitations and release gates

This is a repository/runtime foundation, not an enabled identity or product deployment.

- No institutional OIDC provider, issuer/client registration, secret values, or production deployment settings have been supplied.
- Migration 0009 is CI-tested but has not been applied to a deployed database. The actual database role and grants have not been provisioned.
- Organization approval/activation remains an operator-controlled process. No organization admin UI/API, invitation email delivery, invitation revocation route, custom role editor, membership suspension/offboarding endpoint or membership audit stream is exposed by P56.
- Existing organization, Integration Console and Clinical Workspace pages remain safe placeholders. No real product API is enabled by P56.
- P56 does not add live EHR/HIS access, patient data, chart writes, clinical recommendations or autonomous clinical decisions.
- Institutional privacy/security review, operational logging/alerting, backup/restore, retention and deployment verification remain required.

The next milestone should add controlled organization administration and lifecycle operations, including auditable membership suspension/offboarding and protected invitation workflows, only after the institution's authorization and identity-provider policies are decided.


## P57 — Access lifecycle extension

P57 adds migration 0010 and controlled organization administration APIs. Membership suspension/revocation is performed with session invalidation and append-only access-event recording in a single transaction. Pending invitations issued by an offboarded person are revoked. Invitation acceptance/revocation is serialized on the invitation row. Protected endpoints require a verified session, current tenant membership, the appropriate organization permission and an exact same-origin check for mutations.

See docs/organization-access-lifecycle.md for endpoint contracts, audit event types, safeguards, grants and current deployment limitations. Migration 0010 and its grants are CI-tested only, not applied to a deployed database.
