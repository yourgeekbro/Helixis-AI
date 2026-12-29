# P15 — Read-only claim-proof retrieval

## Purpose
Expose persisted claim-proof snapshots to application services without rerunning the proof evaluator or changing historical outcomes.

## Changes
- Adds `PostgresClaimProofReadRepository` with scoped `get` and `list` operations.
- Every operation sets `helixis.tenant_id` transaction-locally and constrains reads by tenant plus opaque subject reference.
- Returns the stored claim/proof JSON snapshots, indexed status/timestamps, and relational assertion IDs.
- List results are newest-first, use a bounded limit (1–100), and accept a timestamp cursor.
- Validates that snapshot IDs/status and relational evidence references agree with indexed database fields. Inconsistency fails closed; it is not silently repaired.

## Invariants
- Historical proof is read as stored. The reader does not invoke `proveMedicationStatusClaim`, recalculate freshness, or reinterpret source assertions.
- A missing proof in the requested scope returns `null`; it is not treated as proof that no clinical evidence exists.
- RLS remains the database enforcement boundary. The application role needs SELECT on proof and link tables; it receives no mutation methods.
- All test data is synthetic. No live patient data, EHR/HIS connector, chart write, or autonomous clinical decision is introduced.

## Limitations
- Driver-neutral repository only; no HTTP route, UI integration, auth middleware, database pool, migration runner, or deployment wiring.
- Timestamp pagination is a simple exclusive cursor. Equal evaluation timestamps are ordered by proof ID; production cursor tokens should encode both values to avoid page-boundary ambiguity.
- The returned snapshots are typed contracts validated for structural consistency, not independently clinically validated content.
