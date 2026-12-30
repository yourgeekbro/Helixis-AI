# P59 — Facility administration and membership scope management

## Scope

P59 adds authorized facility creation, facility suspension/reactivation, membership facility-grant changes and append-only access events. These are organization control-plane operations only; they do not create, read or modify clinical records.

## Authorization model

Every mutation resolves the person's session, active organization membership and permissions server-side. The PostgreSQL repository independently re-resolves the actor's membership, organization state, active roles/permissions and facility grants inside the transaction that performs the mutation.

- Facility creation requires `organization.facilities.manage`. The new facility is assigned to the creator's membership in the same transaction.
- Facility suspension/reactivation requires `organization.facilities.manage`; the target facility must already be assigned to the actor's own membership.
- Membership facility changes require both `organization.members.manage` and `organization.facilities.manage`. The actor may add or remove only facilities assigned to their own membership.
- The acting member and organization owner/owner-role membership cannot be changed through the membership-scope endpoint.
- Facility additions require ACTIVE facility records. Removals can remove grants even when the facility is suspended.
- Delta semantics preserve target membership grants that are outside the actor's facility scope.
- CLOSED is terminal. P59 supports ACTIVE → SUSPENDED and SUSPENDED → ACTIVE only.

## Effective access behavior

Membership facility grants are retained while a facility is suspended. This preserves assignment history and makes authorized reactivation reversible. Facility-scoped access resolution checks the current facility status; a suspended or closed facility is denied even when a membership grant remains stored.

Suspending a facility does not revoke the person's entire Helixis session or unrelated facility grants. Access remains evaluated independently for each requested tenant and facility. Reassigning membership scope changes only the requested facility grants and does not change the member's roles or unrelated tenants.

## API

| Method | Route | Permission | Behavior |
|---|---|---|---|
| POST | `/api/organizations/{tenantId}/facilities` | `organization.facilities.manage` | Creates a facility; server generates its ID and grants it to the creator. |
| PATCH | `/api/organizations/{tenantId}/facilities/{facilityId}` | `organization.facilities.manage` | Suspends or reactivates a facility within actor scope. |
| PATCH | `/api/organizations/{tenantId}/memberships/{membershipId}/facilities` | `organization.members.manage` + `organization.facilities.manage` | Applies bounded `grantFacilityIds` and `revokeFacilityIds` deltas. |

Mutations require the configured canonical Origin, deny cross-site fetches, require JSON, enforce request-size and input bounds and return `Cache-Control: no-store`. Browser-supplied actor identity, role claims, permission claims or facility grants are never authoritative. Membership and invitation list responses also filter facility IDs to the requesting administrator's own facility grants. The repository continues to preserve any target grants outside that scope when applying deltas.

## Audit and database controls

Migration `0011_facility_scope_administration.sql` extends `helixis_organization_access_events` with a facility target and these event types:

- `FACILITY_CREATED`
- `FACILITY_SUSPENDED`
- `FACILITY_REACTIVATED`
- `MEMBERSHIP_FACILITIES_CHANGED`

Membership scope events store only the facility IDs actually added or removed. Facility status events store previous and next status. The migration retains forced tenant RLS and the existing immutable update/delete trigger. Existing invitation-acceptance events continue to carry both the invitation target and the newly created membership target.

The dedicated runtime role requires only `UPDATE (status, updated_at)` on `helixis_organization_facilities` and `DELETE` on `helixis_membership_facilities`, in addition to existing scoped SELECT/INSERT and audit SELECT/INSERT grants. Do not grant broad facility UPDATE, broad membership UPDATE, audit mutation, TRUNCATE, ownership, superuser or BYPASSRLS.

The audit stream is append-only at the database level but is not cryptographically anchored or externally immutable.

## Validation and limitations

The PostgreSQL integration suite uses synthetic organizations and identities. It covers facility creation and its audit event, out-of-scope manager denial, non-manager denial, membership facility reassignment, suspended-facility access denial despite a retained grant, reactivation, audit event payloads and the restricted runtime privileges.

Migration 0011 and the additional runtime grants are CI-tested only; they have not been applied to deployed infrastructure. No production identity provider, EHR/HIS connection, live patient data, clinical endpoint, chart-write capability or autonomous clinical decision capability is enabled.
