# P34 — Independent governance audit ledger verification

## Ledger format

P34 defines a per-register append-only audit stream. Each event contains a bounded metadata-only payload, monotonically increasing sequence, previous hash, and SHA-256 event hash. Hash input is domain-separated with `HELIXIS-GOVERNANCE-AUDIT-CHAIN-V1`. The repository serializes writers with a transaction-scoped PostgreSQL advisory lock, calculates sequence and hash server-side, and enforces tenant RLS and append-only rows.

Events are limited to governance actions such as register-version append, approval lifecycle events, review submission, and decision computation. No subject references, patient data, evidence contents, clinical snapshots, query strings, credentials, or raw exceptions belong in the ledger.

## Independent verification

`verifyGovernanceAuditLedger` independently recomputes every event hash, checks register scope, contiguous sequence, previous-hash linkage, and event hash. Optional signed checkpoints bind register ID, head sequence, and head hash using the P31 Ed25519 verifier with purpose `AUDIT_CHECKPOINT` and SECURITY role authorization.

A valid hash chain detects modification, omission, reordering, and insertion relative to a trusted checkpoint. Without an externally protected checkpoint, an attacker able to rewrite the entire ledger may be able to recompute the chain. Checkpoints must therefore be signed and exported or retained in a separately controlled trust domain.

## Operations and limits

The PostgreSQL repository uses tenant transaction context, a per-register advisory lock, and append-only persistence. A full verification read is bounded at 10,000 events; larger histories require a verified checkpoint plus paged segment verification, which must preserve the checkpoint chain boundary.

This is a verification and persistence contract, not a production SIEM, WORM archive, external checkpoint scheduler, key-management service, alerting system, or institutional audit operation. Database owners/superusers remain outside the protection boundary and require privileged-access controls, backups, monitoring, and external retention policy.

No live clinical endpoint, patient data, EHR/HIS integration, chart writes, or autonomous clinical decisions are introduced.
