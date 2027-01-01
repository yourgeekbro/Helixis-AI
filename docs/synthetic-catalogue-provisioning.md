# P97.3: Isolated synthetic catalogue provisioning and access

The V2 catalogue has 30 fabricated medication cases. Migration 0041 broadens the bounded case code, preserves the fixed V1 identity, and adds append-only tenant-RLS V2 publication, proof-link and explicit operator grant-event tables. It seeds nothing, grants no privileges and does not authorize real records.

## Operator workflow (disposable synthetic environment only)

Use the existing transaction-pinned PostgreSQL adapter with independently approved operator credentials. The confirmation literal is `ISOLATED_SYNTHETIC_DATABASE`; the operator must independently verify the target is an isolated synthetic environment. Do not run these operations against a live or patient-data database. The actor reference is an operator-supplied audit label, not an authenticated clinician identity; the operator role and environment are controlled outside the web application.

1. Call `provisionSyntheticCatalogueCase(db, {tenantId, facilityId, subjectRef, caseCode, operatorRef, confirmation})` with a fresh `synthetic-<uuid>` subject reference and one of `MEDICATION_CATALOGUE_V2:CAT-01`–`CAT-30`. The facility and parent institution must be active. Existing subjects must match the exact case and facility. The transaction locks the subject, refuses arbitrary existing data, persists evidence and every proof via the existing repositories, reads back and validates exact complete contents, then publishes the snapshot and proof links atomically. Identical repeat publication is idempotent and revalidates persisted records; changed contents fail closed. No clinician grants are implied.
2. Separately call `assignSyntheticCatalogueCase(db, {...scope, membershipId, expiresAt})` for an active clinician assigned to that exact facility, with patient-context and evidence-read permissions. Expiry must be in the future and at most 30 days. An active grant cannot be silently extended; revoked or expired grants require a fresh explicit assignment. Assignment and immutable operator event commit together.
3. Call `revokeSyntheticCatalogueCase(db, {...scope, membershipId})` for explicit revocation; it records the operator event atomically. Removing a facility assignment still cascades dependent grants and prevents access; operator grant events remain durable, while administrative membership changes are recorded through existing organization governance. This ledger records explicit catalogue operator actions, not a complete database administrator or clinical access audit.

The operator needs schema USAGE, SELECT on the existing organization/membership/role/facility relations, SELECT/INSERT and lock/update privileges on synthetic subjects and grants, and SELECT/INSERT on raw clinical evidence/proof and V2 publication/link/event tables. Keep these credentials separate from application roles. Grant the approved staging web role **SELECT only** on `public.helixis_synthetic_catalogue_publications` in addition to the existing V1 clinical permissions. No web writes, operator event access, proof-link access, raw clinical access, RLS bypass or table ownership. No application endpoint accepts case provisioning, external data, arbitrary evidence or grant writes.

### Explicit local manifest entry point

`npm run synthetic:catalogue -- --manifest /path/to/approved-synthetic-manifest.json` runs the above functions atomically for up to 90 explicit operations (for example, 30 publications and 30 assignments). It requires `HELIXIS_SYNTHETIC_OPERATOR_DATABASE_URL` configured privately with a separately provisioned non-owner role and an exact loopback database named `helixis_synthetic_<test_id>`. It refuses remote targets, connection override parameters, superuser/bypass/owner credentials or arbitrary extra manifest fields. Never use real credentials or records in the manifest. The manifest must explicitly contain `database`, `confirmation: "ISOLATED_SYNTHETIC_DATABASE"`, and `operations`:

```json
{
  "database": "helixis_synthetic_beta",
  "confirmation": "ISOLATED_SYNTHETIC_DATABASE",
  "operations": [
    {
      "action": "PUBLISH",
      "tenantId": "synthetic-tenant",
      "facilityId": "synthetic-facility",
      "subjectRef": "synthetic-00000000-0000-4000-8000-000000000001",
      "caseCode": "MEDICATION_CATALOGUE_V2:CAT-01",
      "operatorRef": "synthetic-operator"
    }
  ]
}
```

An `ASSIGN` action adds `membershipId` and an explicit future ISO UTC `expiresAt`; a `REVOKE` action adds only `membershipId`. The same exact case scope is required for every action. The disposable environment's existing migration and cleanup processes remain separate; this command never deletes or resets a database.

## Clinician experience

Only currently authorized cases appear in the scoped worklist. Publication contents are read only for an explicitly selected case with live session, tenant, facility, membership, grant and evidence permission. The V2 validator rejects wrong version, wrong case and altered snapshots. Published V2 cases render each distinct medication group and proof, a scoped encounter brief and source coverage. A case with missing evidence remains unavailable rather than silently substituting fixtures. V1 review and audit behavior is unchanged; multi-claim V2 assessment submission is deliberately disabled until P99 review lifecycle work. Mixed-coverage multi-medication admission remains blocked pending P98 coverage scoping.

## Verification

`npm test`, ordered migration verification, PostgreSQL integration and the isolated browser clinical journey are the intended gates. Integration provisions all 30 cases and assigns them explicitly under separate roles, verifies duplicates/rollback/tenant and facility isolation, checks read-only web access and revokes the selected case. The browser journey verifies V2 distinct conflicting and supported proofs, encounter access and revocation in addition to the existing V1 workflow. No clinical validity, persistent staging deployment or real hospital authorization is established by these tests.
