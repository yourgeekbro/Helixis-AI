# P105 — Private Render staging configuration review

This is deployment preparation for the January 10, 2027 **synthetic-only**
closed beta. The intended workspace is now verified; there is no existing service or Blueprint. The actual project/environment, approved plan/region, service and private DB target are not yet established. See [P106 infrastructure plan](render-infrastructure-provisioning.md). Do not create, deploy, resize, or expose any
service, apply migrations or publish cases on the basis of this document.
The existing DBA-managed server is not accessible; continue disposable CI only.

## Dashboard review (read-only)

The infrastructure owner should inspect the exact approved workspace,
project/environment, service ID, region and plan in the Render dashboard.
Record the real identifiers, budget approval and reviewer/change reference
in the institution's **private** change record (not Git, CI or chat).
Compare the actual configuration against
[the proposed private service profile](../deploy/render-staging.example.yaml)
and [Render private services](https://render.com/docs/private-services),
[Blueprint reference](https://render.com/docs/blueprint-spec),
[system environment metadata](https://render.com/docs/environment-variables),
and [Node versions](https://render.com/docs/node-version).

| Review item | Exact required observation |
|---|---|
| Workspace/project/environment | The already approved isolated synthetic staging project, correct service, owner and reviewer. |
| Region/plan/budget | Independent approval for actual region, private network and plan/cost ceiling; example 2 GB plan is illustrative only. |
| Service | Private Service (provider type `pserv`), native Node, single instance, no public endpoint or custom domain. |
| Git | Connected `yourgeekbro/Helixis-AI`, branch `main`, auto-deploy **off**, no pull-request/service or environment previews. |
| Build | `npm ci --include=dev --no-audit --no-fund && npm run staging:build` |
| Start | `npm run staging:check-release && npm run staging:check-web && node .next/standalone/server.js` |
| Pre-deploy | Empty; never run migrations, seed, DBA or catalogue commands in Render. |
| Runtime | `NODE_VERSION=24`, `NODE_ENV=production`, `HOSTNAME=0.0.0.0`; provider PORT and provider metadata are not overridden. |
| Configuration | Inventory custom environment **names only**, including attached groups; compare the example; no unreviewed keys, privileged credentials, SAML, integration console, CI/preview or TLS-bypass overrides. |
| CA / OIDC | The approved CA secret file path matches the database URL; independently review HTTPS gateway origin, real approved test IdP, exact callback, MFA, client-secret-basic and key custody. Never copy secret values or raw dashboard export. |
| Exact revision / service | Compare configured expected commit and service ID with separately recorded approved green Git SHA and actual private service ID; they must match. |

Do not set Render's system metadata manually. At build/start the application
requires the provider's `RENDER=true`, `RENDER_SERVICE_TYPE=pserv`,
`RENDER_GIT_REPO_SLUG`, `RENDER_GIT_BRANCH=main`, `IS_PULL_REQUEST=false`,
empty/unset public URL/hostname, and service ID equal to configured
`HELIXIS_RENDER_EXPECTED_SERVICE_ID`. The existing exact commit and package
checks still apply. Local disposable CI requires no fabricated Render
metadata. These checks prevent common misconfiguration; provider
environment data is not a cryptographic attestation.

## Manual configuration snapshot

On a private review machine, copy
[the blank template](../deploy/render-project-review.template.json)
to a private file (do not commit completed snapshots). Mark booleans true **only**
after observing and independently comparing the relevant setting or approval,
false when it is wrong and null when not inspected. Set `observedAt` as an
actual UTC ISO timestamp with milliseconds; reviews are fresh for 24 hours.
Actual/configured and separately approved service IDs and full commit SHAs
are non-secret identifiers but must remain in the private record. Use a list
of **custom/inherited variable names only**, never their values; null if
unknown. The example requires confidential OIDC client authentication.
Do not include workspace names, private hostnames, URLs, passwords, tokens,
certificates, identities, screenshots or raw platform export.

```sh
npm run staging:render-review -- /private/render-project-review.json
```

The checker outputs only check IDs and PASS/FAIL/UNKNOWN, never input
values. It exits nonzero for unknown/failed configuration or external gate.
A manual configuration match is separate from the independently reported DBA,
private connectivity, gateway, identity, recovery and release review gates.
Even an all-pass snapshot reports `NOT_AUTHORIZED_BY_THIS_TOOL`: manual
observations are not authenticated live API evidence or a release sign-off.
The unfilled template is intentionally blocked.

## DBA web target binding (pending actual access)

For a route inaccessible off-host, the [P106 DBA expected web fingerprint](render-infrastructure-provisioning.md#4-dba-expected-web-fingerprint-before-the-first-application-start) provides a read-only projection from an independently verified DBA target; it explicitly does not establish actual connectivity.

Once the DBA completes approved P103/P104 preparation and verification,
use the approved **restricted web role only**, with the exact runtime
DNS hostname, port, URL TLS settings and CA file, plus the approved OIDC
configuration on the private review machine. Do not set Render provider
metadata or expected service ID on that off-host machine. Run:

```sh
npm run staging:check-web -- plan
```

This opens a read-only transaction, checks actual PostgreSQL 16 primary,
verified TLS, dedicated database and web-role grants, and emits the observed
target and SHA-256 fingerprint. Keep that output private. The DBA must
compare the actual database name, observed server address and port, database
OID, role and CA/hostname with the previously verified DBA plan and cluster.
The fingerprint covers those visible target fields and approved connection
hostname/port and CA bytes, not the password or privileged cluster identifier;
it is not a cryptographic proof of cluster identity or an admission marker.
Only after independent approval configure
`HELIXIS_STAGING_WEB_TARGET_SHA256` from the exact reviewed result in Render.
The startup gate recomputes the fingerprint and rejects a missing or changed
target without printing the target or credentials. Changes in CA, DNS/endpoint,
server address, database OID or target require an independent DBA review and
new fingerprint; do not silently bypass this check.

Follow [DBA handoff](render-staging-database.md) and
[hosted validation](hosted-staging-acceptance.md) before starting a service
or releasing invitations. Private reachability from Render to the existing
DBA server and an authenticated HTTPS access gateway must actually be proven
by infrastructure/security reviewers. No public database ingress or
replacement of the dedicated PostgreSQL design is approved. Hosted clinician
journeys, recovery and human usability remain unperformed.
