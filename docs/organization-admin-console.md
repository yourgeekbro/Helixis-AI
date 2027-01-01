# P58 — Organization Administrator Console

## Scope

P58 replaces the placeholder organization workspace at /organizations/{tenantId} with an authenticated organization access console built on the P56 tenant directory and P57 lifecycle APIs.

The page first resolves the signed-in person's current membership and active roles on the server. The tenant ID in the path is only a selector; it does not grant access. An organization that is missing, pending review, suspended or closed is not rendered as an active workspace.

## Console sections

### People and invitations

Visible only when the resolved membership has organization.members.manage.

- Displays the current bounded membership directory, status, assigned role IDs and facility grants.
- The server marks the owner using the organization's owner identity and/or the owner system role. The current person's own membership is also identified in the UI.
- The console does not offer self-suspension, self-revocation or owner removal actions. The P57 API independently enforces those restrictions.
- Allows an invitation to be created only when the membership also has organization.roles.manage, matching the P57 invitation service's server-side delegation checks.
- Role options are the fixed P56 system-managed templates. No custom permission arrays or client-defined roles are accepted.
- Facility choices are filtered on the server to active facilities already assigned to the inviting person's membership. The UI cannot grant a facility outside that scope.
- Displays pending/accepted/revoked/expired invitation status. Pending invitations can be revoked through the P57 endpoint.

### Access history

Visible only when the resolved membership has organization.audit.read. It displays the first bounded page of lifecycle events: invitations created/accepted/revoked and memberships suspended/revoked. Refresh reloads current server state.

## Invitation token handling

The P57 creation endpoint returns the bearer token once. The console displays it only in the just-created response state and provides an explicit copy action. The token is not persisted by the browser, included in invitation listings, or re-fetched after navigation/reload. Invitation email delivery is not configured; administrators must securely deliver the one-time token out of band. The acceptance endpoint is now connected to the separate authenticated /accept-invitation page; automated email delivery remains unconfigured. Administrators securely share the identifier and token separately from any public link.

## Authorization and data handling

- Page rendering requires a valid P55 server session and successful P56 resolveOrganizationAccess.
- Member, invitation and access-event requests use the P57 same-origin HTTP APIs. The APIs independently resolve the session, tenant membership and relevant permission on every request.
- The browser never submits trusted issuer/subject identity, role permissions, tenant authorization claims or an alternate facility scope.
- Administrative pages show only organization control-plane metadata. They do not access patient, encounter or clinical evidence records.
- The member and invitation views load a bounded first page (up to 100 records); the access history loads up to 50 events. Server APIs support cursor pagination; next-page controls are not included in this initial console.
- The access history is the database append-only audit stream described in P57, not a cryptographically signed or externally anchored ledger.

## Validation

The PostgreSQL integration test covers organization overview loading, facility metadata, invitation listing without token-digest disclosure, and accurate owner identification in the membership listing. Full repository CI remains the release validation gate.

## Limitations

- Migration 0010 and P56/P57 database grants are CI-tested but not applied to a deployed database.
- No institutional identity provider or email-delivery provider has been selected or configured.
- This console does not provide organization creation/approval, facility creation, facility reassignment, owner transfer, role editing, account recovery, self-registration, membership reactivation, or invitation resend.
- No clinical endpoint, patient data, EHR/HIS connection, chart write, clinical recommendation or autonomous clinical decision is enabled.
- Institutional approval, production deployment review, operational monitoring, retention, backup and recovery remain separate release gates.
