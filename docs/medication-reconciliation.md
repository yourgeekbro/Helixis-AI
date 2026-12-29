# Medication reconciliation service — P2

**Status:** Initial deterministic service implementation  
**Scope:** Grouping, duplicate signals, evidence assessment, and human review coverage  
**Non-goal:** Selecting a clinically correct medication list or recommending a treatment.

## Grouping policy

1. If a medication assertion has a non-empty concept ID, the normalized concept ID is the grouping key.
2. Otherwise, the service requires exact normalized display + strength + form.
3. Normalization trims leading/trailing whitespace, collapses repeated whitespace, and lowercases with a fixed locale.
4. No fuzzy matching, synonym expansion, ingredient inference, or dose equivalence is attempted. Different or ambiguous names remain separate until terminology mapping is introduced.

## Duplicate detection

The first implementation marks a duplicate cluster only when assertions share the same medication group, source ID, source-local record ID, asserted status, effective interval, and recorded timestamp. It chooses a deterministic representative ID for display, but preserves every assertion in the returned group. Duplicate detection is a review signal, not deletion or proof that two records are semantically interchangeable.

## Conflict and evidence state

The service delegates evidence assessment to the P1 deterministic primitive. Different statuses are only a conflict when their effective-validity intervals overlap. Sequential status changes are not treated as simultaneous disagreement. Coverage and stale signals remain independent of the conflict signal.

## Human review

A decision is accepted into a medication group only when all referenced assertion IDs exist in that group and the actor, role, timestamp, rationale, and references pass validation. Cross-group references are rejected and reported. Review coverage is:

- `NEEDS_REVIEW`: no valid decision references any assertion in the group.
- `PARTIALLY_REVIEWED`: at least one assertion is referenced, but not every assertion is covered.
- `REVIEWED`: every assertion is referenced by at least one valid decision.

Decisions remain an append-only event history in the output. They do not rewrite source assertions or turn a conflicted evidence set into a supported one. A clinician's recorded decision and the source evidence assessment are separate dimensions.

## Determinism and invariants

- Fixed input evidence, decisions, and `asOf` policy produce a stable group ordering and stable assertion ordering.
- No source assertion is removed, overwritten, or selected as the winner.
- Duplicate clusters retain every member ID.
- Invalid or cross-group decisions are returned in `rejectedDecisions`; they are not silently applied.
- No fuzzy identity matching is performed.

## Known limitations

- Coverage is currently supplied as a shared evidence-set input and passed to each medication group. Source/scope/period-specific coverage matching is not yet implemented.
- Concept identifiers are accepted as supplied; no terminology service validates them.
- Duplicate detection is intentionally conservative and requires the same source-local record and temporal facts.
- Human decisions are represented as validated records, not persisted to an audit database.
- No live patient data, EHR/HIS connection, chart writes, or autonomous decision-making is present.
