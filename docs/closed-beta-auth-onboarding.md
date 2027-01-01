# P100: Invitation-only authentication, onboarding and operational limits

The public portal describes the **closed synthetic beta** accurately. Public password registration is not offered. An institutionally approved identity authenticates through a configured OIDC provider, and an independently approved organization membership/facility/subject grant is required for protected capabilities. Sign-in allows an explicit organization/provider identifier pair supplied by an administrator, then relies on the existing enabled-registration server check; an invalid or incomplete institution selector cannot silently select the global IdP. No public provider directory or local password/MFA/recovery-code form is introduced.

## Request and invitation lifecycle

- A verified owner may submit an organization request for independent platform review. From this migration onwards, an exact normalized name/type request from the same verified issuer/subject reserves an opaque tenant identifier atomically with creation. A replay (including concurrent sends) returns that owner's existing status without re-creating membership, roles or review queue entries. Ownership changes or a mismatch fail closed. Different verified owners have separate keys. Existing legacy requests issued randomly before this migration remain owner-visible by identifier; do not guess, merge or delete them.
- The organization administrator issues a scoped, time-limited, single-use invitation bound to the recipient's verified email. Email delivery remains unconfigured. The administrator may explicitly copy an invitation packet to deliver through an approved private channel and hide the displayed token. The packet never puts a token in a URL. Lost/expired invitations must be revoked/reissued rather than recovered from storage. No automatic external email or hospital communication is enabled.
- Account password, email verification and MFA recovery belong to the institution's identity provider. The portal gives actionable guidance and never requests or logs secrets. Existing server permission/revocation boundaries are unchanged.

## Authenticated abuse control

Migration 0043 creates forced identity-RLS counters (one bounded row per verified issuer/subject digest and protected action) and an immutable owner/request-digest idempotency reservation. No IP, raw identity, email, bearer token or request payload is stored in either new table. Counter updates are atomic on the database clock and fail closed if the approved storage is unavailable.

| Protected operation | Fixed window |
| --- | --- |
| Organization request | 5 / 15 minutes |
| Invitation acceptance | 10 / 10 minutes |
| Organization-admin mutations using the common authenticated context | 40 / minute |
| Synthetic clinician review submissions, V1 and V2 | 30 / minute |

Identity-scoped quotas apply across sessions/tenants after authentication/same-origin checks (organization mutations also resolve membership first). HTTP 429 includes a conservative Retry-After; quota-storage failures return 503 instead of bypassing limits. The ordinary web role needs SELECT/INSERT/UPDATE on `public.helixis_beta_mutation_limits`, and SELECT/INSERT only on `public.helixis_beta_onboarding_keys`. No PUBLIC grants, table ownership, raw clinical privileges or RLS bypass. Operator retention and deletion of obsolete counters after approved policy are external operational decisions; keys are append-only.

These counters do **not** replace deployment ingress/IdP denial-of-service, distributed network throttling, external login brute-force, monitoring, incident response or recovery controls. Such controls require the approved hosting boundary, trusted proxy settings and identity provider. Existing independent governance remains in force. Apply only in the approved disposable synthetic staging environment until external release gates are met.

## Verification

Unit tests exercise scope separation, deterministic normalized request fingerprint, fail-closed quotas, correct 429 and no unauthorized handler writes. Disposable PostgreSQL integration exercises concurrent quota exhaustion and owner-scoped duplicate onboarding creation. The browser clinician journey uses the new limited runtime grants for the same invitation/lifecycle and review regression. Build, all CI, ordered migration and independent approval gates remain required before deployment.
