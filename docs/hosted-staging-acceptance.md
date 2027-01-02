# P104 — Hosted synthetic staging acceptance and DBA handoff

Irtiza owns the release and coordinates clinician evaluators. Target: **2027-01-10**;
launch remains conditional. The existing DBA-managed isolated PostgreSQL 16
server is the selected database model. Render is the selected application
host. Irtiza confirmed on January 2 that no access to the actual DBA server is currently available; continue disposable CI only. Subsequent P106 read-only inspection verified the intended workspace but found no services or Blueprint; actual project/environment, plan/region and spend ceiling are pending. See [P106 infrastructure decision](render-infrastructure-provisioning.md). Actual server identity, private connectivity, project/plan, gateway, test IdP and named approvers remain to be independently confirmed. No deployment or spend is authorized against an unverified database. This document
is an execution handoff, not a claim of hosted validation.

Before provisioning or deployment, complete the separate [P105 private Render project configuration review](render-project-validation.md), including the DBA-approved web target fingerprint. A manual snapshot does not establish actual provider configuration or release authorization.

## 1. DBA acceptance handoff (no secrets)

Give the named DBA the exact current green commit and
[dedicated staging profile](render-staging-database.md). From a clean checked-out
reviewed revision on an approved isolated operator machine with Node 24 LTS,
inject `HELIXIS_STAGING_DBA_DATABASE_URL` and CA file through the institutional
secret mechanism and perform the initial read-only plan:

```sh
npm ci --include=dev --no-audit --no-fund
npm run staging:database -- plan
```

Keep the full target confirmation (database name, internal endpoint/role,
database OID and cluster ID) in the institution's **private change record**.
Return only the following sanitized summary to the release owner. Do not share
connection strings, CA private keys, internal endpoints, raw SQL logs, role
passwords, admission identifiers or clinical/source data in chat or Git.

| Field | DBA return value |
|---|---|
| Non-sensitive environment alias | Pending |
| Exact reviewed commit | Pending |
| PostgreSQL major version and dedicated primary/verified TLS/true superuser checks | Pending |
| Manifest SHA-256 and applied / pending counts (45 entries at P104) | Pending |
| Exact target reviewed privately by authorized DBA | Pending |
| Isolated backup/restore/PITR completed, measured RTO/RPO and change window | Pending |
| Change approval reference and named accountable roles (private records) | Pending |
| Prepare/verify result, effective runtime/operator grants and expiry reviewed | Pending |

Only after completing preflight and the independent [DBM-007 recovery rehearsal](database-migration-recovery-runbook.md)
with actual target, backup/PITR and approved change window, create the separate
restricted logins as described in P103 and run the explicitly confirmed
`staging:database -- prepare` command. The plan is read-only; prepare applies
the migration and role DDL and issues the time-limited authorization marker.
Do not treat the plan itself as authority to prepare. If the database cannot
satisfy its dedicated-cluster, privilege or recovery constraints, halt and
identify a compatible isolated target; do not weaken the migration chain.

## 2. Infrastructure and release candidate handoff

- Approve Render workspace/project/region, private service and monthly cost
  ceiling before creating anything. The [example](../deploy/render-staging.example.yaml)
  is not a root Blueprint and is not automatically applied. Its illustrative
  plan is not an approved purchase.
- Render's [private networking](https://render.com/docs/private-network) is
  scoped to services in the same workspace/region. The existing DBA server may
  be outside that network. Confirm a supported, institution-approved private
  path from the application to that exact server, including DNS name matching
  the database TLS certificate, routing/firewall policy and private-only
  PostgreSQL ingress. An existing compatible same-region AWS VPC may use
  [Render Private Link](https://render.com/docs/private-link), subject to plan,
  network and cost approval. If the server is elsewhere, the infrastructure
  owner must design and approve an equivalent private connection. **Do not
  open PostgreSQL to the public internet** as a shortcut.
- The private application is not externally reachable on its own. Approve an
  identity-aware HTTPS gateway or an approved private network access path for
  the synthetic evaluators. Check the gateway and any direct backend addresses
  for inaccessible outside traffic; confirm trusted forwarded host/protocol
  handling and use the actual approved HTTPS origin for OIDC callback
  registrations. Independent security review is required before invitations.
- Select the exact immutable reviewed main commit with passing CI. Configure
  `HELIXIS_RELEASE_EXPECTED_COMMIT` to its entire 40-character SHA; the
  reviewed build checks it against the checkout (if available) and Render's
  provider-supplied `RENDER_GIT_COMMIT`. Render exposes the latter at build and
  runtime ([provider environment reference](https://render.com/docs/environment-variables)).
  No user-controlled override of the release build ID is admitted by the build
  entry point. The release marker contains only public source revision,
  migration manifest digest, scope and Node major version. It contains no
  secrets, URLs, or operational approvals. It is a build identity check, not
  a signed artifact attestation.
- Build command: `npm ci --include=dev --no-audit --no-fund && npm run staging:build`.
  Start command: `npm run staging:check-release && npm run staging:check-web && node .next/standalone/server.js`.
  The start gates reject a wrong release marker, runtime version, privileged
  database identities, incorrect TLS and unapproved role privileges. Use
  the reviewed app configuration/secret storage procedure. Deploy manually
  only after approval.
- In the release record, compare the provider deployment ID and commit,
  start gate output and actual hosted marker probe. Do not infer a successful
  deployment from the CI package marker alone. A gateway can replay a static
  marker; check the provider-observed running deployment and its logs too.
  P104 does not configure gateway, private link, external IdP, or spend.

## 3. Hosted HTTP probe (read-only, distinct vantage points)

Run only on the confirmed reviewed source checkout from **two approved
network vantage points**. Ordinary GitHub Actions runs are deliberately denied
by this CLI. The smoke suite uses only an isolated loopback TLS test;
it never writes hosted probe reports. Use the same canonical external HTTPS
origin, full candidate SHA and non-sensitive environment alias at both vantage
points. The probe never starts OIDC login, submits a review, passes cookies,
credentials or bearer tokens, follows a redirect, or stores HTTP content.

Configure:

| Environment variable | Value |
|---|---|
| `HELIXIS_RELEASE_EXPECTED_COMMIT` | exact approved full SHA |
| `HELIXIS_PROBE_ORIGIN` | canonical **approved** HTTPS origin, no path/query |
| `HELIXIS_PROBE_CONFIRM_ORIGIN` | the exact same origin |
| `HELIXIS_PROBE_CONFIRM` | `YES` |
| `HELIXIS_PROBE_ENVIRONMENT_REF` | non-sensitive alias, e.g. synthetic-beta-01 |
| `HELIXIS_PROBE_GATEWAY_LOGIN_ORIGIN` | optional exact distinct approved HTTPS gateway-login origin |

Use only an approved operator network context that permits **unauthenticated
app access from inside the private boundary**. Where the selected ingress
requires independent gateway authentication, the infrastructure owner must
provide a compliant controlled probe vantage or perform equivalent observed
checks; do not bypass the gateway or copy user cookies to the tool.

```sh
# Inside boundary, no Helixis session:
npm run staging:probe -- inside --output /private/new-inside-result.json
# Outside boundary, same origin/commit/alias:
npm run staging:probe -- outside --output /private/new-outside-result.json
# From the approved release-review machine, with the same configuration:
npm run staging:probe -- verify-pair /private/new-inside-result.json /private/new-outside-result.json
```

The inside sample checks the exact release marker, landing page, static CSS,
configured sign-in, protected dashboard/onboarding/invitation/clinical/encounter
redirects to the local sign-in and an unauthenticated API denial with no-store
and no-referrer. Outside verifies explicit 401/403 or a redirect to the exact
configured independent gateway login origin for each fixed route, including
the static release marker. The tool rejects recognizable application session
denials outside the gateway and never follows redirects; a timeout, DNS/TLS
failure or any unexpected status is **inconclusive or failed**, not evidence
of denial. An entirely unroutable private gateway needs independently observed
network policy evidence instead of a manufactured HTTP success.

Only aggregate, strictly bounded reports (no URLs, body, headers, credentials or
real data) are retained locally with exclusive creation and owner-only file
permissions. Origin SHA-256 binds reports to the same origin without recording
its clear text, but is not an anonymization guarantee for guessable hostnames.
Pair validation requires correct modes, environment, candidate, origin,
freshness (24 hours) and all fixed checks; it returns
`releaseDecision: NOT_ESTABLISHED` and cannot authenticate vantage points,
gateway configuration or human sign-off. Review gateway logs/route exposure,
the actual outside measurement source and deployed provider metadata with
the infrastructure reviewer. Store snapshots only in approved private records.

## 4. Hosted end-to-end and recovery acceptance record (unperformed)

The engineering acceptance checks in CI are not a substitute for these
real-host checks. Run only inside the approved private boundary with authorized
synthetic identities and P103 catalogue manifests. Do not use CI fixtures,
test issuer overrides or real patient information.

| Gate | Required observed evidence | Owner |
|---|---|---|
| A01 DB/role verification and recovery | Sanitized DBA plan/prepare/verify, actual approved backup/PITR/restore, measured RTO/RPO, deny wrong roles and restored copy admission | DBA + independent reviewer |
| A02 Deploy identity and ingress | Exact provider commit, start checks, inside/outside probe pair and gateway/direct-backend review | Infrastructure + security |
| A03 Real test IdP | Global and scoped login, callback TLS, MFA/step-up, session expiry/logout and denied unauthenticated routes | Identity owner |
| A04 Institutional flow | Verified owner application, independent approval, activation, invitation rejected for wrong email or expired/reused token | Platform and institution |
| A05 Case publication/assignment | Approved exact manifest and independently scoped 30 synthetic cases, wrong membership/facility/publication denied | Catalogue operator |
| A06 Evidence/review | Inspect all categories, proof/timing/coverage, submit review and correction proposal with recent MFA, verify history and prior proof unchanged | Clinical reviewer |
| A07 Revocation and incident | Revoke grant and invitation/session; confirm access stops; review alerts, outage response and migration-compatible rollback rehearsal | Security/operations |
| A08 Human usability | Observed [evaluation protocol](closed-beta-execution-packet.md), documented metrics, severity, remediation and retest; [P108 private worksheet](closed-beta-usability-record.md) supports observation summaries, not sign-off | Irtiza + clinical lead |
| A09 Release approval | Exact candidate CI evidence, provider deployment ID, issue disposition, independent safety/security and institutional approval, expiry/support | Named release approvers |

All fields are **pending**. Record timestamps, candidate, environment,
operator/reviewer and controlled evidence reference for each. The synthetic
pilot is not evidence of real-data safety or clinical effectiveness. No
real-patient data, prescribing, live connectors, chart changes or uncontrolled
public access are authorized. Any failed or unknown critical gate remains
a no-go; defer launch rather than waive required review.
