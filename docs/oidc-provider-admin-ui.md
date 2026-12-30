# P82 — OIDC provider administration interface and onboarding

## Organization console

The provider administration section appears in `/organizations/{tenantId}` only when the server-resolved organization access context contains `organization.identity_providers.manage`. The console does not infer permission from the user's personal sign-in, email address or identity-provider group claims.

The section supports:
- Register a provider using its issuer URL, client ID, scopes, signing algorithm, authentication age and client authentication method.
- Generate the exact Helixis callback URL for the requested tenant and provider ID.
- Record only an approved `env:HELIXIS_OIDC_PROVIDER_SECRET_...` reference. Raw client-secret values are never accepted or displayed.
- Review provider status, version, redirect URI and non-secret configuration metadata.
- Update configuration using optimistic versioning. Blank secret-reference input preserves the existing write-only reference; switching to public-client authentication clears it. Any configuration change disables the provider and requires a new approval cycle.
- Request enablement, independently approve the pending version, or immediately disable an enabled/pending provider.
- Read append-only provider administration history including actor, version, timestamp and rationale.

## MFA and read boundaries

The read-only provider inventory requires a valid personal session, active tenant membership, active organization and the dedicated provider-management permission. It does not require fresh MFA, allowing administrators to identify an enabled IdP to use for step-up.

Provider audit history and every write action require a recent (ten-minute) MFA assertion. The assertion must be derived from the verified OIDC identity-token claims and an AMR value accepted by the server configuration. The UI offers the configured sign-in flow and enabled tenant providers in a separate browser tab. After reauthentication, the administrator returns to the organization console and refreshes.

The API, repository and database trigger remain authoritative. UI gating is usability only. A distinct issuer+subject identity must approve an enable request; self-approval remains rejected by the server and database.

## Onboarding and operational limitations

The callback shown in the form is:

`{appOrigin}/api/auth/oidc/callback/{tenantId}/{providerId}`

Register that exact URI with the external identity provider. Use its exact HTTPS issuer URL, client ID and allowed scopes. For confidential clients, provision the referenced environment variable in the Helixis server environment through the institution's approved secret-handling process. The reference itself is persisted; the secret value is not.

The P83 Check OIDC metadata action performs a bounded discovery-only check against the issuer already stored for the exact tenant/provider record. It checks issuer matching, HTTPS authorization/token/JWKS endpoints, Authorization Code support, signing-algorithm overlap and the configured token-endpoint authentication method. If the optional PKCE capability field is absent, it reports a warning; if the field is present but does not include S256, it reports an issue. The runtime always sends PKCE S256. This action does not exchange tokens, verify that the client credential is accepted, complete an end-user sign-in, change provider status or bypass two-person approval.

The check requires recent MFA and is bound to the current provider version. It follows only the registered issuer and metadata endpoints, rejects redirects and non-HTTPS requests, applies an eight-second request timeout and a one-megabyte response limit. Deployment egress policy must restrict which networks the application can reach. The check does not create environment variables, provision an IdP application, configure SAML, or activate a provider automatically. A provider is registered DISABLED and activation remains a two-person action.

The UI does not change the institutional deployment boundary. Migration 0031 is not applied to any institutional database by this work. DBM-007 institution-led backup/PITR restore and recovery rehearsal remains pending.
