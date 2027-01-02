# P103 — Dedicated beta database and private Render deployment preparation

## Supported profile and limits

The original migration manifest is unchanged. It includes PostgreSQL global
executor-role hardening, SECURITY DEFINER ownership transfers and verification.
An ordinary managed PostgreSQL administrator cannot be assumed to be a
superuser. The supported synthetic beta profile is a **dedicated PostgreSQL
16 primary cluster**, separate from any existing clinical/production database,
with separately approved true superuser DBA access (never web runtime).
The database must be named `helixis_synthetic_beta_<id>` (lowercase ASCII
letters, digits and underscores, 1–24 character suffix). Only this database
and ordinary PostgreSQL maintenance/template databases are permitted. Naming
and checks do not independently establish isolation; confirm infrastructure,
private network, key custody, backups, access policy and approval out of band.

Irtiza selected the existing DBA-managed isolated PostgreSQL 16 server for the beta and requested private Render service preparation only. Confirm the actual instance, database and private connectivity with the DBA; verify backups, PITR and restore plan. Read-only P106 workspace inspection found no project services, Blueprint or environment groups on its Hobby plan; actual project, approved spend and ingress remain pending. See [P106 infrastructure plan](render-infrastructure-provisioning.md). No paid service, database, secret, public endpoint or gateway has been created.

## DBA-controlled preparation

Use the exact green repository revision and a dedicated private operator
environment with Node.js 24 LTS, PostgreSQL connectivity and an approved CA certificate
matching the server hostname. Set secrets only through the approved secret
manager; never provide them in this repository, build command, chat or logs.
The two separate roles must be created by an authorized DBA (passwords assigned
via secret store, not the SQL below):

```sql
CREATE ROLE helixis_beta_web LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE helixis_beta_catalogue_operator LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
```

No role memberships, ownership, per-role settings or schema/database CREATE
privileges are permitted. Do not adopt roles from another deployment.
Configure TLS with trusted CA and SAN matching the database hostname, private
database ingress, password auth and separate rotated credentials.

1. Set `HELIXIS_STAGING_DBA_DATABASE_URL` (ordinary PostgreSQL URL without query
   parameters), and `HELIXIS_STAGING_DATABASE_CA_FILE` to the approved CA path.
   Run `npm run staging:database -- plan`. It connects with verified TLS,
   verifies the primary PostgreSQL 16 profile, exact database, session/effective
   role, true superuser, no additional application database, migration history
   and no unledgered application objects on first run. It returns exact
   target including database OID, cluster identifier and schema manifest
   digest without credentials. It runs no migration or role grant SQL.
2. With the named DBA's approval, backup/recovery readiness and change reference,
   set `HELIXIS_STAGING_CONFIRM_TARGET` to the exact plan target,
   `HELIXIS_STAGING_CONFIRM_APPLY=YES`, a new UUIDv4
   `HELIXIS_STAGING_ADMISSION_ID`, UTC ISO
   `HELIXIS_STAGING_ADMISSION_EXPIRES_AT` (maximum 30 days), and a non-sensitive
   `HELIXIS_STAGING_CHANGE_REF`. Run `npm run staging:database -- prepare`.
   It calls the *unchanged* ordered migration runner with its exact target
   confirmation; verifies schema, immutable ledger and security invariants;
   transactionally installs the two explicit role grant profiles and a
   DBA-owned admission marker tied to the database, cluster, manifest and
   approved expiry. It rejects extra effective public-table or column
   privileges, grants with grant option, unexpected SECURITY DEFINER access,
   role membership or ownership. The marker is read-only for the operator and
   inaccessible to web runtime. Repeated identical approval is idempotent.
   A migration error is still forward-only; earlier committed migrations may
   remain and must be reconciled by the DBA. Preparation is not a release sign-off.
3. Bootstrap approved synthetic identity-provider registrations and initial
   platform operators using existing independent governance procedures. No
   simulated issuer, seeded platform identity or real patient data is admitted
   by these commands. Test identities must belong to the approved test IdP.
4. Perform DBM-007, including approved PostgreSQL backup/PITR, restoration into a
   distinct target, duration and recovery measurements, and post-migration
   invariant verification. A restored copy must not automatically receive
   admission; have the DBA independently confirm and re-admit an isolated
   target with new approval. Never copy a persistent DB to GitHub Actions.

## Catalogue admission and explicit operator manifests

The original `synthetic:catalogue` remains loopback-only and unchanged.
For the dedicated synthetic beta use a separate private operator login and
the new `staging:catalogue` command. No DBA credentials on the operator runner.
Configure `HELIXIS_STAGING_OPERATOR_DATABASE_URL` without query parameters,
the approved CA file and DBA-issued `HELIXIS_STAGING_ADMISSION_ID`. Only the
restricted operator role receives the marker read grant. Existing bounded
manifest format, case codes, synthetic subject references, independent grants,
grant expiry and immutable events remain unchanged.

```sh
npm run staging:catalogue -- plan --manifest /private/approved-manifest.json
```

Review the exact target, SHA-256 digest of the actual manifest file and
operation count. Set `HELIXIS_STAGING_OPERATOR_CONFIRM_TARGET`,
`HELIXIS_STAGING_OPERATOR_CONFIRM_MANIFEST_SHA256` and
`HELIXIS_STAGING_OPERATOR_CONFIRM_APPLY=YES` from the actual reviewed plan,
then run:

```sh
npm run staging:catalogue -- apply --manifest /private/approved-manifest.json
```

The command revalidates verified TLS, current session user, database name and
OID, role privilege profile, DBA-owned active marker, expiry, current checked-out
migration digest and explicit manifest/target confirmation **inside the same
transaction** as publication and assignment. It applies at most 90 explicit
operations atomically via the existing provisioner. Each PUBLISH, ASSIGN or
REVOKE requires exact case and facility scope; no automatic grant, arbitrary
record ingestion, live clinical access or deletion is added. Output is only
aggregate operation count and approved target/digest; do not store manifests in
source control. A privileged DBA must handle revocation of admission under the
same advisory transaction lock:

```sql
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('helixis:beta:staging-admission:v1',0));
UPDATE helixis_beta_staging_control.admission SET active=false WHERE singleton;
COMMIT;
```

This stops further catalogue commands; it does not itself revoke clinician
case grants or sessions. Use independent incident procedures for those.
An expired/revoked, changed, restored or migration-drifted admission must not
be silently renewed. Obtain a new approved target/expiry and independently
reviewed DBA re-admission procedure. Do not edit the marker as the operator.

## Render application handoff

First complete the [P105 Render configuration review and private web target binding](render-project-validation.md). The startup gate additionally requires the DBA-reviewed web target fingerprint and exact private Render service identity.

[Private service example](../deploy/render-staging.example.yaml) is deliberately
not the root Blueprint and is not auto-applied. Before provisioning, approve
the project, plan, region, private network, validated DB target, spend ceiling
and an approved gateway capable of authenticated HTTPS evaluator access.
Render private services have no public internet endpoint
([provider documentation](https://render.com/docs/private-services)).
The example chooses the private Node service rather than an exposed web
service; the `1c-2g` compute plan is illustrative and incurs cost if applied. Manual deployment
and independent gateway/identity configuration are required. Use the [P104 hosted acceptance handoff](hosted-staging-acceptance.md) to bind the exact deployment revision and verify gateway behavior from independent vantage points. The approved existing DBA server needs an institution-approved private connection to Render; its network reachability has not been established.

- Build on the exact reviewed candidate: `npm ci --include=dev --no-audit --no-fund && npm run staging:build`.
- Start: `npm run staging:check-release && npm run staging:check-web && node .next/standalone/server.js`.
  Supply role-limited `HELIXIS_DATABASE_URL` with *only*
  `sslmode=verify-full&sslrootcert=<URL-encoded approved CA file path>` query
  parameters. Use Render secret file `/etc/secrets/helixis-beta-db-ca.pem` and
  matching `HELIXIS_STAGING_DATABASE_CA_FILE` value. The certificate must match
  the approved private DB DNS name. Use the provider-supplied PORT and
  `HOSTNAME=0.0.0.0`.
- Configure canonical external HTTPS origin, global test OIDC registration,
  exact callback, MFA AMR policy, independently generated 256-bit transaction
  encryption key and approved provider credentials. Disable SAML and the
  integration console for this profile. The runtime preflight verifies the
  dedicated database identity, TLS and exact web privilege profile and refuses
  privileged DBA/operator/migration or disabled service configuration. It
  does not establish network ingress or human release approval. No privileged
  secrets or migration commands in a Render build, start or pre-deploy hook.
- Validate gateway denial from outside the approved boundary, trusted proxy
  behavior, TLS/IdP/MFA/revocation, monitoring and incident controls before
  issuing test invitations. Apply [release decision gates](closed-beta-release-checklist.md).
  Check the current candidate's automated evidence and independent human usability.

DBA preparation, hosted validation, institutional recovery and release are still
pending actual infrastructure and approvals; CI only uses disposable fabricated
data and a loopback TLS cluster.
