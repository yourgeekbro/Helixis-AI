# Built-in offline synthetic source import V1

This is an operator-only integration rehearsal for an isolated synthetic staging database. The built-in **data-only artifact** has no vendor dependency, network, external executable, credential, patient identifier, arbitrary payload input, or FHIR conformance claim. It does not create or attest P76 runner evidence, certify an external publisher, satisfy institutional release gates, or authorize production.

## Prerequisites

Use the existing P73/P74 control-plane procedures to independently approve an active SANDBOX registration and current authorization for the built-in local source. Never fabricate approval records or operate against a database containing patient records. The registration and authorization must have organization_ref equal to the tenant ID, exactly one matching active facility, publisher `helixis-builtin-synthetic`, integration `medication-fixture`, version `1.0.0`, artifact digest `sha256:cc0a7f93af01a121fb9573672fdd5cb306cb4522679bdf543c1445f316658712`, and exactly one capability:
- ID `synthetic.medication.read`, scope `synthetic/medication.read`, resource type `SyntheticMedicationEvidence`, auth method `INSTITUTION_MANAGED`.
- Credential reference provider `INSTITUTION_MANAGED`, non-secret literal reference `synthetic-local-no-credential`, version `v1`. No credential is retrieved.
- The target is an active, explicitly provisioned synthetic subject in that facility, with no existing clinical publication or raw evidence.

Use a dedicated trusted operator role subject to tenant RLS with the existing evidence/proof publisher grants, SELECT on registration, authorization, capability and lifecycle tables and active organization/facility, SELECT/INSERT on P77 receipt/event tables and the new link table. The subject lock requires subject SELECT/UPDATE privilege; do not grant these to the web runtime. Do not grant ownership, BYPASSRLS or mutation privileges on immutable tables. No roles or data are created automatically.

## Execute

Invoke `importSyntheticSource(database, {tenantId, facilityId, subjectRef, registrationId, authorizationId, confirmation: "ISOLATED_SYNTHETIC_DATABASE"})` in an approved operator harness. The database adapter must pin a connection and atomically commit/rollback the full callback. There is no web import API or scheduler. No external runner attestation is created: this first-party fixed local data reader is not the P76 third-party connector execution mechanism.

The service:
1. Accepts only a fixed byte-for-byte local artifact, decodes the synthetic source representation and evaluates evidence/claim proof independently, then compares to the existing V1 catalogue.
2. Rechecks live sandbox registration and authorization under the P77/DBM-004 lifecycle locks and locks the exact active synthetic subject. Reads server DB time.
3. Writes a canonical P77 receipt (artifact and payload SHA-256 digests, explicit partial coverage) and receipt/transport-validation events. Transport validation here is fixed **local byte/envelope validation**, not network or source authentication. Event timestamps use the transaction's received-at instant.
4. Passes normalized evidence and proof to the existing publisher on the same pinned transaction, appends the committed import event and migration 0040's exact subject/publication/receipt/event link. No raw payload is persisted by P77.
5. Any failure rolls back all writes. Retry of the exact committed import checks the current authorization and validates the existing receipt/event fingerprints and immutable publication; changed binding or prior direct publication is rejected rather than retroactively claiming it was imported.

The web role only requires SELECT on the link projection alongside existing synthetic tables. It must not have access to underlying P77 receipts, import events, raw evidence/proof or registry/control-plane records. The existing authorized clinical case page displays the receipt, import and payload digest only for its exact evidence-read grant. Direct publications explicitly show no linked receipt. Historical provenance is not a current authorization or clinical truth claim.

This slice is CI verification, not actual staging deployment. The operator harness, institutional approval records, independent review, external runner trust and production clinical authorization remain outstanding. The integration management UI and multi-version source updates are future work.
