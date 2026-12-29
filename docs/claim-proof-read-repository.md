# P15 — Read-only claim-proof retrieval

## Purpose
Expose persisted claim-proof snapshots to application services without rerunning the proof evaluator or changing historical outcomes.

## Changes
- Adds `PostgresClaimProofReadRepository` with scoped `get` and `list` operations.
- Every operation sets `helixis.tenant_id` transaction-locally and constrains reads by tenant plus opaque subject reference.
- Returns the stored claim/proof JSON snapshots, indexed status/timestamps, and relational assertion IDs.
- List results are newest-first, use a bounded public page size (1–100), with one internal lookahead row (repository ceiling 101) so the service can determine whether a next page exists without emitting a phantom cursor, and accept a composite cursor containing both `evaluatedAt` and `proofId`. The exclusive comparison uses the same `(evaluated_at, proof_id)` tuple as the descending sort, so records sharing a timestamp are not skipped between pages.
- Validates that snapshot IDs/status and relational evidence references agree with indexed database fields. Inconsistency fails closed; it is not silently repaired.

## Invariants
- Historical proof is read as stored. The reader does not invoke `proveMedicationStatusClaim`, recalculate freshness, or reinterpret source assertions.
- A missing proof in the requested scope returns `null`; it is not treated as proof that no clinical evidence exists.
- RLS remains the database enforcement boundary. The application role needs SELECT on proof and link tables; it receives no mutation methods.
- All test data is synthetic. No live patient data, EHR/HIS connector, chart write, or autonomous clinical decision is introduced.

## Limitations
- Driver-neutral repository only; no HTTP route, UI integration, auth middleware, database pool, migration runner, or deployment wiring.
- The repository accepts a structured composite cursor, not an opaque signed API token. A future HTTP layer should encode and validate both values in a tamper-resistant cursor token.
- The returned snapshots are typed contracts validated for structural consistency, not independently clinically validated content.


## Pagination lookahead
The authorized read service requests one extra row beyond the public page size (maximum 100). It returns at most the requested number of records and a composite continuation cursor only when that extra row exists. The repository therefore accepts an internal limit up to 101; clients cannot request more than 100.
