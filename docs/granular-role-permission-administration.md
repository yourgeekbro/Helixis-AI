# P60 — Granular Role and Permission Administration

## Scope

P60 adds organization-scoped custom role administration and membership role assignment to the Helixis control plane. It extends the existing provider-neutral identity and tenant authorization model; it does not introduce a new identity provider or clinical data access.

## Authorization model

- The authenticated person, tenant membership, facility grants and role grants remain separate records.
- Role creation, editing, retirement and assignment require the active membership's `organization.roles.manage`; membership assignment also requires `organization.members.manage`.
- Every mutation re-resolves the actor's identity, active membership, organization status and effective permissions inside the tenant-scoped PostgreSQL transaction.
- A custom role can contain only permissions the acting administrator currently holds. `platform.operations.manage` is never assignable through custom roles.
- Predefined system roles remain system-managed and cannot be edited or retired. The organization-owner role cannot be assigned through invitations or membership role changes.
- Facility scope remains independent from role permissions. A role grant does not add facility grants; facility access still requires a separate active facility membership grant and active facility state.
- Self-role changes and owner role changes are blocked by the membership role assignment endpoint.
- Roles in use by active memberships or pending invitations cannot be retired. Custom roles can be edited in place; changes take effect through normal server-side role resolution.

## API surface

- `GET/POST /api/organizations/{tenantId}/roles`
- `PATCH/DELETE /api/organizations/{tenantId}/roles/{roleId}`
- `PATCH /api/organizations/{tenantId}/memberships/{membershipId}/roles`

All endpoints require a valid web session, same-origin protection for mutations, active organization membership, explicit permissions, bounded validation and no-store responses.

## Persistence and audit

Migration `0012_granular_role_administration.sql` adds role targets to the tenant-RLS access event stream and the event types `ROLE_CREATED`, `ROLE_UPDATED`, `ROLE_RETIRED` and `MEMBERSHIP_ROLES_CHANGED`. Role events record the acting identity, target role or membership and the relevant permission/role delta. The ledger remains database append-only; it is not cryptographically anchored.

The migration documents narrow runtime grants for role-column updates and membership-role deletion. These grants must be explicitly provisioned for the dedicated non-owner runtime database role; CI test grants do not apply to deployed infrastructure.

## Validation and limits

- PostgreSQL integration fixtures use synthetic identities and organizations.
- No live patient data, EHR/HIS connection, clinical API, chart write or autonomous clinical decision capability is enabled.
- No institutional identity provider, production database migration or production runtime grant is configured by this milestone.
- Role editing is intentionally not a privilege-escalation mechanism: server-side delegation checks remain authoritative even if the client submits arbitrary permission IDs.
- Retired roles are retained for historical membership/invitation references and audit; deletion is not supported.
