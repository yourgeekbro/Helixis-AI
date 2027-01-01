# P98: Scoped medication evidence and inspection

The reconciliation view now evaluates every medication identity separately. Its coverage plan names source, scope, and required period; authenticated V1/V2 cases supply the exact medication-specific requirements of their already validated claim snapshots. The generic demo/domain view may infer a conservative history window for each contributing source but labels that inference explicitly. A source-wide coverage record is not a patient status or a medication-specific assertion, and cannot satisfy a different source, scope, or time requirement.

## Deterministic, conservative assessment

- Each required window needs an explicit full-range record from the same source and scope. Missing, partial, unavailable, unqueried, conflicting completeness, out-of-range and invalid/future query dates remain visible. Disjoint records are not silently joined into full coverage. Complete records or queries outside the freshness interval are stale. A declared window ending before an effective current assertion cannot substantiate it.
- The current status uses assertions effective at evaluation and recorded/captured no later than evaluation. Unknown status, invalid or not-yet-available evidence, and absence of effective evidence cannot establish support. Freshness is checked for each effective contributing assertion rather than only the latest record.
- Historical overlaps remain visible as a distinct conflict signal. Sequential nonoverlapping assertions are not contradictions. All original assertions, duplicates, and source identities remain available; nothing is overwritten or treated as a prescribing recommendation.
- Proof snapshots in the fixed V1 and V2 catalogues are immutable. Their prior proof engine and V2 golden digest are unchanged. A stored PROVEN result is not presented as current scoped support unless the exact assertion group, evaluation and all proof checks agree with a SUPPORTED scoped assessment. A contradictory or incomplete current assessment cannot be upgraded by a historic proof.
- The legacy single-set assessment utility remains for historical domain semantics; the actual reconciliation path uses the new scoped assessor. A future approved catalogue version must retain explicit version compatibility rather than silently rewriting V2 snapshots.

## Authenticated evidence inspection

The medication panel shows per-medication scope, source, required interval, coverage status, matching source records, limitations and capture/query times. Source details distinguish current, historical, future-effective, invalid and not-yet-available evidence. Each immutable proof exposes its explicit checks, cited assertion links and the separate scoped support status. The encounter brief uses the same scoped coverage projection and distinguishes current from historical disagreements. Existing authorization, publication and review boundaries remain unchanged.

## Verification

The synthetic regressions cover independent medication groups, shared sources under distinct requirements, missing contributing source coverage, unsupported/wrong scope, incomplete intervals, future and stale queries, mixed completeness, mixed assertion freshness, unknown and future evidence, and past-versus-current conflict. Existing V1/V2 cases and the frozen V2 publication digest must remain unchanged. The isolated browser journey opens both coverage and stored-proof inspection on the mixed-status fabricated case.

These checks verify the implementation and evidence contract, not clinical accuracy or treatment safety against real patient records. Heterogeneous coverage is tested at the domain level; extending the fixed 30-case publication catalogue requires a separately versioned release. V2 reviews remain read-only pending P99, and clinical validation/institutional deployment remain separate gates.
