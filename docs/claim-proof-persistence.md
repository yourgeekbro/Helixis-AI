# P14 — Claim-proof persistence

## Purpose
Persist an immutable snapshot of a deterministic medication-status claim evaluation and its evidence links. This preserves what the checker evaluated and why, rather than recomputing historical proof from a later evidence set.

## Changes
- Migration `0003_claim_proofs.sql` adds tenant/opaque-subject scoped proof snapshots and a relational join to cited medication assertions.
- Both tables use forced row-level security driven by transaction-local `helixis.tenant_id` and append-only UPDATE/DELETE triggers.
- `PostgresClaimProofRepository` validates claim/proof identity and exact cited-reference correspondence, checks all cited assertion IDs exist in the same tenant and subject, then appends the snapshot and references atomically.
- Claim and proof JSON snapshots preserve the complete evaluation contract, checks, source details, and reasons. The relational references provide enforceable same-subject foreign keys.

## Invariants
- A proof cannot be persisted if any cited assertion is missing or outside the tenant/subject scope.
- A proof snapshot never updates, resolves, or deletes source assertions.
- CONFLICTED, PARTIAL, STALE, and UNPROVEN remain first-class persisted statuses; review acceptance does not rewrite proof.
- The database runtime role must be a non-owner, non-superuser, non-BYPASSRLS role with SELECT/INSERT only.
- All examples and fixtures must be synthetic. No live patient data or EHR/HIS integration is included.

## Limitations / deployment gates
- This is a driver-neutral repository adapter and migration, not a deployed service. No runtime database driver/pool, migration runner, authorization middleware, proof API, encryption/key management, retention policy, backup/recovery validation, or operational monitoring is configured.
- The JSON snapshots are metadata/proof outputs; raw source text is not added.
- The caller must supply tenant and opaque subject scope from verified server-side authorization. This repository does not resolve patient identity or tenant membership.
- PostgreSQL integration tests are required before this milestone can be called validated. Schema tests must cover tenant isolation, same-subject assertion foreign keys, append-only enforcement, and repository transaction rollback on invalid references.
