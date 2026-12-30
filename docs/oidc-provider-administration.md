# P81 — controlled OIDC provider administration

## Scope

P81 adds a tenant-authorized administration lifecycle for the persistent OIDC provider registry introduced by P80. Provider administration is not a consequence of signing in. A caller must have an active Helixis membership in the requested active organization, the dedicated `organization.identity_providers.manage` permission on an active role, and recent MFA (within ten minutes) for every administration API call. The API, repository and database trigger each enforce the recent-MFA requirement. The database also rechecks membership, organization state, permission and tenant scope on every write.

The permission is included in the built-in organization owner and organization administrator role templates. Custom roles may receive it only through the existing granular role administration and delegation controls. Identity keys remain exact issuer plus subject; email and IdP group claims are not used for authorization.

## API

All routes are server-side, JSON-only and return `Cache-Control: no-store`. They require the existing Helixis session cookie, an active tenant membership and the dedicated provider-management permission. The read-only provider inventory does not require step-up MFA so an administrator can identify an enabled IdP for reauthentication; provider audit history and all mutations require recent MFA.

- `GET /api/organizations/{tenantId}/identity-providers` — list the tenant's providers. Does not reveal secret reference values.
- `GET /api/organizations/{tenantId}/identity-providers?historyFor={providerId}` — read up to 200 audit events for a provider.
- `POST /api/organizations/{tenantId}/identity-providers` — register a provider. Body: `{provider, rationale}`. Registration starts DISABLED at version 1.
- `POST /api/organizations/{tenantId}/identity-providers/{providerId}` — submit one of `update`, `request-enable`, `approve-enable` or `disable`, with `expectedVersion` and `rationale`. The update action also includes `provider`.

Provider metadata is validated by the same P80 registry contract. The callback URI must bind the path tenant and provider IDs. Only the approved environment-secret reference format is accepted; raw secret values are never accepted or returned by these APIs.

## Lifecycle and approvals

- Registration creates a DISABLED v1 record.
- A configuration or secret-reference change increments the version and forces DISABLED. It must be reviewed and enabled again.
- An enable request changes DISABLED to PENDING_APPROVAL and increments the version.
- A different active identity with the same tenant permission and fresh MFA must approve that exact pending version. Self-approval by the same issuer+subject is rejected.
- Disabling an enabled or pending provider is immediate and increments the version.
- Every insert/update produces an immutable event with the exact version, actor issuer+subject, optional membership ID, timestamp, rationale, and configuration snapshot. The snapshot contains only the secret reference, never its value.
- Optimistic version checks reject stale concurrent administration requests.

## Database and operational boundary

Migration `0031_oidc_provider_admin_lifecycle.sql` creates the audit ledger, adds the version and pending-approval state, and installs database-enforced tenant/member/permission checks and append-only auditing. Existing P80 provider rows are marked as migration baselines; the migration does not fabricate the original actor.

The institutional database administrator must review and provision the narrowly scoped runtime grants commented in the migration. The authentication runtime should not receive direct event-ledger write access. The write trigger writes audit events using its constrained SECURITY DEFINER function.

This work does not connect a live identity provider, store client secrets in PostgreSQL, add SAML, deploy the migration to an institution, or authorize institutional production activation. PostgreSQL CI uses disposable synthetic fixtures only. DBM-007 backup/PITR and recovery rehearsal remains a separate institutional deployment blocker.
