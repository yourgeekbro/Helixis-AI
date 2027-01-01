# P57 — Organization access lifecycle and administration APIs

## Scope

P57 extends the P56 PostgreSQL tenant authorization runtime with permission-checked invitation and membership administration endpoints, one-time invitation acceptance, membership and audit listings, active-session revocation, and an append-only tenant access event stream.

All APIs authenticate the person through the P55 server-resolved web session and then resolve the requested tenant membership from PostgreSQL. Route parameters are selectors only. Browser-supplied tenant IDs, role names, permissions, issuer/subject values and facility grants are never treated as authority.

## Endpoints

| Method and route | Permission / policy | Behavior |
|---|---|---|
| POST /api/organizations/{tenantId}/invitations | organization.members.manage, plus server-side role delegation and facility-scope revalidation | Creates a seven-day invitation, stores only its SHA-256 token digest and returns the bearer token once with no-store headers. Email delivery is explicitly not configured. |
| POST /api/organizations/{tenantId}/invitations/accept | Authenticated person; verified matching email required | Consumes an invitation atomically and creates the membership, role and facility grants. No existing tenant membership is assumed. |
| DELETE /api/organizations/{tenantId}/invitations/{invitationId} | organization.members.manage | Revokes a pending invitation. Accepted, expired, already-used and unknown invitations return distinct non-success results. |
| GET /api/organizations/{tenantId}/memberships | organization.members.manage | Returns a bounded, cursor-paginated membership list with issuer/subject references, status, role IDs and facility IDs. |
| PATCH /api/organizations/{tenantId}/memberships/{membershipId} | organization.members.manage | Performs SUSPEND or REVOKE. |
| GET /api/organizations/{tenantId}/access-events | organization.audit.read | Returns bounded, cursor-paginated access lifecycle events. |

Mutating routes require an exact Origin match with the configured canonical application origin and deny cross-site fetches. They require JSON content type where a request body is expected, bound request size, and return no-store responses. All routes fail closed when OIDC/session/database configuration is unavailable.

## Membership suspension and offboarding

The PostgreSQL repository re-resolves the actor's active membership and permissions inside the lifecycle transaction. It does not trust the access context passed from the route as the final authority.

Membership status changes:
- Allow only ACTIVE → SUSPENDED or ACTIVE → REVOKED.
- Deny self-suspension/self-revocation.
- Deny changes to the organization owner and any membership carrying the owner system role. Owner transfer is a separate policy and workflow.
- Update membership status and updated_at in the same transaction as access audit events.
- Revoke all active web sessions for the affected issuer + subject in that same transaction.
- Revoke pending invitations created by the offboarded person and audit each revocation.

Every later protected request still resolves current organization membership. Session revocation is an additional immediate invalidation layer, not a replacement for authorization re-resolution.

Invitation revocation and acceptance both lock the invitation record. The first committed state transition wins; a revoked invitation cannot subsequently create a membership. Offboarding a person also invalidates that person's still-pending invitations.

## Access event ledger

Migration db/migrations/0010_organization_access_lifecycle.sql adds helixis_organization_access_events. The table records:
- INVITATION_CREATED
- INVITATION_ACCEPTED
- INVITATION_REVOKED
- MEMBERSHIP_SUSPENDED
- MEMBERSHIP_REVOKED

Each event stores the tenant, event ID, actor membership and issuer/subject, target membership or invitation, and occurrence time. The table has forced tenant RLS, an immutable update/delete trigger and runtime SELECT/INSERT privileges only. It is an append-only database audit stream; it is not presented as a cryptographically signed or externally anchored tamper-proof ledger.

## Least-privilege database changes

Apply migration 0010 after 0008 and 0009. Extend the dedicated server runtime role with:
- UPDATE (status, updated_at) on helixis_organization_memberships only;
- UPDATE (status) on helixis_organization_invitations;
- SELECT, INSERT on helixis_organization_access_events;
- Existing P55 SELECT/INSERT and column-level UPDATE (revoked_at) on helixis_web_sessions.

Do not grant broad table UPDATE, DELETE, TRUNCATE, table ownership, superuser or BYPASSRLS. Keep the identity runtime role separate from migration/administration credentials.

## Validation

The PostgreSQL integration suite now verifies:
- invitation-created and invitation-accepted audit events;
- organization administrator invitation delegation restricted by own facility scope;
- pending invitations issued by a suspended member are automatically revoked;
- revoked invitation tokens cannot be accepted;
- membership suspension revokes active sessions in the same transaction;
- membership revocation, self-change denial, owner protection and unauthorized actor denial;
- audit event pagination and absence of runtime UPDATE/DELETE privileges on the audit table;
- existing forced tenant RLS, membership/facility scope and integration/clinical separation.

All integration fixtures are synthetic.

## Limitations and deployment gates

- Migration 0010 is CI-tested but has not been applied to a deployed database. The actual role grants are not provisioned.
- No production OIDC issuer, client registration or deployment secrets are selected/configured.
- P58 adds the initial organization administrator console and invitation listing. P59 adds authorized facility creation, facility suspension/reactivation and membership facility-scope changes. Invitation email delivery, resend, recipient-facing acceptance UX, custom roles and owner transfer remain future work.
- The current organization, Integration Console and Clinical Workspace pages remain safe placeholders; these APIs manage access metadata only.
- This milestone does not enable patient data, live EHR/HIS integration, chart writes, clinical recommendations or autonomous clinical decisions.
- Institutional review, deployment verification, retention policy, operational alerting, backups and recovery remain required.


## P59 facility and membership scope controls

Migration 0011 extends the append-only event table with facility targets. Facility creation, suspension, reactivation and membership facility grant changes are emitted as explicit audit events. Runtime facility status updates are column-scoped; membership facility deletion is separately granted; both tables retain tenant RLS. Facility scope changes require both member- and facility-management permissions and are constrained to the acting administrator's own facility grants. Suspended facilities retain membership grant history but fail facility-scoped authorization. See `docs/facility-administration-scope-management.md`.

## Recipient-facing invitation acceptance (2027-01-01)

The dashboard links to authenticated `/accept-invitation`. The form requires a verified identity, the organization identifier and the existing 43-character one-time bearer token; it submits via same-origin JSON POST and clears the password input before the request. No token in a URL, local storage, browser persistence designed by the application, or server response. Native form fallback uses POST, never GET. The existing atomic verified-email, issuer/subject, role, facility, organization-state and replay protections are unchanged. The API now bounds actual streamed UTF-8 JSON bytes (including missing or false Content-Length), rejects unsupported media type and unexpected fields. Errors are generic or fixed codes; no raw token or credential is displayed. No email delivery, self-registration, provider-specific flow or clinical activation.
