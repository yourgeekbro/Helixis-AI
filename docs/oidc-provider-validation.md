# P83 — OIDC provider metadata validation

## Purpose

The organization identity-provider console includes a **Check OIDC metadata** action. It performs a read-only preflight against the exact issuer URL already stored for a tenant/provider registration. The registration may be DISABLED, PENDING_APPROVAL or ENABLED.

## Authorization and version binding

The endpoint is:

`POST /api/organizations/{tenantId}/identity-providers/{providerId}/validate`

The caller must have a current Helixis personal session, active membership in the requested active organization, the `organization.identity_providers.manage` permission and recent MFA. The request contains only `expectedVersion`. The server loads the issuer, client configuration and secret reference from the exact tenant/provider database record; it does not accept an issuer or discovery URL from the browser.

The provider version is checked before and after discovery. If the registration changes during the check, the result is discarded with a version conflict. Validation does not change status, version, configuration or the append-only administration ledger.

## Checks performed

- Exact discovery issuer match.
- HTTPS authorization, token and JSON Web Key Set endpoints, without endpoint user-info or fragments.
- Authorization Code response support and, when the metadata lists grant types, Authorization Code grant support.
- At least one ID-token signing algorithm shared by the provider metadata and the registration allowlist.
- The registered token-endpoint client-authentication method. OIDC's default of `client_secret_basic` is used only when the metadata omits the optional method list.
- PKCE S256 capability. An explicit list that omits S256 is an issue. If the optional metadata field is absent, the check emits a warning instead of rejecting the provider; Helixis still sends S256 in every authorization request.

The discovery request and subsequent OIDC HTTP calls use an eight-second timeout, reject redirects and non-HTTPS targets, and enforce a one-megabyte response-body limit. P84 also resolves each request hostname, rejects the request if any DNS answer is not a public unicast address, and pins the selected public address into the HTTPS connection so a DNS change cannot redirect the connection to a private address. Request bodies use identity encoding to keep response-size accounting unambiguous. Institution deployment egress rules must still constrain which networks the application can reach; application checks are defense in depth, not a substitute for network segmentation.

## What this does not prove

This is a metadata-compatibility check, not a live sign-in test. It does not exchange an authorization code, verify that the client secret is accepted, validate a real user, create a session, test MFA claims, enable the provider or bypass the independent approval requirement. The referenced confidential-client secret must be available to the server for runtime configuration, but its value is never returned or displayed.

A successful result means the metadata is compatible with Helixis's configured OIDC flow. An institution must still register the exact callback URL, verify the client registration and secret through its identity-provider administration process, complete a controlled test sign-in, review the observed identity and MFA claims, and authorize enablement through the existing two-person process.

A successful personal sign-in still does not create tenant membership, facility scope, roles, product grants or clinical access. No clinical data or institutional database is used by this diagnostic.
