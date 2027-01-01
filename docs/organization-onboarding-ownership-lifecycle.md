# P61 — Organization Onboarding, Verification and Ownership Lifecycle

## Organization onboarding state

Organization creation requires an authenticated, email-verified personal identity. It creates the organization in `PENDING_REVIEW` and creates its initial owner membership atomically. A pending organization is not an active tenant: normal organization access resolution rejects every member until a platform reviewer approves it.

The owner membership and role templates are created at submission so the organization has a stable owner record, but the membership does not authorize access while the organization remains pending.

## Platform review authority

Platform review is separate from tenant organization roles. A platform operator is identified by the exact OIDC issuer + subject pair in `helixis_platform_operators`. There is no self-service route for adding operators. Provisioning and suspension are DBA-controlled operations outside the web application.

The platform review console calls server APIs that independently check the operator allowlist. Organization administrators and owners cannot review their own organization by virtue of tenant permissions. The review queue is a small platform-only projection because tenant RLS deliberately prevents global reads from the tenant organization table.

- `GET /api/platform/organizations/review-queue`
- `POST /api/platform/organizations/{tenantId}/review`

A reviewer must provide a rationale. Approval transitions `PENDING_REVIEW → ACTIVE`; rejection transitions `PENDING_REVIEW → CLOSED` and records `REJECTED` as the review decision. Both decisions are single-use and append to a separate immutable platform review event table. Rejected organizations cannot be activated through the organization lifecycle API.

## Ownership transfer

Ownership transfer is a two-party workflow:

1. The currently recorded owner requests transfer to an existing active member.
2. The target member signs in with their own personal identity and explicitly accepts within 72 hours.
3. The transaction locks the organization, request and relevant memberships, rechecks the current owner and target identity, and changes ownership atomically.
4. The previous owner loses the owner role and receives the organization-administrator system role; other previous-owner roles and facility grants are retained.
5. The new owner receives only the owner system role; their facility grants are not implicitly expanded or replaced.

A pending request is unique per organization. Expired requests are closed before another request can be created. A stale request cannot transfer ownership after the recorded owner changes or the target membership becomes inactive.

- `GET/POST /api/organizations/{tenantId}/ownership-transfers`
- `POST /api/organizations/{tenantId}/ownership-transfers/{transferId}/accept`

The tenant append-only access event stream records request and acceptance events. No bearer transfer token is issued: acceptance is bound to the target's authenticated OIDC identity and exact membership.

## Database and audit boundaries

Migration `0013_organization_onboarding_ownership.sql` adds review metadata, platform operator allowlist, platform review queue projection, append-only platform review events and tenant-RLS ownership-transfer requests. The existing tenant access event checks are extended with ownership transfer event types.

Runtime grants are documented narrowly:
- platform operator allowlist: SELECT only;
- platform review queue: SELECT/INSERT/DELETE;
- platform review events: SELECT/INSERT only;
- organization review/owner columns: column-level UPDATE only;
- ownership transfer requests: SELECT/INSERT and UPDATE of status/resolution time only.

The platform review queue and platform event ledger are global control-plane tables rather than tenant-scoped clinical data. Their APIs require a separately provisioned platform operator identity. The platform review event table has an immutable update/delete trigger.

## Validation and limits

The PostgreSQL integration suite uses synthetic organizations and identities and exercises pending-access denial, unauthorized platform queue denial, approval, rejection, duplicate review rejection, owner transfer request and acceptance, role replacement, and append-only ownership events.

Migration 0013 and its runtime grants are CI-only until institution-approved DBA provisioning and production database migration. The platform operator allowlist is empty unless explicitly provisioned out of band. No live patient data, EHR/HIS integration, clinical API, chart write, medical advice or autonomous clinical decision capability is enabled.

## Authenticated request and status portal (2027-01-01)

- `/organization-onboarding` renders only after a verified web session; a verified email is required for submission. `POST /api/organizations` accepts only name and type. The server generates a UUID tenant identifier, assigns the existing owner template, and atomically creates the pending organization, review-queue record and owner membership through the existing repository. It cannot submit an active status, arbitrary owner, permissions, or platform review decision.
- `GET /api/organizations/{tenantId}/onboarding-status` returns only the tenant identifier, name, type and current status when the exact signed-in issuer/subject is the current owner with active membership. The tenant-scoped SQL query does not require the organization to be active, but does not grant administrative access. Unknown and non-owned identifiers return the same 404. Keep the identifier to check status; pending organizations are deliberately not included in the active directory.
- Review and approval still require the separately governed platform-review workflow. No new database grants, migration, institutional identity-provider configuration or activation. No automatic evidence verification or email delivery. Duplicate requests are not automatically deduplicated; unclear submissions should be investigated before retrying. Deployment must provide approved rate limiting and operational controls before exposing self-service onboarding publicly.
