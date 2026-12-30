# Normalized source receipts and immutable import events

**Milestone:** P42  
**Status:** Vendor-neutral ingestion provenance contracts  
**Boundary:** Synthetic metadata only; no connector runtime or clinical endpoint

## Purpose

P42 defines the durable contract between an authorized integration connection and the clinical evidence platform. A receipt records what an integration says it retrieved, from which source/version, under which approved connection and connector artifact, with what content digest and coverage. Import events record the append-only ingestion lifecycle.

A receipt is not a clinical assertion, patient identity match, evidence proof, or statement that source content is clinically correct.

## Source receipt

The NormalizedSourceReceipt records:
- tenant, integration registration and institutional connection authorization references;
- publisher, integration, immutable connector version and artifact digest;
- source system/instance and opaque source-record/version references;
- payload media type and SHA-256 digest, but never raw payload bytes or document text;
- receipt timestamp and optional source-created/source-updated timestamps;
- retrieval mode and requested/observed coverage windows, completeness and limitation codes;
- caller-generated idempotency key and canonical receipt fingerprint.

The receipt deliberately has no patient demographics, clinical text, resolved subject identifier, or extracted assertion. Identity resolution and quarantine are separate downstream controls. sourceRecordRef is an opaque source locator and may still be sensitive in a real deployment; production implementations must apply institution-approved encryption, access control, retention and logging restrictions.

The SHA-256 values are supplied by the trusted ingress/connector boundary. The pure validator checks their format; it does not calculate payload hashes or verify the canonical fingerprint. A production ingress must hash the exact received bytes and canonical versioned receipt envelope before persistence.

## Import lifecycle

Events are append-only and form a per-import ordered chain:
- RECEIPT_RECORDED
- TRANSPORT_VALIDATION_PASSED or TRANSPORT_VALIDATION_FAILED
- IDENTITY_QUARANTINED when source identity cannot safely be linked
- IMPORT_COMMITTED after transport validation
- IMPORT_REJECTED for a terminal ingestion rejection

Every event carries tenant/import/receipt scope, sequence, predecessor event ID, server occurrence time, idempotency key and canonical event fingerprint. Failure/quarantine events require bounded reason codes; transport validation events require a validation report reference.

Quarantine, transport failure and rejection are terminal in this contract. A future reviewed identity-resolution/reprocessing workflow must create a new import attempt with explicit linkage rather than mutate old history. A committed import means only that the ingestion transaction was accepted; it does not mean clinical evidence validation passed.

## Replay and persistence requirements

The replay helper distinguishes a new append, an identical replay and an idempotency conflict using the event fingerprint and scope. This pure helper is not a concurrency guarantee. A durable implementation must atomically enforce:
- receipt uniqueness on (tenant_id, integration_registration_id, idempotency_key);
- event uniqueness on (tenant_id, import_id, idempotency_key);
- ordered append with expected-version compare-and-swap and predecessor linkage;
- immutable receipt/event rows and tenant-scoped read predicates;
- atomic receipt + first-event commit, with durable acknowledgement only after commit;
- identical retry returns the original outcome; same key with different fingerprint fails closed.

The repository interfaces are contracts only. PostgreSQL schema, transaction adapter, RLS policies, runtime roles, API routes, queues and operational retry/dead-letter handling are not implemented in P42.

## Independent trust gates

1. Connection authorization permits a specific institution-scoped connector artifact and capability set.
2. Ingestion validation checks transport envelope, schema, source version, integrity and replay semantics.
3. Clinical evidence validation determines whether imported assertions are usable, complete, attributable and temporally coherent.

Passing one gate does not imply passing another. IMPORT_COMMITTED is not clinical acceptance, patient identity proof, clinical truth, or permission to write to a source system.

## Safety and non-goals

- No raw payload, clinical narrative, patient identifier or secret is stored by this contract.
- No live patient data, EHR/HIS endpoint, FHIR/HL7 adapter, connector execution, synchronization worker, patient identity resolution, clinical assertion extraction, chart writes or autonomous clinical decision is enabled.
- Synthetic fixtures only. Production use requires institution-approved identity, key custody, encryption, retention, audit, authorization and operational infrastructure.
