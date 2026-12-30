# P77 — Durable source receipts and import-event persistence

## Scope

P77 persists normalized source provenance and import lifecycle metadata. It stores identifiers, timestamps, declared coverage, media type and SHA-256 payload digests; it never accepts or stores payload bytes, clinical content, patient identifiers by design, credentials or tokens.

## Receipt binding

Each receipt is tenant-scoped and uniquely bound to one import, P73 registration and P74 institutional authorization. Database insertion checks that the authorization belongs to that registration, its latest lifecycle event is AUTHORIZED, it has not expired at receipt time, and publisher/integration/version match the immutable registration. Artifact and payload digests are format-checked. Coverage preserves FULL/INCREMENTAL/WEBHOOK mode, observed/requested windows, completeness and explicit limitations; UNKNOWN/PARTIAL must not be represented as COMPLETE.

The adapter verifies a canonical SHA-256 receipt fingerprint before insert. A repeated registration/idempotency key with the same fingerprint returns ALREADY_RECORDED; a changed request fails closed. The database has independent unique constraints and an advisory lock to serialize concurrent receipt writes.

## Import event ledger

Import events are append-only and tenant-scoped. A transaction lock and optimistic expected version protect concurrent appends. Each event binds tenant/import/receipt, sequence, event ID, predecessor event ID, lifecycle type, timestamp, idempotency key, optional reason/report reference and canonical fingerprint. The domain validator and database trigger enforce the chain and allowed transitions:

- RECEIPT_RECORDED → transport pass/fail, identity quarantine or rejection.
- TRANSPORT_VALIDATION_PASSED → identity quarantine, import commit or rejection.
- Failed, quarantined, imported and rejected states are terminal.

Identical idempotent retries return ALREADY_RECORDED; conflicting reuse, stale versions, wrong predecessor, invalid transition and cross-tenant reads fail closed. RLS is enabled and forced; PUBLIC access is revoked; mutation triggers reject UPDATE/DELETE.

## Trust and limitations

P77 is persistence, not a connector runtime or source-system trust proof. It does not retrieve credentials, contact a source endpoint, execute a connector, validate source signatures, verify payload contents, de-identify data or establish that a source's coverage declaration is truthful. A digest proves equality to the bytes hashed by the upstream trusted component, not clinical correctness or authenticity. Callers must only supply receipt metadata after server-side authorization and the required P76 operational validation. This repository adapter does not itself re-verify P76 runner signatures.

Migrations 0024–0026 are CI-tested only and are not deployed by this change. No production activation, live EHR/HIS connection, patient-data access, clinical endpoint or chart write is enabled. All tests use synthetic records and digests.
